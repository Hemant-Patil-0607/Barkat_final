/**
 * Payment Link Service — secure token-based links with server-side amount validation.
 *
 * Critical rule: amount is recalculated on every open, never trusted from client.
 */
import crypto from 'crypto'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'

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
    },
  })

  await prisma.auditLog.create({
    data: { userId: params.createdById ?? null, action: 'create', entity: 'payment_link', entityId: link.id, projectId: params.projectId },
  })

  return link
}

export async function getPaymentLinkByToken(token: string) {
  const link = await prisma.paymentLink.findUnique({
    where: { token },
    include: { },
  })
  if (!link) throw new AppError(404, 'Payment link not found or expired', 'NOT_FOUND')
  if (link.status !== 'active') throw new AppError(400, `Payment link is ${link.status}`, 'LINK_INACTIVE')
  if (link.expiresAt && link.expiresAt < new Date()) {
    await prisma.paymentLink.update({ where: { id: link.id }, data: { status: 'expired' } })
    throw new AppError(410, 'Payment link has expired', 'LINK_EXPIRED')
  }

  // Recalculate current payable — this is the amount the checkout must use
  const currentPayable = await calculatePayableAmount(link.letterId)

  // Fetch letter + unit for display
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: link.letterId }, include: { unit: true, project: true } })

  return { link, currentPayable, letter }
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
