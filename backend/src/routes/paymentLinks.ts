import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { authenticate, optionalAuth } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as paymentLinkService from '../services/paymentLinkService'
import { razorpayGateway } from '../services/paymentGateway'
import { prisma } from '../db/prisma'
import { normalizeMoney } from '../utils/money'

const router = Router()

// Rate limit for public payment link order creation (per token, 3 per hour)
const paymentOrderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,
  keyGenerator: (req) => `pl_order_${req.params.token}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many payment requests for this link. Please try again later.', code: 'RATE_LIMITED' },
})

// Create payment link (staff)
router.post('/', authenticate, requirePermission('payments:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, letterId, expiresInDays } = req.body
    if (!projectId || !unitId || !letterId) return res.status(400).json({ error: 'projectId, unitId, letterId required', code: 'VALIDATION_ERROR' })
    const link = await paymentLinkService.createPaymentLink(
      { projectId: Number(projectId), unitId: Number(unitId), letterId: Number(letterId), expiresInDays: expiresInDays ? Number(expiresInDays) : undefined, createdById: req.user!.id },
      req.user!.projectIds,
    )

    // Create Razorpay order for this link (amount in paise, server-calculated)
    const order = await razorpayGateway.createOrder({
      amount: normalizeMoney(Number(link.amount) * 100),
      currency: 'INR',
      receipt: `pl_${link.id}`,
      notes: { payment_link_id: link.id, project_id: String(link.projectId), unit_id: String(link.unitId) },
    })
    await prisma.paymentLink.update({ where: { id: link.id }, data: { gatewayOrderId: order.gatewayOrderId } })

    const baseUrl = process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
    res.status(201).json({ link: { ...link, gatewayOrderId: order.gatewayOrderId }, order, paymentUrl: `${baseUrl}/pay/${link.token}` })
  } catch (e) { next(e) }
})

// Public: open payment link (no auth — token is the auth)
router.get('/:token', optionalAuth, async (req, res, next) => {
  try {
    const result = await paymentLinkService.getPaymentLinkByToken(req.params.token)
    res.json(result)
  } catch (e) { next(e) }
})

// Public: create Razorpay order for link (called when resident opens link)
router.post('/:token/order', paymentOrderLimiter, async (req, res, next) => {
  try {
    const { link, currentPayable } = await paymentLinkService.getPaymentLinkByToken(req.params.token)
    if (currentPayable <= 0) return res.status(400).json({ error: 'No payable amount', code: 'NO_PAYABLE' })

    const order = await razorpayGateway.createOrder({
      amount: normalizeMoney(currentPayable * 100),
      currency: 'INR',
      receipt: `pl_${link.id}_${Date.now()}`,
      notes: { payment_link_id: link.id, project_id: String(link.projectId) },
    })
    // Update link with latest order
    await prisma.paymentLink.update({ where: { id: link.id }, data: { gatewayOrderId: order.gatewayOrderId } })
    res.json({ order, amount: currentPayable, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID ?? null })
  } catch (e) { next(e) }
})

// Public: verify payment after Razorpay checkout
router.post('/:token/verify', async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing verification fields', code: 'VALIDATION_ERROR' })
    }
    const valid = razorpayGateway.verifySignature({ orderId: razorpay_order_id, paymentId: razorpay_payment_id, signature: razorpay_signature })
    if (!valid) return res.status(400).json({ error: 'Invalid payment signature', code: 'INVALID_SIGNATURE' })
    res.json({ verified: true })
  } catch (e) { next(e) }
})

router.get('/', authenticate, requirePermission('payments:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await paymentLinkService.listPaymentLinks(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

router.delete('/:id', authenticate, requirePermission('payments:write'), async (req, res, next) => {
  try { res.json(await paymentLinkService.cancelPaymentLink(req.params.id, req.user!.projectIds)) } catch (e) { next(e) }
})

export default router
