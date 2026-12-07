/**
 * Payment Link Service — secure token-based links with server-side amount validation.
 *
 * Critical rule: amount is recalculated on every open, never trusted from client.
 */
import crypto from 'crypto'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'
import { getPublicUpiPaymentDetails } from './paymentConfigService'

function generateToken(): string {
  return crypto.randomBytes(24).toString('hex') // 48 chars
}

/**
 * Recalculate current payable amount for a letter based on today's date.
 * Mirrors the billing logic: discount valid only before due date, penalty after.
 */
export async function calculatePayableAmount(letterId: number): Promise<number> {
  const letter = await prisma.maintenanceLetter.findUnique({
    where: { id: letterId },
    include: { addOns: true },
  })
  if (!letter) throw new AppError(404, 'Letter not found', 'NOT_FOUND')

  // Check if discount still valid (today <= dueDate)
  let discountValid = false
  if (letter.dueDate) {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const due = new Date(letter.dueDate); due.setHours(0, 0, 0, 0)
    discountValid = today <= due
  }

  // Base payable: finalAmount already = base + GST + arrears + addOns - discount
  // If discount expired, add it back; if penalty applies, it is already in arrears via letterService
  // Simplest: recalculate from stored snapshot + current discount validity
  let payable = Number(letter.finalAmount)

  if (!discountValid && Number(letter.discountAmount) > 0) {
    // Discount expired — add back the discount that was subtracted
    payable = normalizeMoney(payable + Number(letter.discountAmount))
  }

  // Check if already paid
  const paid = await prisma.payment.aggregate({
    where: { letterId, paymentStatus: 'Received' },
    _sum: { paymentAmount: true },
  })
  const totalPaid = Number(paid._sum.paymentAmount ?? 0)
  const remaining = normalizeMoney(Math.max(0, payable - totalPaid))
  return remaining
}

export async function createPaymentLink(params: {
  projectId: number
  unitId: number
  letterId: number
  expiresInDays?: number
  createdById?: string
}, actorProjectIds?: number[] | null) {
  if (actorProjectIds && !actorProjectIds.includes(params.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')

  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: params.letterId } })
  if (!letter) throw new AppError(404, 'Letter not found', 'NOT_FOUND')
  if (letter.projectId !== params.projectId) throw new AppError(400, 'Letter does not belong to project', 'VALIDATION_ERROR')
  if (letter.unitId !== params.unitId) throw new AppError(400, 'Letter does not belong to unit', 'VALIDATION_ERROR')
  if (letter.isPaid) throw new AppError(400, 'Letter is already paid', 'VALIDATION_ERROR')

  const payable = await calculatePayableAmount(params.letterId)
  if (payable <= 0) throw new AppError(400, 'No payable amount', 'VALIDATION_ERROR')

  const token = generateToken()
  const expiresAt = params.expiresInDays
    ? new Date(Date.now() + params.expiresInDays * 24 * 60 * 60 * 1000)
    : null

  const link = await prisma.paymentLink.create({
    data: {
      projectId: params.projectId,
      unitId: params.unitId,
      letterId: params.letterId,
      token,
      amount: payable as never,
      status: 'active',
      expiresAt,
      createdById: params.createdById ?? null,
    } as never,
  })

  await prisma.auditLog.create({
    data: { userId: params.createdById ?? null, action: 'create', entity: 'payment_link', entityId: link.id, projectId: params.projectId },
  })

  return link
}

export async function getPaymentLinkByToken(token: string) {
  const link = await prisma.paymentLink.findUnique({ where: { token } })
  if (!link) throw new AppError(404, 'Payment link not found or expired', 'NOT_FOUND')
  // pending_verification must stay readable so the resident can see their UTR is
  // awaiting accountant approval; paid links remain readable for confirmation.
  if (!['active', 'pending_verification', 'paid'].includes(link.status)) {
    throw new AppError(400, `Payment link is ${link.status}`, 'LINK_INACTIVE')
  }
  if (link.status === 'active' && link.expiresAt && link.expiresAt < new Date()) {
    await prisma.paymentLink.update({ where: { id: link.id }, data: { status: 'expired' } })
    throw new AppError(410, 'Payment link has expired', 'LINK_EXPIRED')
  }

  // Recalculate current payable server-side — this is authoritative for display
  // and for validating any owner-declared UTR submission.
  const currentPayable = await calculatePayableAmount(link.letterId)

  // Fetch letter + unit for display
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: link.letterId }, include: { unit: true, project: true } })

  // Direct-UPI instructions are public-safe and generated from the live config.
  const upi = link.status === 'active' && currentPayable > 0
    ? await getPublicUpiPaymentDetails(link.projectId, currentPayable, `LINK-${link.id}`)
    : { enabled: false as const }

  return { link, currentPayable, letter, upi }
}

export async function listPaymentLinks(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = {}
  // D19: same explicit-projectId scope guard as unitService.
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied', 'FORBIDDEN')
  }
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }
  return prisma.paymentLink.findMany({ where: where as never, orderBy: { createdAt: 'desc' } })
}

export async function cancelPaymentLink(id: string, projectIds?: number[] | null) {
  const link = await prisma.paymentLink.findUnique({ where: { id } })
  if (!link) throw new AppError(404, 'Payment link not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(link.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return prisma.paymentLink.update({ where: { id }, data: { status: 'cancelled' } })
}

/**
 * CHG3-016 — public direct-UPI submission.
 *
 * The resident scans the society UPI QR, pays from their own UPI app, then
 * declares the UTR here. This ALWAYS creates a Pending payment: a submitted UTR
 * is a declaration, never proof of settlement. Only an authorised accountant
 * (verifyPayment) can turn it into a received payment + receipt.
 */
const UTR_RE = /^[A-Za-z0-9]{6,30}$/

export async function recordUpiSubmission(token: string, body: Record<string, unknown>) {
  const { link, currentPayable, letter } = await getPaymentLinkByToken(token)
  if (link.status === 'paid') throw new AppError(400, 'This bill is already paid', 'ALREADY_PAID')
  if (!letter) throw new AppError(404, 'Maintenance letter not found', 'NOT_FOUND')
  if (currentPayable <= 0) throw new AppError(400, 'No payable amount', 'NO_PAYABLE')

  const utr = String(body.utr ?? body.reference ?? '').replace(/[\s-]/g, '').toUpperCase()
  if (!UTR_RE.test(utr)) {
    throw new AppError(400, 'Enter the 6-30 character UPI transaction reference (UTR)', 'VALIDATION_ERROR')
  }

  // Idempotency is resolved BEFORE the pending-state guard: a resident
  // double-tapping Submit (or a transient network retry) must receive the
  // already-created payment back, not a misleading ALREADY_SUBMITTED 409.
  // A rejected submission may be retried with the same UTR.
  const idempotencyKey = `upi:${link.id}:${utr}`
  const already = await prisma.payment.findUnique({ where: { idempotencyKey }, select: { id: true, paymentStatus: true } })
  if (already && already.paymentStatus !== 'Rejected') {
    return { status: 'pending_verification', paymentId: already.id, utr, repeated: true }
  }

  // A *different* UTR while this bill already has one awaiting verification is
  // not a retry — reject it so the queue stays unambiguous.
  if (link.status === 'pending_verification') {
    throw new AppError(409, 'A UPI reference is already awaiting verification for this bill', 'ALREADY_SUBMITTED')
  }

  const requested = body.amount == null ? currentPayable : Number(body.amount)
  if (!Number.isFinite(requested) || requested <= 0) {
    throw new AppError(400, 'A valid payment amount is required', 'VALIDATION_ERROR')
  }
  // Tolerance of one paisa absorbs display rounding; overpayment cannot be
  // self-declared through a public link.
  if (requested > currentPayable + 0.01) {
    throw new AppError(400, `Declared amount exceeds the current payable of ${currentPayable.toFixed(2)}`, 'AMOUNT_EXCEEDS_PAYABLE')
  }
  const amount = normalizeMoney(requested)

  const payerName = String(body.payer_name ?? body.payerName ?? '').trim().slice(0, 120) || null
  const payerPhone = String(body.payer_phone ?? body.payerPhone ?? '').trim().slice(0, 20) || null

  // Duplicate UTR within the society (same reference reused across bills is
  // fraud/typo evidence, not a second payment).
  const duplicate = await prisma.payment.findFirst({
    where: { projectId: link.projectId, referenceNumber: utr, paymentMode: 'UPI', paymentStatus: { not: 'Rejected' } },
    select: { id: true },
  })
  if (duplicate) {
    throw new AppError(409, 'This UPI reference has already been recorded for this society', 'DUPLICATE_UTR')
  }

  const remarks = [payerName ? `Declared by: ${payerName}` : null, payerPhone ? `Phone: ${payerPhone}` : null]
    .filter(Boolean).join(' | ') || null

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.payment.create({
      data: {
        projectId: link.projectId,
        unitId: link.unitId,
        letterId: link.letterId,
        paymentDate: new Date(),
        paymentAmount: amount as never,
        financialYear: letter.financialYear,
        paymentMode: 'UPI',
        referenceNumber: utr,
        remarks,
        paymentStatus: 'Pending',
        gateway: 'upi',
        idempotencyKey,
      },
    })
    await tx.paymentLink.update({
      where: { id: link.id },
      data: { status: 'pending_verification', utr, utrSubmittedAt: new Date() },
    })
    return created
  })

  await prisma.auditLog.create({
    data: {
      action: 'submit_utr',
      entity: 'payment',
      entityId: String(payment.id),
      projectId: link.projectId,
      details: { utr, amount, paymentLinkId: link.id, payerName } as never,
    },
  })

  return { status: 'pending_verification', paymentId: payment.id, utr, amount }
}
