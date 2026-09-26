import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as paymentService from '../services/paymentService'
import * as pdfService from '../services/pdfService'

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
  try { res.json(await paymentService.bulkDeletePayments(req.body.ids ?? req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

// Receipt PDF (CHG3-007) — server-rendered payment receipt, application/pdf.
router.get('/:id/receipt-pdf', requirePermission('payments:read'), async (req, res, next) => {
  try {
    const data = await pdfService.buildReceiptPdfData(Number(req.params.id), req.user!.projectIds)
    const bytes = await pdfService.renderReceiptPdf(data)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="Receipt_${data.receiptNumber}.pdf"`)
    res.send(Buffer.from(bytes))
  } catch (e) { next(e) }
})

export default router
