import express, { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { AppError } from '../middleware/error'
import * as whatsappService from '../services/whatsappService'
import { prisma } from '../db/prisma'
import { platformScope, runWithTenantScope } from '../tenant/context'
const publicRouter = Router()

// Meta status webhook — public, no auth
publicRouter.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body ?? {})
  const signature = String(req.headers['x-hub-signature-256'] ?? '')
  if (!whatsappService.verifyMetaWebhookSignature(raw, signature)) return res.sendStatus(401)
  try {
    // The signature is verified above, so the provider is trusted to name the
    // message. The work runs in a platform scope because a webhook names one
    // message, not one caller's societies.
    await runWithTenantScope(platformScope('whatsapp-webhook'), () =>
      whatsappService.handleStatusWebhook(JSON.parse(raw) as Record<string, unknown>)
    )
    res.sendStatus(200)
  } catch {
    res.sendStatus(400)
  }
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

// Send maintenance letter via WhatsApp — PRA-4 (readiness audit):
// the referenced letter/payment must belong to the caller's project scope.
router.post('/letter', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, letterId, recipientPhone, pdfUrl } = req.body
    if (!projectId || !letterId || !recipientPhone)
      return res
        .status(400)
        .json({ error: 'projectId, letterId, recipientPhone required', code: 'VALIDATION_ERROR' })
    const letter = await whatsappService.assertLetterScope(Number(letterId), req.user!.projectIds)
    if (!letter || letter.projectId !== Number(projectId))
      return res
        .status(400)
        .json({ error: 'Letter does not belong to project', code: 'VALIDATION_ERROR' })
    let pdf = pdfUrl as string | undefined
    if (!pdf) pdf = letter?.pdfStorageUrl ?? undefined
    if (!pdf)
      return res.status(400).json({
        error: 'pdfUrl required or letter has no pdfStorageUrl — upload PDF to R2 first',
        code: 'VALIDATION_ERROR'
      })
    const result = await whatsappService.sendMaintenanceLetter({
      projectId: Number(projectId),
      unitId: unitId ? Number(unitId) : letter.unitId,
      letterId: Number(letterId),
      recipientPhone: whatsappService.validateRecipientPhone(String(recipientPhone)),
      pdfUrl: String(pdf),
      userId: req.user!.id
    })
    // A failed/not-configured provider must never surface as HTTP 2xx: the web
    // console shows a success toast on resolve, which would falsely claim the
    // letter was delivered. The attempt is still recorded in whatsapp_logs.
    if (!result.success)
      return res.status(503).json({
        error: result.error ?? 'WhatsApp delivery failed',
        code: 'PROVIDER_UNAVAILABLE',
        ...result
      })
    res.json(result)
  } catch (e) {
    next(e)
  }
})

// Send payment link via WhatsApp — PRA-4: explicit projectId must be in scope.
router.post('/payment-link', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, letterId, recipientPhone, paymentUrl, amount, dueDate } = req.body
    if (!projectId || !recipientPhone || !paymentUrl)
      return res
        .status(400)
        .json({ error: 'projectId, recipientPhone, paymentUrl required', code: 'VALIDATION_ERROR' })
    whatsappService.assertProjectScope(Number(projectId), req.user!.projectIds)
    if (!/^\d{10,15}$/.test(whatsappService.normalizePhone(String(recipientPhone))))
      return res
        .status(400)
        .json({ error: 'A valid recipient phone number is required', code: 'VALIDATION_ERROR' })
    const result = await whatsappService.sendPaymentLink({
      projectId: Number(projectId),
      unitId: Number(unitId ?? letterId ?? 0),
      letterId: Number(letterId ?? 0),
      recipientPhone: String(recipientPhone),
      paymentUrl: String(paymentUrl),
      amount: Number(amount ?? 0),
      dueDate: dueDate ? String(dueDate) : undefined,
      userId: req.user!.id
    })
    if (!result.success)
      return res.status(503).json({
        error: result.error ?? 'WhatsApp delivery failed',
        code: 'PROVIDER_UNAVAILABLE',
        ...result
      })
    res.json(result)
  } catch (e) {
    next(e)
  }
})

// Send receipt via WhatsApp — PRA-4: payment must belong to caller's scope.
router.post('/receipt', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, paymentId, recipientPhone, pdfUrl, receiptNumber } = req.body
    if (!projectId || !paymentId || !recipientPhone)
      return res
        .status(400)
        .json({ error: 'projectId, paymentId, recipientPhone required', code: 'VALIDATION_ERROR' })
    await whatsappService.assertPaymentScopeForUser(Number(paymentId), req.user!.projectIds)
    const payment = await prisma.payment.findUnique({
      where: { id: Number(paymentId) },
      select: { projectId: true, unitId: true }
    })
    if (!payment || payment.projectId !== Number(projectId))
      return res
        .status(400)
        .json({ error: 'Payment does not belong to project', code: 'VALIDATION_ERROR' })
    let pdf = pdfUrl as string | undefined
    if (!pdf) {
      const receipt = await prisma.receipt.findUnique({
        where: { paymentId: Number(paymentId) },
        select: { pdfStorageUrl: true, receiptNumber: true }
      })
      pdf = receipt?.pdfStorageUrl ?? undefined
      if (!receiptNumber && receipt?.receiptNumber)
        (req.body as Record<string, unknown>).receiptNumber = receipt.receiptNumber
    }
    if (!pdf)
      return res.status(400).json({
        error: 'pdfUrl required or receipt has no pdfStorageUrl — upload receipt PDF to R2 first',
        code: 'VALIDATION_ERROR'
      })
    const result = await whatsappService.sendReceipt({
      projectId: Number(projectId),
      unitId: Number(unitId ?? payment.unitId),
      paymentId: Number(paymentId),
      recipientPhone: whatsappService.validateRecipientPhone(String(recipientPhone)),
      pdfUrl: String(pdf),
      receiptNumber: String(receiptNumber ?? paymentId),
      userId: req.user!.id
    })
    if (!result.success)
      return res.status(503).json({
        error: result.error ?? 'WhatsApp delivery failed',
        code: 'PROVIDER_UNAVAILABLE',
        ...result
      })
    res.json(result)
  } catch (e) {
    next(e)
  }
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
    if (req.query.status) where.status = String(req.query.status)
    if (req.query.recipient) where.recipientPhone = { contains: String(req.query.recipient) }
    if (req.query.letterId) where.letterId = Number(req.query.letterId)
    if (req.query.paymentId) where.paymentId = Number(req.query.paymentId)
    const logs = await prisma.whatsAppLog.findMany({
      where: where as never,
      orderBy: { createdAt: 'desc' },
      take: 100
    })
    res.json(logs)
  } catch (e) {
    next(e)
  }
})

router.post('/logs/:id/retry', requirePermission('whatsapp:write'), async (req, res, next) => {
  try {
    res.json(
      await whatsappService.retryMessage(String(req.params.id), req.user!.projectIds, req.user!.id)
    )
  } catch (e) {
    next(e)
  }
})

export { publicRouter as whatsappPublicRouter }
export default router
