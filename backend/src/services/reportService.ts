import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

export async function getFinancialReport(projectIds?: number[] | null, projectId?: number, filters?: Record<string, unknown>) {
  // D19: an explicit projectId query must respect the caller's project scope.
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  }
  const whereProject = projectId ? { projectId } : projectIds ? { projectId: { in: projectIds } } : undefined

  const units = await prisma.unit.findMany({
    where: whereProject as never,
    include: { project: { select: { name: true } } },
    orderBy: [{ projectId: 'asc' }, { unitNumber: 'asc' }],
  })

  const letters = await prisma.maintenanceLetter.findMany({
    where: whereProject as never,
    include: { addOns: true },
  })

  const payments = await prisma.payment.findMany({
    where: { ...(whereProject as Record<string, unknown> ?? {}), paymentStatus: 'Received' } as never,
  })

  // Group letters/payments by unit+FY
  const letterMap = new Map<string, typeof letters[number]>()
  for (const l of letters) letterMap.set(`${l.unitId}:${l.financialYear}`, l)

  const paymentMap = new Map<string, number>()
  for (const p of payments) {
    const key = p.letterId ? `letter:${p.letterId}` : `${p.unitId}:${p.financialYear}`
    paymentMap.set(key, (paymentMap.get(key) ?? 0) + Number(p.paymentAmount))
  }

  // Collect all FYs
  const fySet = new Set<string>()
  for (const l of letters) fySet.add(l.financialYear)
  for (const u of units) { /* ensure current FY included */ }
  const years = [...fySet].sort()

  const rows: Record<string, unknown>[] = []
  let grandBilled = 0, grandPaid = 0

  for (const unit of units) {
    const row: Record<string, unknown> = {
      unitId: unit.id,
      projectId: unit.projectId,
      projectName: (unit as unknown as { project: { name: string } }).project.name,
      unitNumber: unit.unitNumber,
      ownerName: unit.ownerName,
      unitType: unit.unitType,
      status: unit.status,
    }
    let totalBilled = 0, totalPaid = 0
    for (const fy of years) {
      const letter = letterMap.get(`${unit.id}:${fy}`)
      const billed = letter ? Number(letter.finalAmount) : 0
      let paid = 0
      if (letter) paid = paymentMap.get(`letter:${letter.id}`) ?? 0
      // Fallback: payments without letterId
      if (!letter) paid = paymentMap.get(`${unit.id}:${fy}`) ?? 0
      const balance = Math.max(0, billed - paid)
      row[`${fy}_billed`] = billed
      row[`${fy}_paid`] = paid
      row[`${fy}_balance`] = balance
      totalBilled += billed
      totalPaid += paid
    }
    row.totalBilled = totalBilled
    row.totalPaid = totalPaid
    row.totalOutstanding = Math.max(0, totalBilled - totalPaid)

    // Apply filters if provided
    if (filters?.searchText) {
      const q = String(filters.searchText).toLowerCase()
      const haystack = `${unit.unitNumber} ${unit.ownerName} ${unit.unitType}`.toLowerCase()
      if (!haystack.includes(q)) continue
    }
    if (filters?.unitType && filters.unitType !== 'All' && unit.unitType !== filters.unitType) continue
    if (filters?.status && unit.status !== filters.status) continue

    grandBilled += totalBilled
    grandPaid += totalPaid
    rows.push(row)
  }

  // Outstanding range filter
  if (filters?.outstandingMin != null || filters?.outstandingMax != null) {
    const min = Number(filters.outstandingMin ?? 0)
    const max = Number(filters.outstandingMax ?? Infinity)
    const filtered = rows.filter((r) => {
      const o = Number(r.totalOutstanding)
      return o >= min && o <= max
    })
    // Recalc grands for filtered
    grandBilled = filtered.reduce((s, r) => s + Number(r.totalBilled), 0)
    grandPaid = filtered.reduce((s, r) => s + Number(r.totalPaid), 0)
    return {
      rows: filtered,
      years,
      stats: { totalBilled: grandBilled, totalCollected: grandPaid, outstanding: grandBilled - grandPaid },
      yearlyTotals: years.map((fy) => ({
        financialYear: fy,
        totalBilled: filtered.reduce((s, r) => s + Number(r[`${fy}_billed`] ?? 0), 0),
        totalCollected: filtered.reduce((s, r) => s + Number(r[`${fy}_paid`] ?? 0), 0),
        outstanding: filtered.reduce((s, r) => s + Number(r[`${fy}_balance`] ?? 0), 0),
      })),
    }
  }

  return {
    rows,
    years,
    stats: { totalBilled: grandBilled, totalCollected: grandPaid, outstanding: grandBilled - grandPaid },
    yearlyTotals: years.map((fy) => ({
      financialYear: fy,
      totalBilled: rows.reduce((s, r) => s + Number(r[`${fy}_billed`] ?? 0), 0),
      totalCollected: rows.reduce((s, r) => s + Number(r[`${fy}_paid`] ?? 0), 0),
      outstanding: rows.reduce((s, r) => s + Number(r[`${fy}_balance`] ?? 0), 0),
    })),
  }
}

export async function getAvailableFinancialYears(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = {}
  // D19: same explicit-projectId scope guard as getFinancialReport.
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  }
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }

  const rates = await prisma.maintenanceRate.findMany({ where: where as never, select: { financialYear: true } })
  const letters = await prisma.maintenanceLetter.findMany({ where: where as never, select: { financialYear: true } })
  const fySet = new Set<string>()
  for (const r of rates) fySet.add(r.financialYear)
  for (const l of letters) fySet.add(l.financialYear)

  // Always include current + next FY
  const { getCurrentFinancialYear, getNextFinancialYear } = await import('../utils/financialYear')
  const current = getCurrentFinancialYear()
  fySet.add(current)
  fySet.add(getNextFinancialYear(current))

  return [...fySet].sort()
}
