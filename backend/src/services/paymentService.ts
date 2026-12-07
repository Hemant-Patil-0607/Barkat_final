import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'

/** Active payment modes. Online gateways are not supported by design. */
export const PAYMENT_MODES = ['Cash', 'Cheque', 'UPI', 'Transfer', 'Other'] as const
export type PaymentMode = (typeof PAYMENT_MODES)[number]

export function normalizePaymentMode(raw: unknown): PaymentMode {
  const value = String(raw ?? 'Cash').trim()
  const match = PAYMENT_MODES.find((m) => m.toLowerCase() === value.toLowerCase())
  if (!match) {
    throw new AppError(400, `Unsupported payment mode "${value}". Use Cash, Cheque, UPI, Transfer or Other.`, 'VALIDATION_ERROR')
  }
  return match
}

export async function recalcLetterState(letterId: number): Promise<void> {
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: letterId } })
  if (!letter) return
  const agg = await prisma.payment.aggregate({ where: { letterId, paymentStatus: 'Received' }, _sum: { paymentAmount: true } })
  const totalPaid = Number(agg._sum.paymentAmount ?? 0)
  const isPaid = totalPaid + 0.01 >= normalizeMoney(Number(letter.finalAmount))
  await prisma.maintenanceLetter.update({
    where: { id: letterId },
    data: { isPaid, status: isPaid ? 'Paid' : (letter.generatedDate ? 'Generated' : 'Pending') as never },
  })
}

export async function listPayments(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = {}
  // D19: same explicit-projectId scope guard as unitService.
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  }
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }
  return prisma.payment.findMany({
    where: where as never,
    include: { unit: { select: { unitNumber: true, ownerName: true, contactNumber: true } }, receipt: true },
    orderBy: { paymentDate: 'desc' },
  })
}

export async function createPayment(data: Record<string, unknown>, projectIds?: number[] | null) {
  const projectId = Number(data.project_id ?? data.projectId)
  const unitId = Number(data.unit_id ?? data.unitId)
  const amount = Number(data.payment_amount ?? data.paymentAmount)
  const fy = String(data.financial_year ?? data.financialYear ?? '').trim()

  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  if (!projectId || !unitId) throw new AppError(400, 'project_id and unit_id are required', 'VALIDATION_ERROR')
  if (!amount || amount <= 0) throw new AppError(400, 'Valid payment_amount is required', 'VALIDATION_ERROR')
  if (!fy) throw new AppError(400, 'financial_year is required', 'VALIDATION_ERROR')

  const paymentMode = normalizePaymentMode(data.payment_mode ?? data.paymentMode)
  const requestedStatus = String(data.payment_status ?? data.paymentStatus ?? 'Received').trim()
  const paymentStatus = requestedStatus.toLowerCase() === 'pending' ? 'Pending' : 'Received'
  const referenceNumber = String((data.reference_number ?? data.referenceNumber) ?? '').trim() || null
  const chequeNumber = String((data.cheque_number ?? data.chequeNumber) ?? '').trim() || null

  // A UPI entry without a UTR is unverifiable; a cheque entry without a cheque
  // number is unreconcilable. Reject both instead of storing a silent gap.
  if (paymentMode === 'UPI' && !referenceNumber) {
    throw new AppError(400, 'UPI payments require a transaction reference (UTR)', 'VALIDATION_ERROR')
  }
  if (paymentMode === 'Cheque' && !chequeNumber) {
    throw new AppError(400, 'Cheque payments require a cheque number', 'VALIDATION_ERROR')
  }
  if (referenceNumber) {
    const duplicate = await prisma.payment.findFirst({
      where: { projectId, referenceNumber, paymentMode, paymentStatus: { not: 'Rejected' } },
      select: { id: true },
    })
    if (duplicate) {
      throw new AppError(409, `Payment reference ${referenceNumber} is already recorded (payment #${duplicate.id})`, 'DUPLICATE_REFERENCE')
    }
  }

  // Verify unit belongs to project
  const unit = await prisma.unit.findUnique({ where: { id: unitId } })
  if (!unit || unit.projectId !== projectId) throw new AppError(400, 'Unit does not belong to project', 'VALIDATION_ERROR')

  // Resolve letter
  let letterId: number | null = data.letter_id != null ? Number(data.letter_id) : (data.letterId != null ? Number(data.letterId) : null)
  if (!letterId) {
    const letter = await prisma.maintenanceLetter.findUnique({ where: { unitId_financialYear: { unitId, financialYear: fy } } })
    letterId = letter?.id ?? null
  }

  const payment = await prisma.payment.create({
    data: {
      projectId,
      unitId,
      letterId,
      paymentDate: data.payment_date ? new Date(data.payment_date as string) : new Date(),
      paymentAmount: amount as never,
      financialYear: fy,
      // CHG3-013 note: pre-existing tsc sloppiness (`as` binds tighter than
      // `??`, so the left operand kept its `{}` type). Parentheses preserve
      // the exact runtime evaluation; proper cleanup belongs to CHG3-035.
      paymentMode,
      referenceNumber,
      chequeNumber,
      remarks: (data.remarks as string) || null,
      paymentStatus,
      gateway: 'manual',
      verifiedById: paymentStatus === 'Received' ? (data.created_by_id as string | undefined) ?? null : null,
      verifiedAt: paymentStatus === 'Received' ? new Date() : null,
    },
  })

  // Receipts are issued only for confirmed money; a Pending entry gets one once
  // an accountant verifies it (see verifyPayment).
  if (paymentStatus === 'Received') await ensureReceipt(payment.id)

  if (letterId) await recalcLetterState(letterId)

  return payment
}

/**
 * PRA-7 (readiness audit): the single receipt-number generator. Exported so the
 * webhook path uses the SAME MAX(SUBSTR)-over-all-receipts sequence as the
 * manual payment path (a last-row-id read can collide once receipt numbering
 * and row order diverge, e.g. after deletions).
 */
export async function ensureReceipt(paymentId: number): Promise<void> {
  const existing = await prisma.receipt.findUnique({ where: { paymentId } })
  if (existing) return

  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { unit: true } })
  if (!payment) return

  let letterSnapshot: { id: number; finalAmount: unknown; baseAmount: unknown; arrears: unknown; discountAmount: unknown } | null = null
  let addonsJson: string | null = null
  if (payment.letterId) {
    letterSnapshot = await prisma.maintenanceLetter.findUnique({ where: { id: payment.letterId } })
    if (letterSnapshot) {
      const addOns = await prisma.addOn.findMany({ where: { letterId: letterSnapshot.id } })
      addonsJson = JSON.stringify(addOns)
    }
  }

  // Generate receipt number (match Electron: MAX(CAST(SUBSTR(receipt_number, 5) AS INTEGER)) + 1)
  // D14: the Electron/SQLite GLOB predicate is invalid on PostgreSQL
  // (ERROR 42601 "syntax error at or near GLOB") — every payment creation
  // 500'd at receipt generation. Same sequence via POSIX regex.
  const result = await prisma.$queryRawUnsafe<{ max_seq: number | null }[]>(
    `SELECT MAX(CAST(SUBSTR(receipt_number, 5) AS INTEGER)) AS max_seq FROM receipts WHERE receipt_number ~ '^REC-[0-9]+$'`
  )
  const maxSeq = result[0]?.max_seq ?? 0
  const seq = Math.max(1, maxSeq + 1)
  const receiptNumber = `REC-${String(seq).padStart(4, '0')}`

  await prisma.receipt.create({
    data: {
      paymentId,
      receiptNumber,
      receiptDate: payment.paymentDate,
      snapshotLetterId: letterSnapshot?.id ?? null,
      snapshotFinancialYear: payment.financialYear,
      snapshotBaseAmount: normalizeMoney(letterSnapshot ? Number(letterSnapshot.baseAmount) : 0) as never,
      snapshotArrears: normalizeMoney(letterSnapshot ? Number(letterSnapshot.arrears) : 0) as never,
      snapshotDiscountAmount: normalizeMoney(letterSnapshot ? Number(letterSnapshot.discountAmount) : 0) as never,
      snapshotLetterTotal: normalizeMoney(letterSnapshot ? Number(letterSnapshot.finalAmount) : Number(payment.paymentAmount)) as never,
      snapshotAddonsJson: addonsJson,
    },
  })
}

export async function updatePayment(id: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  const existing = await prisma.payment.findUnique({ where: { id } })
  if (!existing) throw new AppError(404, 'Payment not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(existing.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')

  const update: Record<string, unknown> = {}
  if (data.payment_amount !== undefined || data.paymentAmount !== undefined) update.paymentAmount = Number(data.payment_amount ?? data.paymentAmount)
  if (data.payment_date !== undefined) update.paymentDate = new Date(data.payment_date as string)
  if (data.payment_mode !== undefined) update.paymentMode = data.payment_mode as string
  if (data.reference_number !== undefined) update.referenceNumber = data.reference_number as string || null
  if (data.remarks !== undefined) update.remarks = data.remarks as string || null
  if (data.payment_status !== undefined) update.paymentStatus = data.payment_status as string

  const updated = await prisma.payment.update({ where: { id }, data: update as never })

  // Keep the receipt row in sync with the payment (Electron parity: update
  // updates receipt snapshot fields when a receipt row exists; does not create
  // a receipt for previously-pending payments).
  const existingReceipt = await prisma.receipt.findUnique({ where: { paymentId: id } })
  if (existingReceipt) {
    const receiptUpdate: Record<string, unknown> = {}
    if (data.payment_date !== undefined) receiptUpdate.receiptDate = new Date(data.payment_date as string)
    if (data.payment_amount !== undefined || data.paymentAmount !== undefined) {
      // Only update snapshotLetterTotal if no letter snapshot exists
      if (!existingReceipt.snapshotLetterId) {
        receiptUpdate.snapshotLetterTotal = normalizeMoney(Number(data.payment_amount ?? data.paymentAmount)) as never
      }
    }
    if (Object.keys(receiptUpdate).length > 0) {
      await prisma.receipt.update({ where: { paymentId: id }, data: receiptUpdate as never })
    }
  }

  const affectedLetters = new Set<number>()
  if (existing.letterId) affectedLetters.add(existing.letterId)
  if (updated.letterId) affectedLetters.add(updated.letterId)
  for (const lid of affectedLetters) await recalcLetterState(lid)

  return updated
}

export async function deletePayment(id: number, projectIds?: number[] | null) {
  const existing = await prisma.payment.findUnique({ where: { id } })
  if (!existing) throw new AppError(404, 'Payment not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(existing.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  const letterId = existing.letterId
  await prisma.payment.delete({ where: { id } })
  if (letterId) await recalcLetterState(letterId)
}

export async function bulkDeletePayments(ids: number[], projectIds?: number[] | null) {
  const payments = await prisma.payment.findMany({ where: { id: { in: ids } }, select: { id: true, projectId: true, letterId: true } })
  if (projectIds) {
    for (const p of payments) if (!projectIds.includes(p.projectId)) throw new AppError(403, `Access denied to payment ${p.id}`, 'FORBIDDEN')
  }
  const foundIds = new Set(payments.map((p) => p.id))
  const letterIds = [...new Set(payments.map((p) => p.letterId).filter(Boolean) as number[])]
  await prisma.payment.deleteMany({ where: { id: { in: ids } } })
  for (const lid of letterIds) await recalcLetterState(lid)
  // Canonical contract mirrors the local BulkPaymentResult shape
  // ({ successful, failed, results }) consumed by the Payments UI.
  const results = ids.map((id, index) =>
    foundIds.has(id) ? { index, paymentId: id } : { index, error: 'Payment not found' }
  )
  return { successful: foundIds.size, failed: ids.length - foundIds.size, results }
}

// ── CHG3-016: manual + direct-UPI verification lifecycle ───────────────────

/**
 * Pending payments awaiting accountant approval (direct UPI submissions and
 * manually recorded entries). Scoped by project like every other payment read.
 */
export async function listPendingPayments(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = { paymentStatus: 'Pending' }
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  }
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }
  return prisma.payment.findMany({
    where: where as never,
    include: { unit: { select: { unitNumber: true, ownerName: true, contactNumber: true } }, letter: { select: { id: true, financialYear: true, finalAmount: true, isPaid: true } } },
    orderBy: { createdAt: 'asc' },
  })
}

async function loadPaymentInScope(id: number, projectIds?: number[] | null) {
  const payment = await prisma.payment.findUnique({ where: { id }, include: { receipt: true } })
  if (!payment) throw new AppError(404, 'Payment not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(payment.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return payment
}

/**
 * Accountant approval. This is the ONLY path that turns a Pending declaration
 * (or a manually recorded pending entry) into money recognised in balances,
 * receipts and reports. Amounts are never re-read from the client here.
 */
export async function verifyPayment(id: number, actorId: string, projectIds?: number[] | null) {
  const payment = await loadPaymentInScope(id, projectIds)
  if (payment.paymentStatus === 'Received') throw new AppError(400, 'Payment is already verified', 'ALREADY_VERIFIED')
  if (payment.paymentStatus === 'Reversed') throw new AppError(400, 'A reversed payment cannot be verified', 'INVALID_STATE')

  const updated = await prisma.payment.update({
    where: { id },
    data: { paymentStatus: 'Received', verifiedById: actorId, verifiedAt: new Date() },
  })

  await ensureReceipt(id)
  if (updated.letterId) await recalcLetterState(updated.letterId)

  await prisma.auditLog.create({
    data: {
      userId: actorId,
      action: 'verify',
      entity: 'payment',
      entityId: String(id),
      projectId: updated.projectId,
      details: { amount: Number(updated.paymentAmount), referenceNumber: updated.referenceNumber } as never,
    },
  })

  return prisma.payment.findUnique({ where: { id }, include: { receipt: true } })
}

/** Reject a pending declaration. The row is kept (marked Rejected) for audit. */
export async function rejectPayment(id: number, reason: string, actorId: string, projectIds?: number[] | null) {
  const payment = await loadPaymentInScope(id, projectIds)
  if (payment.paymentStatus !== 'Pending') {
    throw new AppError(400, 'Only pending payments can be rejected', 'INVALID_STATE')
  }
  if (!reason.trim()) throw new AppError(400, 'A rejection reason is required', 'VALIDATION_ERROR')

  const updated = await prisma.payment.update({
    where: { id },
    data: {
      paymentStatus: 'Rejected',
      verifiedById: actorId,
      verifiedAt: new Date(),
      failureReason: reason.trim().slice(0, 500),
    },
  })

  await prisma.auditLog.create({
    data: {
      userId: actorId,
      action: 'reject',
      entity: 'payment',
      entityId: String(id),
      projectId: updated.projectId,
      details: { reason: reason.trim().slice(0, 500) } as never,
    },
  })

  return updated
}

/**
 * Reverse a previously confirmed payment. Nothing is deleted: the payment row
 * stays with status Reversed, the receipt is voided rather than removed, and the
 * letter balance is recalculated so collection reports stay truthful.
 */
export async function reversePayment(id: number, reason: string, actorId: string, projectIds?: number[] | null) {
  const payment = await loadPaymentInScope(id, projectIds)
  if (payment.paymentStatus !== 'Received') {
    throw new AppError(400, 'Only received payments can be reversed', 'INVALID_STATE')
  }
  if (!reason.trim()) throw new AppError(400, 'A reversal reason is required', 'VALIDATION_ERROR')

  const updated = await prisma.payment.update({
    where: { id },
    data: {
      paymentStatus: 'Reversed',
      reversedById: actorId,
      reversedAt: new Date(),
      reversalReason: reason.trim().slice(0, 500),
    },
  })

  await prisma.receipt.updateMany({
    where: { paymentId: id, status: 'active' },
    data: { status: 'voided', voidedAt: new Date() },
  })
  if (updated.letterId) await recalcLetterState(updated.letterId)

  await prisma.auditLog.create({
    data: {
      userId: actorId,
      action: 'reverse',
      entity: 'payment',
      entityId: String(id),
      projectId: updated.projectId,
      details: { reason: reason.trim().slice(0, 500), amount: Number(updated.paymentAmount) } as never,
    },
  })

  return updated
}
