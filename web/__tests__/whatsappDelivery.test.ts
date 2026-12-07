import test from 'node:test'
import assert from 'node:assert/strict'
import { isWhatsAppRetryEligible, latestWhatsAppLog } from '../utils/whatsappDelivery'

test('WhatsApp retry eligibility is limited to failed messages below the attempt cap', () => {
  assert.equal(isWhatsAppRetryEligible({ id: '1', status: 'failed', attemptCount: 2 }), true)
  assert.equal(isWhatsAppRetryEligible({ id: '1', status: 'failed', attemptCount: 3 }), false)
  assert.equal(isWhatsAppRetryEligible({ id: '1', status: 'delivered', attemptCount: 1 }), false)
})

test('latest WhatsApp delivery record is selected by update time', () => {
  const latest = latestWhatsAppLog([
    { id: 'old', status: 'sent', updatedAt: '2026-01-01T00:00:00Z' },
    { id: 'new', status: 'delivered', updatedAt: '2026-01-02T00:00:00Z' },
  ])
  assert.equal(latest?.id, 'new')
})
