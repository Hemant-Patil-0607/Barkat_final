import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { authenticate, optionalAuth } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as paymentLinkService from '../services/paymentLinkService'
import { runWithTenantScope } from '../tenant/context'
import { scopeForPaymentLinkToken } from '../tenant/resolve'

const router = Router()

// Direct-UPI submissions are unauthenticated (the token is the auth), so they are
// rate-limited per token to blunt UTR-spam / enumeration.
const upiSubmissionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  keyGenerator: (req) => `pl_utr_${req.params.token}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many payment submissions for this link. Please try again later.',
    code: 'RATE_LIMITED'
  }
})

// Create payment link (staff)
router.post('/', authenticate, requirePermission('payments:write'), async (req, res, next) => {
  try {
    const { projectId, unitId, letterId, expiresInDays } = req.body
    if (!projectId || !unitId || !letterId)
      return res
        .status(400)
        .json({ error: 'projectId, unitId, letterId required', code: 'VALIDATION_ERROR' })
    const link = await paymentLinkService.createPaymentLink(
      {
        projectId: Number(projectId),
        unitId: Number(unitId),
        letterId: Number(letterId),
        expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
        createdById: req.user!.id
      },
      req.user!.projectIds
    )
    const baseUrl = process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
    res.status(201).json({ link, paymentUrl: `${baseUrl}/pay/${link.token}` })
  } catch (e) {
    next(e)
  }
})

// Public: open payment link (no auth — token is the auth).
// Returns the re-calculated payable amount and the society direct-UPI details
// (UPI ID, payee, QR data URL generated from the live config).
router.get('/:token', optionalAuth, async (req, res, next) => {
  try {
    const token = String(req.params.token)
    // The token is the authorisation. The server resolves the link's society
    // and runs the work inside that society's scope, so the public route can
    // only ever see the one society the token belongs to.
    const scope = await scopeForPaymentLinkToken(token, 'public-link')
    const result = await runWithTenantScope(
      scope,
      () => paymentLinkService.getPaymentLinkByToken(token),
      {
        override: true
      }
    )
    res.json(result)
  } catch (e) {
    next(e)
  }
})

// Public: resident declares a direct-UPI payment (UTR). Always lands Pending —
// it is never treated as received money until an accountant verifies it.
router.post('/:token/utr', upiSubmissionLimiter, async (req, res, next) => {
  try {
    const token = String(req.params.token)
    const scope = await scopeForPaymentLinkToken(token, 'public-link')
    const result = await runWithTenantScope(
      scope,
      () => paymentLinkService.recordUpiSubmission(token, req.body ?? {}),
      { override: true }
    )
    res.status(202).json(result)
  } catch (e) {
    next(e)
  }
})

router.get('/', authenticate, requirePermission('payments:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await paymentLinkService.listPaymentLinks(req.user!.projectIds, projectId))
  } catch (e) {
    next(e)
  }
})

router.delete('/:id', authenticate, requirePermission('payments:write'), async (req, res, next) => {
  try {
    res.json(
      await paymentLinkService.cancelPaymentLink(String(req.params.id), req.user!.projectIds)
    )
  } catch (e) {
    next(e)
  }
})

export default router
