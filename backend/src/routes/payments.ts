import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as paymentService from '../services/paymentService'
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

// C-3: bulk receipt ZIP (UI-004) — server-rendered receipt PDFs streamed as one
// archive. Same contract as the letters ZIP: up-front authorization for every
// requested id, streaming render, per-record failures listed in the archive's
// _export-report.txt rather than silently omitted.
router.get('/export-receipts-zip', requirePermission('payments:read'), async (req, res, next) => {
  try {
    const ids = parseIds(req.query.ids)
    if (ids.length === 0) {
      return res.status(400).json({ error: 'At least one payment id is required', code: 'VALIDATION_ERROR' })
    }
    if (ids.length > zipExportService.MAX_ZIP_ENTRIES) {
      return res.status(413).json({
        error: `Export limited to ${zipExportService.MAX_ZIP_ENTRIES} receipts per archive.`,
        code: 'VALIDATION_ERROR',
      })
    }

    const found = await prisma.payment.findMany({
      where: { id: { in: ids } },
      select: { id: true, projectId: true },
    })
    const byId = new Map(found.map((p) => [p.id, p]))
    const missing = ids.filter((id) => !byId.has(id))
    if (missing.length > 0) {
      return res.status(404).json({ error: `Payment(s) not found: ${missing.join(', ')}`, code: 'NOT_FOUND' })
    }
    const foreign = ids.filter((id) => req.user!.projectIds && !req.user!.projectIds.includes(byId.get(id)!.projectId))
    if (foreign.length > 0) {
      return res.status(403).json({ error: `Access denied to payment(s): ${foreign.join(', ')}`, code: 'FORBIDDEN' })
    }

    const stamp = new Date().toISOString().slice(0, 10)
    await zipExportService.streamZip(
      res,
      { zipName: `receipts_${stamp}.zip` },
      async (sink) => {
        for (const id of ids) {
          try {
            const data = await pdfService.buildReceiptPdfData(id, req.user!.projectIds)
            const bytes = await pdfService.renderReceiptPdf(data)
            const unit = data.unitNumber || String(id)
            sink.add(`Receipt_${unit}_${data.receiptNumber}.pdf`, bytes)
          } catch (e) {
            sink.fail(`payment_${id}`, e instanceof Error ? e.message : String(e))
          }
        }
      }
    )
    // Failures are reported inside the archive (see zipExportService contract).
  } catch (e) { next(e) }
})

export default router
