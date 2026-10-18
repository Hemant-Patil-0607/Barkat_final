import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as letterService from '../services/letterService'
import * as pdfService from '../services/pdfService'
import * as zipExportService from '../services/zipExportService'
import { prisma } from '../db/prisma'

const router = Router()
router.use(authenticate)

/** Parse `?ids=1,2,3` into validated positive integers. */
function parseIds(raw: unknown): number[] {
  return String(raw ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
}

router.get('/', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await letterService.listLetters(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

// NOTE: static GET routes must be declared before `/:id` below, otherwise the
// parameterized route shadows them (Express matches in declaration order).

// Detailed letter PDF by project/unit/financialYear (C-1 / UI-002).
router.get('/detailed-pdf', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const projectId = Number(req.query.projectId)
    const unitId = Number(req.query.unitId)
    const financialYear = String(req.query.financialYear || '')

    if (!projectId || !unitId || !financialYear) {
      return res.status(400).json({ error: 'projectId, unitId, financialYear required' })
    }
    if (req.user!.projectIds && !req.user!.projectIds.includes(projectId)) {
      return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    }

    const letterId = await letterService.getLetterIdByProjectUnitAndYear(projectId, unitId, financialYear, req.user!.projectIds)
    if (!letterId) {
      return res.status(404).json({ error: 'Maintenance letter not found for the specified project, unit, and financial year' })
    }

    const data = await pdfService.buildLetterPdfData(letterId, req.user!.projectIds)
    const bytes = await pdfService.renderMaintenanceLetterPdf(data)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="MaintenanceLetter_${data.unitNumber}_${data.financialYear}.pdf"`)
    res.send(Buffer.from(bytes))
  } catch (e) { next(e) }
})

// C-3: bulk letter ZIP (UI-004) — server-rendered PDFs streamed as one archive.
// Mirrors the desktop "Download Letters ZIP" workflow without local folders:
// only the caller's own records are exported; every ID is validated before the
// response starts streaming; per-record render failures land in the in-archive
// report instead of being silently dropped.
router.get('/export-zip', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const ids = parseIds(req.query.ids)
    if (ids.length === 0) {
      return res.status(400).json({ error: 'At least one letter id is required', code: 'VALIDATION_ERROR' })
    }
    if (ids.length > zipExportService.MAX_ZIP_ENTRIES) {
      return res.status(413).json({
        error: `Export limited to ${zipExportService.MAX_ZIP_ENTRIES} letters per archive.`,
        code: 'VALIDATION_ERROR',
      })
    }

    // Authorize up-front: every requested id must exist and belong to the caller.
    const found = await prisma.maintenanceLetter.findMany({
      where: { id: { in: ids } },
      select: { id: true, projectId: true },
    })
    const byId = new Map(found.map((l) => [l.id, l]))
    const missing = ids.filter((id) => !byId.has(id))
    if (missing.length > 0) {
      return res.status(404).json({ error: `Letter(s) not found: ${missing.join(', ')}`, code: 'NOT_FOUND' })
    }
    const foreign = ids.filter((id) => req.user!.projectIds && !req.user!.projectIds.includes(byId.get(id)!.projectId))
    if (foreign.length > 0) {
      return res.status(403).json({ error: `Access denied to letter(s): ${foreign.join(', ')}`, code: 'FORBIDDEN' })
    }

    const stamp = new Date().toISOString().slice(0, 10)
    await zipExportService.streamZip(
      res,
      { zipName: `maintenance_letters_${stamp}.zip` },
      async (sink) => {
        for (const id of ids) {
          try {
            const data = await pdfService.buildLetterPdfData(id, req.user!.projectIds)
            const bytes = await pdfService.renderMaintenanceLetterPdf(data)
            sink.add(`MaintenanceLetter_${data.unitNumber || id}_${data.financialYear}.pdf`, bytes)
          } catch (e) {
            sink.fail(`letter_${id}`, e instanceof Error ? e.message : String(e))
          }
        }
      }
    )
    // Per-record render failures are reported inside the archive's
    // _export-report.txt (see zipExportService) — the response itself is
    // committed once streaming starts, which is why nothing is returned here.
  } catch (e) { next(e) }
})

router.get('/:id', requirePermission('letters:read'), async (req, res, next) => {
  try { res.json(await letterService.getLetterById(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/batch', requirePermission('letters:write'), async (req, res, next) => {
  try { res.json(await letterService.createBatchLetters(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('letters:write'), async (req, res, next) => {
  try { res.json(await letterService.updateLetter(Number(req.params.id), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('letters:delete'), async (req, res, next) => {
  try { await letterService.deleteLetter(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

router.post('/bulk-delete', requirePermission('letters:delete'), async (req, res, next) => {
  try { await letterService.bulkDeleteLetters(req.body.ids ?? req.body, req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

// Add-ons
router.get('/:id/addons', requirePermission('letters:read'), async (req, res, next) => {
  try { res.json(await letterService.getLetterAddOns(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/addons', requirePermission('letters:write'), async (req, res, next) => {
  try { res.status(201).json(await letterService.addLetterAddOn(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/addons/:id', requirePermission('letters:write'), async (req, res, next) => {
  try { await letterService.deleteAddOn(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

// PDF generation (CHG3-007) — server-rendered maintenance letter, application/pdf.
// Read-only: consumes authoritative backend records, never mutates business data.
router.get('/:id/pdf', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const data = await pdfService.buildLetterPdfData(Number(req.params.id), req.user!.projectIds)
    const bytes = await pdfService.renderMaintenanceLetterPdf(data)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="MaintenanceLetter_${data.unitNumber}_${data.financialYear}.pdf"`)
    res.send(Buffer.from(bytes))
  } catch (e) { next(e) }
})

// Detailed letter calculation
router.post('/detailed-calculation', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const { unit_id, financial_year, project_id } = req.body as Record<string, unknown>
    const uid = Number(unit_id)
    const fy = String(financial_year || '')
    const pid = Number(project_id)

    if (!uid || !fy || !pid) return res.status(400).json({ error: 'unit_id, financial_year, project_id required' })
    if (req.user!.projectIds && !req.user!.projectIds.includes(pid)) {
      return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    }

    const unit = await require('../db/prisma').prisma.unit.findUnique({ where: { id: uid } })
    if (!unit) return res.status(404).json({ error: 'Unit not found' })
    if (unit.projectId !== pid) return res.status(404).json({ error: 'Unit not found' })

    const rate = await require('../db/prisma').prisma.maintenanceRate.findFirst({
      where: { projectId: pid, financialYear: fy, OR: [{ unitType: unit.unitType }, { unitType: 'All' }] },
    })
    if (!rate) return res.status(404).json({ error: 'Rate not found for this FY/unit type' })

    // ── Electron parity: detailed calculation is driven by the STORED letter ──
    // (generateDetailedLetter reads getCurrentLetter first; if no letter exists it
    // throws). Current-year charges in Electron are ONLY the base amount (na_tax,
    // solar, cable and GST are not part of the detailed current-charges block —
    // GST arrives via add-ons). amount_payable_after_due equals the grand total
    // (no extra arrears penalty is added on top).
    const existingLetter = await require('../db/prisma').prisma.maintenanceLetter.findUnique({
      where: { unitId_financialYear: { unitId: uid, financialYear: fy } },
      include: { addOns: { orderBy: { id: 'asc' } } },
    })
    if (!existingLetter) {
      return res.status(404).json({ error: 'Maintenance letter not found for the specified project, unit, and financial year' })
    }

    const storedBaseAmount = Number(existingLetter.baseAmount ?? 0)
    const storedArrears = Number(existingLetter.arrears ?? 0)
    const storedDiscount = Number(existingLetter.discountAmount ?? 0)
    const storedFinal = Number(existingLetter.finalAmount ?? 0)
    const storedSnapshotRate = Number(existingLetter.snapshotRatePerSqft ?? 0)
    const storedSnapshotPenalty = Number(existingLetter.snapshotPenaltyPercentage ?? 0)
    const storedSnapshotDiscount = Number(existingLetter.snapshotDiscountPercentage ?? 0)

    const chargesConfig = await require('../db/prisma').prisma.projectChargesConfig.findUnique({ where: { projectId: pid } })
    const penaltyPct = storedSnapshotPenalty > 0
      ? storedSnapshotPenalty
      : Number(chargesConfig?.penaltyPercentage ?? rate.penaltyPercentage ?? 0)
    const penaltyLabel = chargesConfig?.penaltyLabel === 'Late Payment Charges' ? 'Late Payment Charges' : 'Penalty'
    const discountPct = storedSnapshotDiscount > 0
      ? storedSnapshotDiscount
      : (storedBaseAmount > 0 && storedDiscount > 0 ? (storedDiscount / storedBaseAmount) * 100 : 0)

    const ratePerSqft = storedSnapshotRate > 0
      ? storedSnapshotRate
      : (unit.areaSqft > 0 ? storedBaseAmount / Number(unit.areaSqft) : Number(rate.ratePerSqft))

    // Arrears from previous FY letters (mirror of Electron's
    // calculateArrearsBreakdownForCurrentFinancialYear + stored-vs-computed
    // selection from generateDetailedLetter).
    const { normalizeMoney } = require('../utils/money') as typeof import('../utils/money')
    const { getArrearsBreakdownEntries, getSourceArrearsHistoryEntries } =
      require('../services/letterService') as typeof import('../services/letterService')
    const unitType = unit.unitType as string | undefined
    const computedBreakdown = await getArrearsBreakdownEntries({
      projectId: pid,
      unitId: uid,
      targetFinancialYear: fy,
      unitType,
      fallbackPenalty: Number(chargesConfig?.penaltyPercentage ?? 0),
    })
    const sourceArrearsHistory = await getSourceArrearsHistoryEntries({
      projectId: pid,
      unitId: uid,
      targetFinancialYear: fy,
      unitType,
      fallbackPenalty: Number(chargesConfig?.penaltyPercentage ?? 0),
    })
    const computedTotal = normalizeMoney(
      computedBreakdown.reduce((s, e) => s + e.total_with_penalty, 0),
    )
    let arrears_breakdown: Array<{ financial_year: string; outstanding?: number; amount: number; penalty: number; total_with_penalty?: number }> =
      computedBreakdown.map((e) => ({ ...e, outstanding: e.amount }))
    let totalArrears = computedTotal
    if (storedArrears <= 0) {
      arrears_breakdown = []
    } else if (Math.abs(storedArrears - computedTotal) > 0.01) {
      arrears_breakdown = [{ financial_year: 'Brought Forward', amount: storedArrears, penalty: 0, total_with_penalty: storedArrears }]
    }
    totalArrears = storedArrears > 0 ? storedArrears : computedTotal

    // Add-ons from the stored letter (Electron: getCurrentLetterAddOns).
    const letterAddOns = (existingLetter.addOns ?? [])
      .map((a: { addonName: string; addonAmount: unknown }) => ({ description: a.addonName, amount: Number(a.addonAmount) }))
      .filter((a: { description: string; amount: number }) => a.amount > 0)

    // Electron: calculateCurrentYearCharges returns base_amount only; na_tax/solar/cable = 0.
    const baseAmount = storedBaseAmount
    const naTax = 0
    const solar = 0
    const cable = 0
    const charges_breakdown = letterAddOns
    const totalCurrentCharges = baseAmount + charges_breakdown.reduce((s: number, c: { description: string; amount: number }) => s + c.amount, 0)

    // Electron: totals
    const totalBeforeDiscount = totalArrears + totalCurrentCharges
    const discountAmount = storedDiscount
    const amountPayableBeforeDue = storedFinal
    const amountPayableAfterDue = totalBeforeDiscount

    const dueDate = existingLetter.dueDate
      ? (existingLetter.dueDate instanceof Date ? existingLetter.dueDate.toISOString().slice(0, 10) : String(existingLetter.dueDate))
      : null

    res.json({
      unit_details: { unit_number: unit.unitNumber, owner_name: unit.ownerName, plot_area: Number(unit.areaSqft), rate_per_sqft: ratePerSqft },
      arrears_breakdown,
      source_arrears_history: sourceArrearsHistory,
      penalty_percentage: penaltyPct,
      penalty_label: penaltyLabel,
      discount_percentage: discountPct,
      due_date: dueDate,
      current_year_charges: { base_amount: baseAmount, na_tax: naTax, solar_contribution: solar, cable_charges: cable },
      charges_breakdown,
      totals: {
        total_arrears_with_penalty: totalArrears,
        total_current_charges: totalCurrentCharges,
        grand_total_before_discount: totalBeforeDiscount,
        early_payment_discount: discountAmount,
        amount_payable_before_due: amountPayableBeforeDue,
        amount_payable_after_due: amountPayableAfterDue,
        penalty_percentage: penaltyPct,
        penalty_label: penaltyLabel,
      },
    })
  } catch (e) { next(e) }
})

// All add-ons (global)
router.get('/addons/all', requirePermission('letters:read'), async (_req, res, next) => {
  try {
    const { prisma } = require('../db/prisma')
    const addOns = await prisma.addOn.findMany()
    res.json(addOns.map((a: Record<string, unknown>) => ({
      id: a.id,
      addon_name: a.addonName,
      addon_amount: Number(a.addonAmount),
      letter_id: a.letterId,
      remarks: a.remarks,
    })))
  } catch (e) { next(e) }
})

// C-4: Recalculation context (preview)
router.get('/:id/recalculation-context', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const context = await letterService.getRecalculationContext(Number(req.params.id), req.user!.projectIds)
    res.json(context)
  } catch (e) { next(e) }
})

// C-4: Recalculate from current rate (mutation)
router.post('/:id/recalculate', requirePermission('letters:write'), async (req, res, next) => {
  try {
    const letter = await letterService.recalculateFromCurrentRate(Number(req.params.id), req.user!.projectIds)
    res.json(letter)
  } catch (e) { next(e) }
})

export default router
