import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'
import { recalcLetterState } from './paymentService'

// ---------------------------------------------------------------------------
// Helpers — preserved billing logic
// ---------------------------------------------------------------------------

function normalizeUnitType(unitType: unknown): string {
  const normalized = String(unitType || '').trim().toLowerCase()
  if (!normalized || normalized === 'flat' || normalized === 'bungalow') return 'Bungalow'
  if (normalized === 'plot') return 'Plot'
  if (normalized === 'garden') return 'Garden'
  if (normalized === 'bmf') return 'Bungalow'
  if (normalized === 'all' || normalized === 'all units') return 'All'
  return String(unitType || '').trim() || 'Bungalow'
}

function isManagedGstAddOn(addonName?: string): boolean {
  return /^GST \([^)]+%\)$/i.test(String(addonName || '').trim())
}

function formatPercentageLabel(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
}

async function syncManagedGstAddOn(letterId: number, gstPercent: number, gstAmount: number): Promise<void> {
  const existingAddOns = await prisma.addOn.findMany({ where: { letterId }, select: { id: true, addonName: true } })
  for (const addOn of existingAddOns) {
    if (isManagedGstAddOn(addOn.addonName)) {
      await prisma.addOn.delete({ where: { id: addOn.id } })
    }
  }
  if (gstAmount > 0) {
    await prisma.addOn.create({
      data: { letterId, addonName: `GST (${formatPercentageLabel(gstPercent)}%)`, addonAmount: normalizeMoney(gstAmount) as never },
    })
  }
}

async function getRateConfig(projectId: number, financialYear: string, unitType: string) {
  const normalized = normalizeUnitType(unitType)
  const rate =
    await prisma.maintenanceRate.findFirst({ where: { projectId, financialYear, unitType: normalized } }) ??
    await prisma.maintenanceRate.findFirst({ where: { projectId, financialYear, unitType: 'All' } }) ??
    // CHG3-013 note: pre-existing tsc sloppiness (unitType is non-nullable, so
    // this IS NULL fallback arm is dead at runtime). Cast preserves the exact
    // runtime query; proper cleanup belongs to CHG3-035.
    await prisma.maintenanceRate.findFirst({ where: { projectId, financialYear, unitType: null as unknown as string } })
  return rate
}

async function getDiscountSnapshot(rateId: number | null, baseAmount: number, dueDate?: string) {
  if (!rateId) return { percentage: 0, amount: 0 }
  const slabs = await prisma.maintenanceSlab.findMany({ where: { rateId }, orderBy: { dueDate: 'asc' } })
  const early = slabs.filter((s) => s.isEarlyPayment && Number(s.discountPercentage) > 0)
  if (early.length === 0) return { percentage: 0, amount: 0 }
  // Match due date or use first
  let match = early[0]
  if (dueDate) {
    const found = early.find((s) => s.dueDate.toISOString().slice(0, 10) === dueDate)
    if (found) match = found
  }
  const pct = Number(match.discountPercentage)
  return { percentage: pct, amount: normalizeMoney(baseAmount * (pct / 100)) }
}

async function getArrearsWithPenalty(projectId: number, unitId: number, targetFY: string, unitType?: string, fallbackPenalty = 0): Promise<number> {
  const letters = await prisma.maintenanceLetter.findMany({
    where: { unitId, financialYear: { lt: targetFY } },
    orderBy: { financialYear: 'asc' },
    select: { id: true, financialYear: true, finalAmount: true, arrears: true },
  })
  if (letters.length === 0) return 0

  // Calculate outstanding per letter
  const outstanding: { id: number; financialYear: string; arrears: number; outstanding: number }[] = []
  for (const l of letters) {
    const paid = await prisma.payment.aggregate({
      where: { letterId: l.id, paymentStatus: 'Received' },
      _sum: { paymentAmount: true },
    })
    const totalPaid = Number(paid._sum.paymentAmount ?? 0)
    const out = Math.max(0, Number(l.finalAmount) - totalPaid)
    if (out > 0) outstanding.push({ id: l.id, financialYear: l.financialYear, arrears: Number(l.arrears), outstanding: out })
  }
  if (outstanding.length === 0) return 0

  const latest = outstanding[outstanding.length - 1]
  const carry = latest.arrears > 0 ? [latest] : outstanding

  // Penalty
  const rate = await getRateConfig(projectId, targetFY, unitType ?? 'Bungalow')
  const penaltyPct = rate?.penaltyPercentage != null ? Number(rate.penaltyPercentage) : fallbackPenalty

  let total = 0
  for (const c of carry) {
    const penalty = c.outstanding * (penaltyPct / 100)
    total += c.outstanding + penalty
  }
  return normalizeMoney(total)
}

export interface ArrearsBreakdownEntry {
  financial_year: string
  amount: number
  penalty: number
  total_with_penalty: number
}

async function getOutstandingPreviousLetters(unitId: number): Promise<{ id: number; financialYear: string; arrears: number; outstanding: number }[]> {
  const letters = await prisma.maintenanceLetter.findMany({
    where: { unitId },
    orderBy: { financialYear: 'asc' },
    select: { id: true, financialYear: true, finalAmount: true, arrears: true },
  })
  const outstanding: { id: number; financialYear: string; arrears: number; outstanding: number }[] = []
  for (const l of letters) {
    const paid = await prisma.payment.aggregate({
      where: { letterId: l.id, paymentStatus: 'Received' },
      _sum: { paymentAmount: true },
    })
    const totalPaid = Number(paid._sum.paymentAmount ?? 0)
    const out = normalizeMoney(Math.max(0, Number(l.finalAmount) - totalPaid))
    if (out > 0) outstanding.push({ id: l.id, financialYear: l.financialYear, arrears: normalizeMoney(Number(l.arrears ?? 0)), outstanding: out })
  }
  return outstanding
}

async function getPenaltyPctForFY(projectId: number, targetFY: string, unitType: string | undefined, fallbackPenalty: number): Promise<number> {
  const rate = await getRateConfig(projectId, targetFY, unitType ?? 'Bungalow')
  const pct = rate?.penaltyPercentage != null ? Number(rate.penaltyPercentage) : fallbackPenalty
  return pct || 0
}

function withPenalty(entries: { financialYear: string; outstanding: number }[], penaltyPct: number): ArrearsBreakdownEntry[] {
  return entries.map((e) => {
    const penalty = normalizeMoney(e.outstanding * (penaltyPct / 100))
    return {
      financial_year: e.financialYear,
      amount: e.outstanding,
      penalty,
      total_with_penalty: normalizeMoney(e.outstanding + penalty),
    }
  })
}

/**
 * Per-FY arrears breakdown for a target FY (mirror of Electron's
 * calculateArrearsBreakdownForCurrentFinancialYear): previous-FY letters with
 * outstanding balances; when the latest outstanding letter itself carries
 * arrears (carry-forward chain), only that letter counts.
 */
export async function getArrearsBreakdownEntries(params: {
  projectId: number
  unitId: number
  targetFinancialYear: string
  unitType?: string
  fallbackPenalty?: number
}): Promise<ArrearsBreakdownEntry[]> {
  const all = await getOutstandingPreviousLetters(params.unitId)
  const outstanding = all.filter((l) => l.financialYear < params.targetFinancialYear)
  if (outstanding.length === 0) return []
  const latest = outstanding[outstanding.length - 1]
  const carry = latest && latest.arrears > 0 ? [latest] : outstanding
  const penaltyPct = await getPenaltyPctForFY(params.projectId, params.targetFinancialYear, params.unitType, params.fallbackPenalty ?? 0)
  return withPenalty(carry, penaltyPct)
}

/**
 * Source arrears history (mirror of Electron's
 * calculateSourceArrearsHistoryForCurrentFinancialYear): the complement of the
 * breakdown — letters before the carry-forward one, else all, else [latest].
 */
export async function getSourceArrearsHistoryEntries(params: {
  projectId: number
  unitId: number
  targetFinancialYear: string
  unitType?: string
  fallbackPenalty?: number
}): Promise<ArrearsBreakdownEntry[]> {
  const all = await getOutstandingPreviousLetters(params.unitId)
  const outstanding = all.filter((l) => l.financialYear < params.targetFinancialYear)
  if (outstanding.length === 0) return []
  const latest = outstanding[outstanding.length - 1]
  const source =
    latest && latest.arrears > 0
      ? outstanding.filter((l) => l.financialYear < latest.financialYear)
      : outstanding
  const effective = source.length > 0 ? source : [latest]
  const penaltyPct = await getPenaltyPctForFY(params.projectId, params.targetFinancialYear, params.unitType, params.fallbackPenalty ?? 0)
  return withPenalty(effective, penaltyPct)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function listLetters(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = {}
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }
  return prisma.maintenanceLetter.findMany({
    where: where as never,
    include: { unit: { select: { unitNumber: true, ownerName: true, sectorCode: true } }, project: { select: { name: true } }, addOns: true },
    orderBy: { generatedDate: 'desc' },
  })
}

export async function getLetterById(id: number, projectIds?: number[] | null) {
  const letter = await prisma.maintenanceLetter.findUnique({
    where: { id },
    include: { unit: true, project: true, addOns: true },
  })
  if (!letter) throw new AppError(404, 'Letter not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(letter.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return letter
}

export async function createBatchLetters(params: {
  projectId: number
  financialYear: string
  letterDate?: string
  dueDate?: string
  unitIds?: number[]
  addOns?: { addon_name: string; addon_amount: number }[]
}, actorProjectIds?: number[] | null) {
  if (actorProjectIds && !actorProjectIds.includes(params.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')

  const project = await prisma.project.findUnique({ where: { id: params.projectId } })
  if (!project) throw new AppError(404, 'Project not found', 'NOT_FOUND')

  let targetUnitIds = params.unitIds
  if (!targetUnitIds?.length) {
    const units = await prisma.unit.findMany({ where: { projectId: params.projectId }, select: { id: true } })
    targetUnitIds = units.map((u) => u.id)
  }

  const results: { created: number; skipped: number; ids: number[] } = { created: 0, skipped: 0, ids: [] }

  for (const unitId of targetUnitIds) {
    const existing = await prisma.maintenanceLetter.findUnique({ where: { unitId_financialYear: { unitId, financialYear: params.financialYear } } })
    if (existing) { results.skipped++; continue }

    const unit = await prisma.unit.findUnique({ where: { id: unitId } })
    if (!unit) { results.skipped++; continue }

    const rate = await getRateConfig(params.projectId, params.financialYear, unit.unitType)
    if (!rate) { results.skipped++; continue }

    const baseAmount = normalizeMoney(Number(unit.areaSqft) * Number(rate.ratePerSqft))
    const gstAmount = Number(rate.gstPercent) > 0 ? normalizeMoney(baseAmount * (Number(rate.gstPercent) / 100)) : 0
    const arrears = await getArrearsWithPenalty(params.projectId, unitId, params.financialYear, unit.unitType)
    const discount = await getDiscountSnapshot(rate.id, baseAmount, params.dueDate)
    const manualAddOnsTotal = (params.addOns ?? []).reduce((s, a) => s + normalizeMoney(a.addon_amount), 0)
    const finalAmount = normalizeMoney(baseAmount + gstAmount + manualAddOnsTotal + arrears - discount.amount)

    // Resolve bank snapshot
    const bankSnapshot = await resolveBankSnapshot(params.projectId, unit.sectorCode, project)

    const letter = await prisma.maintenanceLetter.create({
      data: {
        projectId: params.projectId,
        unitId,
        financialYear: params.financialYear,
        baseAmount: baseAmount as never,
        arrears: arrears as never,
        snapshotRatePerSqft: Number(rate.ratePerSqft) as never,
        snapshotGstPercent: Number(rate.gstPercent) as never,
        snapshotPenaltyPercentage: (rate.penaltyPercentage != null ? Number(rate.penaltyPercentage) : 0) as never,
        snapshotDiscountPercentage: discount.percentage as never,
        discountAmount: discount.amount as never,
        finalAmount: finalAmount as never,
        dueDate: params.dueDate ? new Date(params.dueDate) : null,
        status: 'Generated',
        snapshotAccountName: bankSnapshot.accountName,
        snapshotBankName: bankSnapshot.bankName,
        snapshotAccountNo: bankSnapshot.accountNo,
        snapshotIfscCode: bankSnapshot.ifscCode,
        snapshotBranch: bankSnapshot.branch,
        snapshotBranchAddress: bankSnapshot.branchAddress,
        snapshotQrCodePath: bankSnapshot.qrCodePath,
        snapshotUsesSectorConfig: bankSnapshot.isSectorConfig,
        generatedDate: params.letterDate ? new Date(params.letterDate) : new Date(),
      },
    })

    await syncManagedGstAddOn(letter.id, Number(rate.gstPercent), gstAmount)
    for (const a of params.addOns ?? []) {
      await prisma.addOn.create({ data: { letterId: letter.id, addonName: a.addon_name, addonAmount: normalizeMoney(a.addon_amount) as never } })
    }

    results.created++
    results.ids.push(letter.id)
  }

  return results
}

async function resolveBankSnapshot(projectId: number, sectorCode: string | null, project: { accountName: string | null; bankName: string | null; accountNo: string | null; ifscCode: string | null; branch: string | null; branchAddress: string | null; qrCodePath: string | null }) {
  if (sectorCode) {
    const sector = await prisma.projectSectorPaymentConfig.findUnique({ where: { projectId_sectorCode: { projectId, sectorCode } } })
    if (sector?.accountNo) {
      // CHG3-013 note: pre-existing tsc sloppiness — branchAddress is not a
      // Prisma field (runtime yields undefined). Cast preserves exact runtime
      // behavior; proper schema repair belongs to a later gate.
      const sectorAny = sector as unknown as Record<string, string | null>
      return { accountName: sector.accountName, bankName: sector.bankName, accountNo: sector.accountNo, ifscCode: sector.ifscCode, branch: sector.branch, branchAddress: sectorAny.branchAddress ?? null, qrCodePath: sector.qrCodePath, isSectorConfig: true }
    }
  }
  return { accountName: project.accountName, bankName: project.bankName, accountNo: project.accountNo, ifscCode: project.ifscCode, branch: project.branch, branchAddress: project.branchAddress, qrCodePath: project.qrCodePath, isSectorConfig: false }
}

export async function updateLetter(id: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  const existing = await getLetterById(id, projectIds)
  void existing
  const allowed = ['due_date', 'status', 'is_paid', 'is_sent', 'base_amount', 'arrears', 'discount_amount', 'final_amount']
  const map: Record<string, string> = { due_date: 'dueDate', is_paid: 'isPaid', is_sent: 'isSent', base_amount: 'baseAmount', arrears: 'arrears', discount_amount: 'discountAmount', final_amount: 'finalAmount' }
  const update: Record<string, unknown> = {}
  for (const k of allowed) {
    if (data[k] !== undefined) {
      const field = map[k] ?? k
      if (k === 'due_date' && data[k]) update[field] = new Date(data[k] as string)
      else update[field] = data[k]
    }
  }
  return prisma.maintenanceLetter.update({ where: { id }, data: update as never })
}

export async function deleteLetter(id: number, projectIds?: number[] | null) {
  await getLetterById(id, projectIds)
  await prisma.maintenanceLetter.delete({ where: { id } })
}

export async function bulkDeleteLetters(ids: number[], projectIds?: number[] | null) {
  if (projectIds) {
    const letters = await prisma.maintenanceLetter.findMany({ where: { id: { in: ids } }, select: { id: true, projectId: true } })
    for (const l of letters) if (!projectIds.includes(l.projectId)) throw new AppError(403, `Access denied to letter ${l.id}`, 'FORBIDDEN')
  }
  await prisma.maintenanceLetter.deleteMany({ where: { id: { in: ids } } })
}

export async function getLetterAddOns(letterId: number, projectIds?: number[] | null) {
  const letter = await getLetterById(letterId, projectIds)
  void letter
  return prisma.addOn.findMany({ where: { letterId } })
}

export async function addLetterAddOn(data: { unit_id?: number; unitId?: number; financial_year?: string; financialYear?: string; letter_id?: number; letterId?: number; addon_name?: string; addonName?: string; addon_amount?: number; addonAmount?: number; remarks?: string }, projectIds?: number[] | null) {
  const letterId = Number(data.letter_id ?? data.letterId)
  const unitId = Number(data.unit_id ?? data.unitId)
  const fy = String(data.financial_year ?? data.financialYear ?? '')
  const name = String(data.addon_name ?? data.addonName ?? '').trim()
  const amount = Number(data.addon_amount ?? data.addonAmount)

  if (!name) throw new AppError(400, 'addon_name is required', 'VALIDATION_ERROR')
  if (!Number.isFinite(amount) || amount < 0) throw new AppError(400, 'Valid addon_amount is required', 'VALIDATION_ERROR')

  let targetLetterId = letterId
  if (!targetLetterId && unitId && fy) {
    const letter = await prisma.maintenanceLetter.findUnique({ where: { unitId_financialYear: { unitId, financialYear: fy } } })
    if (!letter) throw new AppError(404, 'Letter not found for unit/financial year', 'NOT_FOUND')
    targetLetterId = letter.id
  }
  if (!targetLetterId) throw new AppError(400, 'letter_id or (unit_id + financial_year) required', 'VALIDATION_ERROR')

  await getLetterById(targetLetterId, projectIds)
  const addon = await prisma.addOn.create({ data: { letterId: targetLetterId, addonName: name, addonAmount: normalizeMoney(amount) as never, remarks: data.remarks || null } })
  await recalcLetterTotals(targetLetterId)
  await recalcLetterState(targetLetterId)
  return addon
}

export async function deleteAddOn(id: number, projectIds?: number[] | null) {
  const addon = await prisma.addOn.findUnique({ where: { id }, include: { letter: { select: { projectId: true } } } })
  if (!addon) throw new AppError(404, 'Add-on not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes((addon as unknown as { letter: { projectId: number } }).letter.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  await prisma.addOn.delete({ where: { id } })
  await recalcLetterTotals(addon.letterId)
  await recalcLetterState(addon.letterId)
}

async function recalcLetterTotals(letterId: number): Promise<void> {
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: letterId }, include: { addOns: true } })
  if (!letter) return
  // addOns includes GST add-on; separate it
  const addOnsTotal = letter.addOns.reduce((s, a) => s + Number(a.addonAmount), 0)
  // final = base + arrears + addOns - discount (GST already in addOns if present)
  // But baseAmount already excludes GST in stored model; GST is in addOns
  const final = normalizeMoney(Number(letter.baseAmount) + Number(letter.arrears) + addOnsTotal - Number(letter.discountAmount))
  await prisma.maintenanceLetter.update({ where: { id: letterId }, data: { finalAmount: final as never } })
}
