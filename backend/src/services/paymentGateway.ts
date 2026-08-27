/**
 * Payment Gateway abstraction — Razorpay primary, PhonePe optional.
 * Keeps gateway behind an interface so a second provider can be added later.
 */
import crypto from 'crypto'

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface GatewayOrder {
  gateway: string
  gatewayOrderId: string
  amount: number // in paise
  currency: string
  receipt: string
  status: string
}

export interface VerifyResult {
  valid: boolean
  gatewayPaymentId?: string
  gatewayOrderId?: string
}

export interface PaymentGateway {
  name: string
  createOrder(params: { amount: number; currency: string; receipt: string; notes?: Record<string, string> }): Promise<GatewayOrder>
  verifySignature(params: { orderId: string; paymentId: string; signature: string }): boolean
  verifyWebhookSignature(payload: string, signature: string, secret: string): boolean
}

// ---------------------------------------------------------------------------
// Razorpay implementation
// ---------------------------------------------------------------------------

class RazorpayGateway implements PaymentGateway {
  name = 'razorpay'

  private get keyId(): string { return process.env.RAZORPAY_KEY_ID ?? '' }
  private get keySecret(): string { return process.env.RAZORPAY_KEY_SECRET ?? '' }

  get isConfigured(): boolean { return Boolean(this.keyId && this.keySecret) }

  async createOrder(params: { amount: number; currency: string; receipt: string; notes?: Record<string, string> }): Promise<GatewayOrder> {
    if (!this.isConfigured) {
      if (process.env.NODE_ENV === 'production') throw new Error('Razorpay not configured — set RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET')
      const mockId = `order_mock_${Date.now()}`
      return { gateway: this.name, gatewayOrderId: mockId, amount: params.amount, currency: params.currency, receipt: params.receipt, status: 'created' }
    }

    const auth = Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: params.amount, // paise
        currency: params.currency,
        receipt: params.receipt,
        notes: params.notes,
      }),
    })
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Razorpay createOrder failed: ${res.status} ${body}`)
    }
    const data = await res.json() as { id: string; amount: number; currency: string; receipt: string; status: string }
    return { gateway: this.name, gatewayOrderId: data.id, amount: data.amount, currency: data.currency, receipt: data.receipt, status: data.status }
  }

  verifySignature(params: { orderId: string; paymentId: string; signature: string }): boolean {
    if (!this.keySecret) return false
    const expected = crypto.createHmac('sha256', this.keySecret).update(`${params.orderId}|${params.paymentId}`).digest('hex')
    if (expected.length !== params.signature.length) return false
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(params.signature))
  }

  verifyWebhookSignature(payload: string, signature: string, secret: string): boolean {
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex')
    if (expected.length !== signature.length) return false
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const razorpayGateway = new RazorpayGateway()

export function getGateway(name?: string): PaymentGateway {
  // Currently only Razorpay; PhonePe can be added here
  if (!name || name === 'razorpay') return razorpayGateway
  throw new Error(`Unknown gateway: ${name}`)
}
