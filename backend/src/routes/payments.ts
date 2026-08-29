import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as paymentService from '../services/paymentService'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('payments:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await paymentService.listPayments(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

router.post('/', requirePermission('payments:write'), async (req, res, next) => {
  try { res.status(201).json(await paymentService.createPayment(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('payments:write'), async (req, res, next) => {
  try { res.json(await paymentService.updatePayment(Number(req.params.id), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('payments:delete'), async (req, res, next) => {
  try { await paymentService.deletePayment(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

router.post('/bulk-delete', requirePermission('payments:delete'), async (req, res, next) => {
  try { await paymentService.bulkDeletePayments(req.body.ids ?? req.body, req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

// Receipt PDF (cloud mode — returns receipt data)
router.get('/:id/receipt-pdf', requirePermission('payments:read'), async (req, res, next) => {
  try {
    const { prisma } = require('../db/prisma')
    const id = Number(req.params.id)
    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { unit: true, receipt: true },
    })
    if (!payment) return res.status(404).json({ error: 'Payment not found' })

    const project = await prisma.project.findUnique({ where: { id: payment.projectId } })
    let letterSnapshot: Record<string, unknown> | null = null
    if (payment.letterId) {
      const letter = await prisma.maintenanceLetter.findUnique({ where: { id: payment.letterId } })
      if (letter) {
        const addOns = await prisma.addOn.findMany({ where: { letterId: letter.id } })
        letterSnapshot = {
          financial_year: letter.financialYear,
          base_amount: Number(letter.baseAmount),
          arrears: Number(letter.arrears),
          discount_amount: Number(letter.discountAmount),
          final_amount: Number(letter.finalAmount),
          add_ons: addOns.map((a: Record<string, unknown>) => ({
            addon_name: a.addonName,
            addon_amount: Number(a.addonAmount),
          })),
        }
      }
    }

    res.json({
      payment_id: payment.id,
      receipt_number: payment.receipt?.receiptNumber || null,
      receipt_date: payment.paymentDate,
      payment_amount: Number(payment.paymentAmount),
      payment_mode: payment.paymentMode,
      reference_number: payment.referenceNumber,
      financial_year: payment.financialYear,
      unit_number: payment.unit?.unitNumber || '',
      owner_name: payment.unit?.ownerName || '',
      project_name: project?.name || '',
      letter_snapshot: letterSnapshot,
    })
  } catch (e) { next(e) }
})

export default router
