/**
 * Payment webhook processing — Razorpay (and future gateways).
 *
 * Steps (per spec):
 *  1. Verify signature
 *  2. Identify payment / payment link
 *  3. Idempotency check
 *  4. Validate amount / project / unit / letter
 *  5. Update payment, letter, receipt
 *  6. Log event
 */
import { prisma } from '../db/prisma'
import { normalizeMoney } from '../utils/money'
import { razorpayGateway } from './paymentGateway'
import { calculatePayableAmount } from './paymentLinkService'

interface RazorpayWebhookPayload {
  event: string
  payload: {
    payment: { entity: { id: string; order_id: string; amount: number; currency: string; status: string } }
    order: { entity: { id: string; receipt: string } }
  }
  // Raw Razorpay payload varies; we handle generically
}

export async function handleRazorpayWebhook(rawBody: string, signature: string): Promise<{ processed: boolean; message: string }> {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET ?? ''
  if (!secret) return { processed: false, message: 'RAZORPAY_WEBHOOK_SECRET not configured — rejecting webhook' }
  const valid = razorpayGateway.verifyWebhookSignature(rawBody, signature, secret)
  if (!valid) return { processed: false, message: 'Invalid webhook signature' }

  const body = JSON.parse(rawBody) as RazorpayWebhookPayload & Record<string, unknown>
  const event = body.event as string ?? 'unknown'

  // Only process successful payment events
  if (!event.includes('payment') || event.includes('failed')) {
    // Log but don't treat as error — acknowledge
    await prisma.auditLog.create({ data: { action: 'webhook', entity: 'payment', details: { event, ignored: true } as never } })
    return { processed: true, message: `Ignored event: ${event}` }
  }

  // Extract order/payment IDs
  const payload = body.payload as Record<string, { entity: Record<string, string | number> }> | undefined
  const paymentEntity = payload?.payment?.entity
  const orderEntity = payload?.order?.entity
  const gatewayPaymentId = (paymentEntity?.id as string) ?? (body as unknown as { payload: { payment: { entity: { id: string } } } }).payload?.payment?.entity?.id
  const gatewayOrderId = (paymentEntity?.order_id as string) ?? orderEntity?.id as string ?? ''

  if (!gatewayOrderId) return { processed: false, message: 'Missing gateway order ID' }

  // Idempotency: check if already processed
  const existing = await prisma.payment.findFirst({ where: { gatewayOrderId } })
  if (existing && existing.gatewayStatus === 'captured' && existing.gatewayPaymentId === gatewayPaymentId) {
    return { processed: true, message: 'Already processed (idempotent)' }
  }

  // Try to find payment link by gatewayOrderId
  const link = gatewayOrderId ? await prisma.paymentLink.findFirst({ where: { gatewayOrderId } }) : null

  // Fallback: try to find by receipt (which encodes paymentLink id or letter id)
  // If no link, try to handle as direct payment verification (future)
  if (!link) {
    await prisma.auditLog.create({
      data: { action: 'webhook', entity: 'payment', details: { event, gatewayOrderId, gatewayPaymentId, note: 'No matching payment link found' } as never },
    })
    return { processed: false, message: 'No matching payment link' }
  }

  // Validate amount matches current payable (recalculate, don't trust webhook amount blindly)
  // Webhook amount is in paise
  const currentPayable = await calculatePayableAmount(link.letterId)
  const expectedPaise = normalizeMoney(currentPayable * 100)
  const webhookPaise = paymentEntity ? Number(paymentEntity.amount) : 0

  if (webhookPaise && webhookPaise < expectedPaise - 100) {
    await prisma.auditLog.create({
      data: {
        action: 'webhook',
        entity: 'payment',
        entityId: link.id,
        projectId: link.projectId,
        details: { event, gatewayOrderId, expectedPaise, webhookPaise, error: 'Underpayment rejected' } as never,
      },
    })
    return { processed: false, message: `Underpayment: expected ${expectedPaise} paise, got ${webhookPaise}` }
  }
  if (webhookPaise && Math.abs(webhookPaise - expectedPaise) > 100) {
    await prisma.auditLog.create({
      data: {
        action: 'webhook',
        entity: 'payment',
        entityId: link.id,
        projectId: link.projectId,
        details: { event, gatewayOrderId, expectedPaise, webhookPaise, warning: 'Amount mismatch (overpayment tolerated)' } as never,
      },
    })
  }

  // Idempotency: check if link already paid
  if (link.status === 'paid') return { processed: true, message: 'Link already paid (idempotent)' }

  // Check existing payment for this link (prevent duplicate payment record)
  const existingForLink = await prisma.payment.findFirst({ where: { gatewayOrderId, gateway: 'razorpay' } })
  if (existingForLink?.gatewayStatus === 'captured') {
    return { processed: true, message: 'Payment already captured (idempotent)' }
  }

  // Create/update payment record
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: link.letterId } })
  if (!letter) return { processed: false, message: 'Letter not found' }

  const paymentAmount = webhookPaise ? webhookPaise / 100 : currentPayable

  if (existingForLink) {
    await prisma.payment.update({
      where: { id: existingForLink.id },
      data: {
        gatewayPaymentId,
        gatewayStatus: 'captured',
        gatewaySignature: signature,
        paymentStatus: 'Received',
        paidAt: new Date(),
        webhookReceivedAt: new Date(),
        webhookPayload: body as never,
      },
    })
  } else {
    const payment = await prisma.payment.create({
      data: {
        projectId: link.projectId,
        unitId: link.unitId,
        letterId: link.letterId,
        paymentDate: new Date(),
        paymentAmount: paymentAmount as never,
        financialYear: letter.financialYear,
        paymentMode: 'UPI',
        paymentStatus: 'Received',
        gateway: 'razorpay',
        gatewayOrderId,
        gatewayPaymentId,
        gatewaySignature: signature,
        gatewayStatus: 'captured',
        currency: 'INR',
        paidAt: new Date(),
        webhookReceivedAt: new Date(),
        webhookPayload: body as never,
      },
    })

    // Generate receipt
    await ensureReceipt(payment.id)

    // Update link
    await prisma.paymentLink.update({ where: { id: link.id }, data: { status: 'paid', paidAt: new Date() } })

    // Recalculate letter state
    await recalcLetterState(link.letterId)

    await prisma.auditLog.create({
      data: { action: 'webhook', entity: 'payment', entityId: String(payment.id), projectId: link.projectId, details: { event, gatewayOrderId, gatewayPaymentId, amount: paymentAmount } as never },
    })
  }

  // Also update existingForLink case receipt if needed
  if (existingForLink) {
    const hasReceipt = await prisma.receipt.findUnique({ where: { paymentId: existingForLink.id } })
    if (!hasReceipt) await ensureReceipt(existingForLink.id)
    await prisma.paymentLink.update({ where: { id: link.id }, data: { status: 'paid', paidAt: new Date() } })
    await recalcLetterState(link.letterId)
  }

  return { processed: true, message: 'Payment processed successfully' }
}

async function ensureReceipt(paymentId: number): Promise<void> {
  const existing = await prisma.receipt.findUnique({ where: { paymentId } })
  if (existing) return
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } })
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
  const last = await prisma.receipt.findFirst({ orderBy: { id: 'desc' }, select: { receiptNumber: true } })
  let seq = 1
  if (last?.receiptNumber) { const m = last.receiptNumber.match(/^REC-(\d+)$/); if (m) seq = parseInt(m[1], 10) + 1 }
  await prisma.receipt.create({
    data: {
      paymentId,
      receiptNumber: `REC-${String(seq).padStart(4, '0')}`,
      receiptDate: payment.paymentDate,
      snapshotLetterId: letterSnapshot?.id ?? null,
      snapshotFinancialYear: payment.financialYear,
      snapshotBaseAmount: (letterSnapshot ? Number(letterSnapshot.baseAmount) : 0) as never,
      snapshotArrears: (letterSnapshot ? Number(letterSnapshot.arrears) : 0) as never,
      snapshotDiscountAmount: (letterSnapshot ? Number(letterSnapshot.discountAmount) : 0) as never,
      snapshotLetterTotal: (letterSnapshot ? Number(letterSnapshot.finalAmount) : Number(payment.paymentAmount)) as never,
      snapshotAddonsJson: addonsJson,
    },
  })
}

async function recalcLetterState(letterId: number): Promise<void> {
  const letter = await prisma.maintenanceLetter.findUnique({ where: { id: letterId } })
  if (!letter) return
  const agg = await prisma.payment.aggregate({ where: { letterId, paymentStatus: 'Received' }, _sum: { paymentAmount: true } })
  const totalPaid = Number(agg._sum.paymentAmount ?? 0)
  const isPaid = totalPaid + 0.01 >= Number(letter.finalAmount)
  await prisma.maintenanceLetter.update({
    where: { id: letterId },
    data: { isPaid, status: isPaid ? 'Paid' : (letter.generatedDate ? 'Generated' : 'Pending') as never },
  })
}
