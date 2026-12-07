/**
 * CHG3-016 - Per-society direct-UPI payment configuration.
 *
 * Razorpay is not part of the active payment architecture. Each society configures
 * its own UPI ID / VPA + payee name; QR codes are generated from the ACTUAL
 * configured payment URI so a stored image can never drift from the VPA.
 *
 * Security rules:
 *  - The UPI URI is authoritative only when generated server-side.
 *  - The QR endpoint is public (a resident must scan it from a bill link) but the
 *    configuration write endpoints require payments:write and project scope.
 *  - A UPI URI or QR never proves money was received. Confirmation happens only
 *    through accountant verification or verified bank evidence.
 */
import QRCode from 'qrcode'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'

/** RBI-style VPA: handle@psp - 2..256 chars, at least 2-char PSP handle. */
const VPA_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9._-]{1,63}$/

export interface SocietyPaymentConfigInput {
  upiId?: string | null
  payeeName?: string | null
  bankDescription?: string | null
  instructions?: string | null
  isActive?: boolean
}

export interface UpiUriParams {
  upiId: string
  payeeName: string
  amount?: number | null
  note?: string | null
  reference?: string | null
}

/**
 * Build a standard UPI deep-link URI. All user-controlled values are component
 * encoded; `am` is always a fixed 2-decimal server-computed amount when present.
 */
export function buildUpiUri(params: UpiUriParams): string {
  if (!VPA_RE.test(params.upiId)) throw new AppError(400, 'Invalid UPI ID / VPA', 'VALIDATION_ERROR')
  const pairs: Array<[string, string]> = [
    ['pa', params.upiId],
    ['pn', params.payeeName.slice(0, 99)],
    ['cu', 'INR'],
  ]
  if (params.amount != null && Number.isFinite(params.amount) && params.amount > 0) {
    pairs.push(['am', normalizeMoney(params.amount).toFixed(2)])
  }
  if (params.note) pairs.push(['tn', params.note.slice(0, 80)])
  if (params.reference) pairs.push(['tr', params.reference.slice(0, 35)])
  return 'upi://pay?' + pairs.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&')
}

export async function renderUpiQrPng(uri: string): Promise<Buffer> {
  return QRCode.toBuffer(uri, { type: 'png', width: 512, margin: 1, errorCorrectionLevel: 'M' })
}

export async function renderUpiQrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, { width: 512, margin: 1, errorCorrectionLevel: 'M' })
}

export function validateSocietyPaymentConfig(input: SocietyPaymentConfigInput): {
  upiId: string | null
  payeeName: string | null
  bankDescription: string | null
  instructions: string | null
  isActive: boolean
} {
  const upiId = (input.upiId ?? '').trim() || null
  const payeeName = (input.payeeName ?? '').trim() || null
  const bankDescription = (input.bankDescription ?? '').trim().slice(0, 200) || null
  const instructions = (input.instructions ?? '').trim().slice(0, 2000) || null
  const isActive = Boolean(input.isActive)

  if (upiId && !VPA_RE.test(upiId)) {
    throw new AppError(400, 'UPI ID must look like name@bank (e.g. society@okhdfcbank)', 'VALIDATION_ERROR')
  }
  if (isActive && !upiId) throw new AppError(400, 'Cannot activate direct UPI without a UPI ID', 'VALIDATION_ERROR')
  if (isActive && !payeeName) throw new AppError(400, 'Payee name is required to activate direct UPI', 'VALIDATION_ERROR')

  return { upiId, payeeName, bankDescription, instructions, isActive }
}

export async function getSocietyPaymentConfig(projectId: number, projectIds?: number[] | null) {
  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true } })
  if (!project) throw new AppError(404, 'Project not found', 'NOT_FOUND')

  const config = await prisma.societyPaymentConfig.findUnique({ where: { projectId } })
  const active = Boolean(config?.isActive && config?.upiId)
  const upiUri = active && config?.upiId && config?.payeeName ? buildUpiUri({ upiId: config.upiId, payeeName: config.payeeName }) : null

  return {
    project,
    config,
    is_configured: active,
    upi_uri: upiUri,
    qr_data_url: upiUri ? await renderUpiQrDataUrl(upiUri) : null,
    instructions: config?.instructions ?? null,
    bank_description: config?.bankDescription ?? null,
  }
}

export async function upsertSocietyPaymentConfig(
  projectId: number,
  input: SocietyPaymentConfigInput,
  actor: { id: string; projectIds?: number[] | null },
) {
  if (actor.projectIds && !actor.projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
  if (!project) throw new AppError(404, 'Project not found', 'NOT_FOUND')

  const validated = validateSocietyPaymentConfig(input)
  const config = await prisma.societyPaymentConfig.upsert({
    where: { projectId },
    update: { ...validated, updatedById: actor.id },
    create: { projectId, ...validated, updatedById: actor.id },
  })

  await prisma.auditLog.create({
    data: {
      userId: actor.id,
      action: 'update',
      entity: 'society_payment_config',
      entityId: String(config.id),
      projectId,
      details: { isActive: validated.isActive, upiId: validated.upiId, payeeName: validated.payeeName } as never,
    },
  })

  return config
}

/**
 * Public-safe view for a payment-link page: never returns the raw config row,
 * only the fields a resident needs to pay by direct UPI.
 */
export async function getPublicUpiPaymentDetails(projectId: number, amount: number, reference: string) {
  const config = await prisma.societyPaymentConfig.findUnique({ where: { projectId } })
  if (!config || !config.isActive || !config.upiId || !config.payeeName) {
    return { enabled: false as const }
  }
  const upiUri = buildUpiUri({
    upiId: config.upiId,
    payeeName: config.payeeName,
    amount: amount > 0 ? amount : null,
    note: 'Maintenance payment',
    reference,
  })
  return {
    enabled: true as const,
    upiId: config.upiId,
    payeeName: config.payeeName,
    bankDescription: config.bankDescription,
    instructions: config.instructions,
    upiUri,
    qrDataUrl: await renderUpiQrDataUrl(upiUri),
  }
}
