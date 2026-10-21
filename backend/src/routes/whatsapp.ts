import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { AppError } from '../middleware/error'
import * as whatsappService from '../services/whatsappService'
import { prisma } from '../db/prisma'

const publicRouter = Router()

// Meta status webhook — public, no auth
publicRouter.post('/webhook', async (req, res) => {
  try { await whatsappService.handleStatusWebhook(req.body as Record<string, unknown>); res.sendStatus(200) } catch { res.sendStatus(200) }
})

publicRouter.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'] as string
  const token = req.query['hub.verify_token'] as string
  const challenge = req.query['hub.challenge'] as string
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN
  if (!verifyToken) return res.status(500).send('WHATSAPP_VERIFY_TOKEN not configured')
  if (mode === 'subscribe' && token === verifyToken) return res.status(200).send(challenge)
  return res.sendStatus(403)
})

const router = Router()
router.use(authenticate)

// Send maintenance letter via WhatsApp
router.post('/letter', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, letterId, recipientPhone, pdfUrl } = req.body
    if (!projectId || !letterId || !recipientPhone) return res.status(400).json({ error: 'projectId, letterId, recipientPhone required', code: 'VALIDATION_ERROR' })
    let pdf = pdfUrl as string | undefined
    if (!pdf) {
      const letter = await prisma.maintenanceLetter.findUnique({ where: { id: Number(letterId) }, select: { pdfStorageUrl: true } })
      pdf = letter?.pdfStorageUrl ?? undefined
    }
    if (!pdf) return res.status(400).json({ error: 'pdfUrl required or letter has no pdfStorageUrl — upload PDF to R2 first', code: 'VALIDATION_ERROR' })
    const result = await whatsappService.sendMaintenanceLetter({ projectId: Number(projectId), unitId: unitId ? Number(unitId) : Number(letterId), letterId: Number(letterId), recipientPhone: String(recipientPhone), pdfUrl: String(pdf), userId: req.user!.id })
    res.json(result)
  } catch (e) { next(e) }
})

// Send payment link via WhatsApp
router.post('/payment-link', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, letterId, recipientPhone, paymentUrl, amount, dueDate } = req.body
    if (!projectId || !recipientPhone || !paymentUrl) return res.status(400).json({ error: 'projectId, recipientPhone, paymentUrl required', code: 'VALIDATION_ERROR' })
    const result = await whatsappService.sendPaymentLink({
      projectId: Number(projectId),
      unitId: Number(unitId ?? letterId ?? 0),
      letterId: Number(letterId ?? 0),
      recipientPhone: String(recipientPhone),
      paymentUrl: String(paymentUrl),
      amount: Number(amount ?? 0),
      dueDate: dueDate ? String(dueDate) : undefined,
      userId: req.user!.id,
    })
    res.json(result)
  } catch (e) { next(e) }
})

// Send receipt via WhatsApp
router.post('/receipt', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, paymentId, recipientPhone, pdfUrl, receiptNumber } = req.body
    if (!projectId || !paymentId || !recipientPhone) return res.status(400).json({ error: 'projectId, paymentId, recipientPhone required', code: 'VALIDATION_ERROR' })
    let pdf = pdfUrl as string | undefined
    if (!pdf) {
      const receipt = await prisma.receipt.findUnique({ where: { paymentId: Number(paymentId) }, select: { pdfStorageUrl: true, receiptNumber: true } })
      pdf = receipt?.pdfStorageUrl ?? undefined
      if (!receiptNumber && receipt?.receiptNumber) (req.body as Record<string, unknown>).receiptNumber = receipt.receiptNumber
    }
    if (!pdf) return res.status(400).json({ error: 'pdfUrl required or receipt has no pdfStorageUrl — upload receipt PDF to R2 first', code: 'VALIDATION_ERROR' })
    const result = await whatsappService.sendReceipt({
      projectId: Number(projectId),
      unitId: Number(unitId ?? 0),
      paymentId: Number(paymentId),
      recipientPhone: String(recipientPhone),
      pdfUrl: String(pdf),
      receiptNumber: String(receiptNumber ?? paymentId),
      userId: req.user!.id,
    })
    res.json(result)
  } catch (e) { next(e) }
})

// List logs
router.get('/logs', requirePermission('whatsapp:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    const where: Record<string, unknown> = {}
    // D19: same explicit-projectId scope guard as the other list endpoints.
    if (projectId && req.user!.projectIds && !req.user!.projectIds.includes(projectId)) {
      next(new AppError(403, 'Access denied to this project', 'FORBIDDEN'))
      return
    }
    if (projectId) where.projectId = projectId
    else if (req.user!.projectIds) where.projectId = { in: req.user!.projectIds }
    const logs = await prisma.whatsAppLog.findMany({ where: where as never, orderBy: { createdAt: 'desc' }, take: 100 })
    res.json(logs)
  } catch (e) { next(e) }
})

export { publicRouter as whatsappPublicRouter }
export default router
