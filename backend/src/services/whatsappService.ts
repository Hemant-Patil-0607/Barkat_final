/**
 * WhatsApp Cloud API — Meta Business.
 * Sends only: maintenance letter PDF, payment link, receipt PDF.
 * Never exposes access token to frontend.
 */

import crypto from 'crypto'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

const GRAPH_BASE = 'https://graph.facebook.com'
const MAX_ATTEMPTS = Number(process.env.WHATSAPP_MAX_ATTEMPTS ?? 3)
const RETRY_BASE_SECONDS = Number(process.env.WHATSAPP_RETRY_BASE_SECONDS ?? 60)

function getConfig() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID
  const version = process.env.WHATSAPP_API_VERSION ?? 'v21.0'
  if (!token || !phoneId) return null
  return { token, phoneId, version }
}

export function isWhatsappConfigured(): boolean {
  return getConfig() !== null
}

interface SendResult {
  success: boolean
  wamId?: string
  error?: string
}

async function callGraph(body: Record<string, unknown>): Promise<SendResult> {
  const cfg = getConfig()
  if (!cfg) return { success: false, error: 'WhatsApp not configured' }

  try {
    const res = await fetch(`${GRAPH_BASE}/${cfg.version}/${cfg.phoneId}/messages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    const data = await res.json() as { messages?: { id: string }[]; error?: { message: string } }
    if (!res.ok) return { success: false, error: data.error?.message ?? `HTTP ${res.status}` }
    return { success: true, wamId: data.messages?.[0]?.id }
  } catch (e: unknown) {
    return { success: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ---------------------------------------------------------------------------
// Low-level senders
// ---------------------------------------------------------------------------

export async function sendText(to: string, text: string): Promise<SendResult> {
  return callGraph({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text, preview_url: false } })
}

export async function sendTemplate(
  to: string,
  templateName: string,
  languageCode: string,
  components?: unknown[],
): Promise<SendResult> {
  return callGraph({
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: { name: templateName, language: { code: languageCode }, components: components ?? [] },
  })
}

export async function sendDocument(
  to: string,
  documentUrl: string,
  filename: string,
  caption?: string,
): Promise<SendResult> {
  return callGraph({
    messaging_product: 'whatsapp',
    to,
    type: 'document',
    document: { link: documentUrl, filename, caption },
  })
}

// ---------------------------------------------------------------------------
// Business helpers — these are what routes call
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// PRA-4 (readiness audit): scope helpers — WhatsApp sends must reference
// records inside the caller's project scope. Bypassed only for admins
// (projectIds === null).
// ---------------------------------------------------------------------------

export function assertProjectScope(projectId: number, projectIds?: number[] | null): void {
  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
}

export async function assertLetterScope(letterId: number, projectIds?: number[] | null): Promise<{ projectId: number; unitId: number; pdfStorageUrl: string | null } | null> {
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: letterId }, select: { projectId: true, unitId: true, pdfStorageUrl: true } })
  if (letter && projectIds && !projectIds.includes(letter.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return letter
}

export async function assertPaymentScopeForUser(paymentId: number, projectIds?: number[] | null): Promise<{ projectId: number } | null> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, select: { projectId: true } })
  if (payment && projectIds && !projectIds.includes(payment.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return payment
}

export async function sendMaintenanceLetter(params: {
  projectId: number
  unitId: number
  letterId: number
  recipientPhone: string
  pdfUrl: string
  userId?: string
}): Promise<{ logId: string; success: boolean; wamId?: string; error?: string }> {
  const normalizedPhone = normalizePhone(params.recipientPhone)
  const templateName = process.env.WHATSAPP_TEMPLATE_MAINTENANCE_LETTER ?? 'maintenance_letter'

  // Try template first; fallback to document
  let result: SendResult
  if (templateName && process.env.WHATSAPP_ACCESS_TOKEN) {
    // Template with document header — Meta requires pre-approved template
    // For now, send as document with caption (works without template approval)
    result = await sendDocument(normalizedPhone, params.pdfUrl, `Maintenance_Letter_${params.letterId}.pdf`, `Your maintenance letter is ready. Amount payable as per letter.`)
  } else {
    result = { success: false, error: 'WhatsApp not configured — message logged only' }
  }

  const log = await prisma.whatsAppLog.create({
    data: {
      projectId: params.projectId,
      unitId: params.unitId,
      letterId: params.letterId,
      recipientPhone: normalizedPhone,
      templateName,
      messageType: 'maintenance_letter',
      wamId: result.wamId ?? null,
      status: result.success ? 'sent' : 'failed',
      failureReason: result.error ?? null,
      storageKey: params.pdfUrl,
      userId: params.userId ?? null,
      messageParams: { pdfUrl: params.pdfUrl, filename: `Maintenance_Letter_${params.letterId}.pdf` },
      attemptCount: 1,
      lastAttemptAt: new Date(),
      nextRetryAt: result.success ? null : new Date(Date.now() + RETRY_BASE_SECONDS * 1000),
      providerResponse: result as never,
    },
  })

  return { logId: log.id, ...result }
}

export async function sendPaymentLink(params: {
  projectId: number
  unitId: number
  letterId: number
  recipientPhone: string
  paymentUrl: string
  amount: number
  dueDate?: string
  userId?: string
}): Promise<{ logId: string; success: boolean; wamId?: string; error?: string }> {
  const normalizedPhone = normalizePhone(params.recipientPhone)
  const text = `Your maintenance payment link:\n${params.paymentUrl}\n\nAmount: Rs. ${params.amount.toLocaleString('en-IN')}${params.dueDate ? `\nDue: ${params.dueDate}` : ''}\n\nPlease pay before the due date to avoid late fees.`

  let result: SendResult
  if (isWhatsappConfigured()) {
    result = await sendText(normalizedPhone, text)
  } else {
    result = { success: false, error: 'WhatsApp not configured — message logged only' }
  }

  const log = await prisma.whatsAppLog.create({
    data: {
      projectId: params.projectId,
      unitId: params.unitId,
      recipientPhone: normalizedPhone,
      templateName: process.env.WHATSAPP_TEMPLATE_PAYMENT_LINK ?? 'payment_link',
      messageType: 'payment_link',
      wamId: result.wamId ?? null,
      status: result.success ? 'sent' : 'failed',
      failureReason: result.error ?? null,
      userId: params.userId ?? null,
      messageParams: { paymentUrl: params.paymentUrl, amount: params.amount, dueDate: params.dueDate },
      attemptCount: 1,
      lastAttemptAt: new Date(),
      nextRetryAt: result.success ? null : new Date(Date.now() + RETRY_BASE_SECONDS * 1000),
      providerResponse: result as never,
    },
  })

  return { logId: log.id, ...result }
}

export async function sendReceipt(params: {
  projectId: number
  unitId: number
  paymentId: number
  recipientPhone: string
  pdfUrl: string
  receiptNumber: string
  userId?: string
}): Promise<{ logId: string; success: boolean; wamId?: string; error?: string }> {
  const normalizedPhone = normalizePhone(params.recipientPhone)

  let result: SendResult
  if (isWhatsappConfigured()) {
    result = await sendDocument(normalizedPhone, params.pdfUrl, `Receipt_${params.receiptNumber}.pdf`, `Your payment receipt ${params.receiptNumber} is attached. Thank you!`)
  } else {
    result = { success: false, error: 'WhatsApp not configured — message logged only' }
  }

  const log = await prisma.whatsAppLog.create({
    data: {
      projectId: params.projectId,
      unitId: params.unitId,
      paymentId: params.paymentId,
      recipientPhone: normalizedPhone,
      templateName: process.env.WHATSAPP_TEMPLATE_RECEIPT ?? 'payment_receipt',
      messageType: 'receipt',
      wamId: result.wamId ?? null,
      status: result.success ? 'sent' : 'failed',
      failureReason: result.error ?? null,
      storageKey: params.pdfUrl,
      userId: params.userId ?? null,
      messageParams: { pdfUrl: params.pdfUrl, filename: `Receipt_${params.receiptNumber}.pdf` },
      attemptCount: 1,
      lastAttemptAt: new Date(),
      nextRetryAt: result.success ? null : new Date(Date.now() + RETRY_BASE_SECONDS * 1000),
      providerResponse: result as never,
    },
  })

  return { logId: log.id, ...result }
}

export function normalizePhone(phone: string): string {
  let p = phone.replace(/[^0-9+]/g, '')
  if (p.startsWith('+')) return p.slice(1)
  if (p.startsWith('0')) p = p.slice(1)
  if (!p.startsWith('91') && p.length === 10) p = '91' + p
  return p
}

function isRetryable(log: { status: string; attemptCount: number; nextRetryAt: Date | null }): boolean {
  return log.status === 'failed' && log.attemptCount < MAX_ATTEMPTS && (!log.nextRetryAt || log.nextRetryAt <= new Date())
}

export async function retryMessage(id: string, projectIds?: number[] | null, userId?: string) {
  const log = await prisma.whatsAppLog.findUnique({ where: { id } })
  if (!log) throw new AppError(404, 'WhatsApp message not found', 'NOT_FOUND')
  assertProjectScope(Number(log.projectId), projectIds)
  if (!isRetryable(log)) throw new AppError(409, 'Message is not eligible for retry', 'RETRY_NOT_ELIGIBLE')
  const claimed = await prisma.whatsAppLog.updateMany({
    where: { id, status: 'failed', attemptCount: log.attemptCount },
    data: { status: 'pending', attemptCount: { increment: 1 }, lastAttemptAt: new Date(), nextRetryAt: null, userId: userId ?? log.userId },
  })
  if (claimed.count !== 1) throw new AppError(409, 'Message is already being retried', 'RETRY_CONFLICT')
  const params = (log.messageParams ?? {}) as Record<string, unknown>
  const phone = validateRecipientPhone(log.recipientPhone)
  const result = log.messageType === 'receipt'
    ? await sendDocument(phone, String(params.pdfUrl ?? ''), String(params.filename ?? 'receipt.pdf'))
    : log.messageType === 'maintenance_letter'
      ? await sendDocument(phone, String(params.pdfUrl ?? ''), String(params.filename ?? 'letter.pdf'))
      : await sendText(phone, `Your maintenance payment link: ${String(params.paymentUrl ?? '')}`)
  const attemptCount = log.attemptCount + 1
  await prisma.whatsAppLog.update({ where: { id }, data: { status: result.success ? 'sent' : 'failed', wamId: result.wamId ?? null, failureReason: result.error ?? null, providerResponse: result as never, nextRetryAt: result.success || attemptCount >= MAX_ATTEMPTS ? null : new Date(Date.now() + RETRY_BASE_SECONDS * 2 ** (attemptCount - 1) * 1000) } })
  return { id, ...result, attemptCount }
}

export async function processDueRetries(limit = 20): Promise<number> {
  const due = await prisma.whatsAppLog.findMany({
    where: { status: 'failed', nextRetryAt: { lte: new Date() }, attemptCount: { lt: MAX_ATTEMPTS } },
    orderBy: { nextRetryAt: 'asc' }, take: limit, select: { id: true },
  })
  let processed = 0
  for (const item of due) {
    try { await retryMessage(item.id, null, 'system:whatsapp-retry'); processed += 1 } catch { /* another worker may have claimed it */ }
  }
  return processed
}

export function verifyMetaWebhookSignature(rawBody: string, signature: string): boolean {
  const appSecret = process.env.WHATSAPP_APP_SECRET
  if (!appSecret || !signature.startsWith('sha256=')) return false
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`
  if (expected.length !== signature.length) return false
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
}

export function validateRecipientPhone(phone: string): string {
  const normalized = normalizePhone(phone)
  if (!/^\d{10,15}$/.test(normalized)) throw new AppError(400, 'A valid recipient phone number is required', 'VALIDATION_ERROR')
  return normalized
}

export async function handleStatusWebhook(body: Record<string, unknown>): Promise<void> {
  // Meta status webhook: { entry: [{ changes: [{ value: { statuses: [{ id, status }] } }] }] }
  try {
    const entries = (body.entry as Record<string, unknown>[]) ?? []
    for (const entry of entries) {
      const changes = (entry.changes as Record<string, unknown>[]) ?? []
      for (const change of changes) {
        const value = change.value as Record<string, unknown> | undefined
        const statuses = (value?.statuses as { id: string; status: string; errors?: { title: string }[] }[]) ?? []
        for (const s of statuses) {
          const rank: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3, failed: 3 }
          const current = await prisma.whatsAppLog.findFirst({ where: { wamId: s.id }, select: { id: true, status: true } })
          if (!current || (rank[s.status] ?? 0) < (rank[current.status] ?? 0)) continue
          await prisma.whatsAppLog.update({ where: { id: current.id }, data: { status: s.status, failureReason: s.errors?.[0]?.title ?? undefined, nextRetryAt: s.status === 'failed' ? new Date(Date.now() + RETRY_BASE_SECONDS * 1000) : null, providerResponse: s as never } })
        }
      }
    }
  } catch { /* ignore malformed webhook */ }
}
