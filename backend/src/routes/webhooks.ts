import { Router } from 'express'
import express from 'express'
import { handleRazorpayWebhook } from '../services/webhookService'

const router = Router()

// Razorpay webhook — needs raw body for signature verification
router.post('/razorpay', express.raw({ type: 'application/json' }), async (req, res) => {
  const signature = req.headers['x-razorpay-signature'] as string ?? ''
  const rawBody = (req.body as Buffer).toString('utf-8')

  try {
    const result = await handleRazorpayWebhook(rawBody, signature)
    // Always return 200 to prevent Razorpay retries on our validation failures
    // (unless it's a real server error, which would throw)
    res.status(200).json(result)
  } catch (e: unknown) {
    console.error('[WEBHOOK] Razorpay error:', e)
    res.status(500).json({ processed: false, message: e instanceof Error ? e.message : 'Internal error' })
  }
})

export default router
