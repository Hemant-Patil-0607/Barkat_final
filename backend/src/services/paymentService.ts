import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'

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
    include: { unit: { select: { unitNumber: true, ownerName: true } }, receipt: true },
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
      paymentMode: (data.payment_mode ?? data.paymentMode) as string || 'Cash',
      referenceNumber: (data.reference_number ?? data.referenceNumber) as string || null,
      chequeNumber: (data.cheque_number ?? data.chequeNumber) as string || null,
      remarks: (data.remarks as string) || null,
      paymentStatus: (data.payment_status ?? data.paymentStatus) as string || 'Received',
      gateway: 'manual',
    },
  })

  // Create receipt snapshot
  await ensureReceipt(payment.id)

  if (letterId) await recalcLetterState(letterId)

  return payment
}

async function ensureReceipt(paymentId: number): Promise<void> {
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
