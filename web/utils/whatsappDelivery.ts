export type WhatsAppDeliveryLog = {
  id: string
  letterId?: number
  paymentId?: number
  status?: string
  failureReason?: string | null
  attemptCount?: number
  updatedAt?: string
}

export function isWhatsAppRetryEligible(log?: WhatsAppDeliveryLog | null): boolean {
  return Boolean(log && log.status === 'failed' && Number(log.attemptCount ?? 0) < 3)
}

export function latestWhatsAppLog(logs: WhatsAppDeliveryLog[]): WhatsAppDeliveryLog | null {
  return logs.length ? logs.slice().sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0] : null
}
