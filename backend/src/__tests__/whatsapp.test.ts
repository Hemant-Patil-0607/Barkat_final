import crypto from 'crypto'
import { normalizePhone, validateRecipientPhone, verifyMetaWebhookSignature } from '../services/whatsappService'

describe('WhatsApp delivery security helpers', () => {
  afterEach(() => { delete process.env.WHATSAPP_APP_SECRET })

  it('normalizes Indian recipient numbers and rejects invalid values', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('919876543210')
    expect(validateRecipientPhone('09876543210')).toBe('919876543210')
    expect(() => validateRecipientPhone('abc')).toThrow('valid recipient phone')
  })

  it('verifies Meta signatures and rejects tampering or missing configuration', () => {
    const body = JSON.stringify({ entry: [] })
    process.env.WHATSAPP_APP_SECRET = 'secret'
    const signature = `sha256=${crypto.createHmac('sha256', 'secret').update(body).digest('hex')}`
    expect(verifyMetaWebhookSignature(body, signature)).toBe(true)
    expect(verifyMetaWebhookSignature(body + 'x', signature)).toBe(false)
    delete process.env.WHATSAPP_APP_SECRET
    expect(verifyMetaWebhookSignature(body, signature)).toBe(false)
  })
})
