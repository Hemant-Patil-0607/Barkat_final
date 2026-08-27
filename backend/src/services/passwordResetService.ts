import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export async function requestPasswordReset(
  email: string
): Promise<{ token: string } | { message: string }> {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } })
  // Always return same message to avoid email enumeration
  const generic = { message: 'If the email exists, a reset link has been sent' }
  if (!user || !user.isActive) return generic

  const raw = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashToken(raw)
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000) // 15m

  await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } })

  // In dev, return token directly; in prod, send via email (log for now)
  if (process.env.NODE_ENV !== 'production') {
    return { token: raw }
  }
  // TODO: send email via provider
  console.log(`[PASSWORD_RESET] token for ${email}: ${raw} (expires ${expiresAt.toISOString()})`)
  return generic
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  if (!newPassword || newPassword.length < 8)
    throw new AppError(400, 'Password must be at least 8 characters', 'WEAK_PASSWORD')
  const tokenHash = hashToken(token)
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } })
  if (!record || record.usedAt || record.expiresAt < new Date())
    throw new AppError(400, 'Invalid or expired reset token', 'INVALID_TOKEN')

  const hash = await bcrypt.hash(newPassword, 10)
  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash: hash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.session.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() }
    })
  ])
}
