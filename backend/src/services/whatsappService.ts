/**
 * WhatsApp Cloud API — Meta Business.
 * Sends only: maintenance letter PDF, payment link, receipt PDF.
 * Never exposes access token to frontend.
 */

const GRAPH_BASE = 'https://graph.facebook.com'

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

import { prisma } from '../db/prisma'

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
      recipientPhone: normalizedPhone,
      templateName,
      messageType: 'maintenance_letter',
      wamId: result.wamId ?? null,
      status: result.success ? 'sent' : 'failed',
      failureReason: result.error ?? null,
      storageKey: params.pdfUrl,
      userId: params.userId ?? null,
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
          await prisma.whatsAppLog.updateMany({
            where: { wamId: s.id },
            data: { status: s.status, failureReason: s.errors?.[0]?.title ?? undefined },
          })
        }
      }
    }
  } catch { /* ignore malformed webhook */ }
}
