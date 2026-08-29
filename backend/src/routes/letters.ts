import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as letterService from '../services/letterService'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await letterService.listLetters(req.user!.projectIds, projectId))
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

// PDF generation (cloud mode — returns PDF bytes)
router.get('/:id/pdf', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const letter = await letterService.getLetterById(Number(req.params.id), req.user!.projectIds)
    const unit = (letter as Record<string, unknown>).unit as Record<string, unknown> | undefined
    const project = (letter as Record<string, unknown>).project as Record<string, unknown> | undefined
    const addOns = await letterService.getLetterAddOns(Number(req.params.id), req.user!.projectIds)

    // Build a simplified PDF-ready JSON response for cloud mode
    // Full PDF rendering requires puppeteer or a PDF service (not bundled)
    res.json({
      letter_id: letter.id,
      unit_number: unit?.unit_number || unit?.unitNumber || '',
      owner_name: unit?.owner_name || unit?.ownerName || '',
      sector_code: unit?.sector_code || unit?.sectorCode || '',
      project_name: project?.name || '',
      financial_year: (letter as Record<string, unknown>).financial_year || (letter as Record<string, unknown>).financialYear || '',
      base_amount: Number((letter as Record<string, unknown>).base_amount ?? (letter as Record<string, unknown>).baseAmount ?? 0),
      arrears: Number((letter as Record<string, unknown>).arrears ?? 0),
      discount_amount: Number((letter as Record<string, unknown>).discount_amount ?? (letter as Record<string, unknown>).discountAmount ?? 0),
      final_amount: Number((letter as Record<string, unknown>).final_amount ?? (letter as Record<string, unknown>).finalAmount ?? 0),
      due_date: (letter as Record<string, unknown>).due_date || (letter as Record<string, unknown>).dueDate || null,
      snapshot_account_name: (letter as Record<string, unknown>).snapshot_account_name || (letter as Record<string, unknown>).snapshotAccountName || null,
      snapshot_bank_name: (letter as Record<string, unknown>).snapshot_bank_name || (letter as Record<string, unknown>).snapshotBankName || null,
      snapshot_account_no: (letter as Record<string, unknown>).snapshot_account_no || (letter as Record<string, unknown>).snapshotAccountNo || null,
      snapshot_ifsc_code: (letter as Record<string, unknown>).snapshot_ifsc_code || (letter as Record<string, unknown>).snapshotIfscCode || null,
      snapshot_branch: (letter as Record<string, unknown>).snapshot_branch || (letter as Record<string, unknown>).snapshotBranch || null,
      snapshot_branch_address: (letter as Record<string, unknown>).snapshot_branch_address || (letter as Record<string, unknown>).snapshotBranchAddress || null,
      add_ons: addOns.map((a: Record<string, unknown>) => ({
        addon_name: a.addon_name || a.addonName || '',
        addon_amount: Number(a.addon_amount ?? a.addonAmount ?? 0),
      })),
      ready_for_pdf: true,
    })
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

    const unit = await require('../db/prisma').prisma.unit.findUnique({ where: { id: uid } })
    if (!unit) return res.status(404).json({ error: 'Unit not found' })

    const rate = await require('../db/prisma').prisma.maintenanceRate.findFirst({
      where: { projectId: pid, financialYear: fy, OR: [{ unitType: unit.unitType }, { unitType: 'All' }] },
    })
    if (!rate) return res.status(404).json({ error: 'Rate not found for this FY/unit type' })

    const baseAmount = Number(unit.areaSqft) * Number(rate.ratePerSqft)
    const gstAmount = Number(rate.gstPercent) > 0 ? baseAmount * (Number(rate.gstPercent) / 100) : 0

    const chargesConfig = await require('../db/prisma').prisma.projectChargesConfig.findUnique({ where: { projectId: pid } })
    const naTax = Number(unit.areaSqft) * Number(chargesConfig?.naTaxRatePerSqft ?? 0)
    const solar = Number(chargesConfig?.solarContribution ?? 0)
    const cable = Number(chargesConfig?.cableCharges ?? 0)

    const charges_breakdown = [
      { description: 'Maintenance', amount: baseAmount },
      ...(naTax > 0 ? [{ description: 'NA Tax', amount: naTax }] : []),
      ...(solar > 0 ? [{ description: 'Solar Contribution', amount: solar }] : []),
      ...(cable > 0 ? [{ description: 'Cable Charges', amount: cable }] : []),
      ...(gstAmount > 0 ? [{ description: `GST (${rate.gstPercent}%)`, amount: gstAmount }] : []),
    ]
    const totalCurrentCharges = charges_breakdown.reduce((s, c) => s + c.amount, 0)

    const penaltyPct = Number(chargesConfig?.penaltyPercentage ?? rate.penaltyPercentage ?? 0)
    const discountPct = Number(chargesConfig?.earlyPaymentDiscountPercentage ?? 0)

    // Arrears from previous FY letters
    const prevLetters = await require('../db/prisma').prisma.maintenanceLetter.findMany({
      where: { unitId: uid, financialYear: { lt: fy } },
      orderBy: { financialYear: 'asc' },
    })
    let totalArrears = 0
    const arrears_breakdown: Array<{ financial_year: string; outstanding: number; penalty: number }> = []
    for (const pl of prevLetters) {
      const paid = await require('../db/prisma').prisma.payment.aggregate({
        where: { letterId: pl.id, paymentStatus: 'Received' },
        _sum: { paymentAmount: true },
      })
      const outstanding = Math.max(0, Number(pl.finalAmount) - Number(paid._sum.paymentAmount ?? 0))
      if (outstanding > 0) {
        const penalty = outstanding * (penaltyPct / 100)
        totalArrears += outstanding + penalty
        arrears_breakdown.push({ financial_year: pl.financialYear, outstanding, penalty })
      }
    }

    const totalBeforeDiscount = totalCurrentCharges + totalArrears
    const discountAmount = totalCurrentCharges * (discountPct / 100)
    const amountPayableBeforeDue = totalBeforeDiscount - discountAmount
    const amountPayableAfterDue = totalBeforeDiscount + totalArrears * (penaltyPct / 100)

    res.json({
      unit_details: { unit_number: unit.unitNumber, owner_name: unit.ownerName, plot_area: Number(unit.areaSqft), rate_per_sqft: Number(rate.ratePerSqft) },
      arrears_breakdown,
      penalty_percentage: penaltyPct,
      discount_percentage: discountPct,
      due_date: null,
      current_year_charges: { base_amount: baseAmount, na_tax: naTax, solar_contribution: solar, cable_charges: cable },
      charges_breakdown,
      totals: {
        total_arrears_with_penalty: totalArrears,
        total_current_charges: totalCurrentCharges,
        grand_total_before_discount: totalBeforeDiscount,
        early_payment_discount: discountAmount,
        amount_payable_before_due: amountPayableBeforeDue,
        amount_payable_after_due: amountPayableAfterDue,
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

export default router
