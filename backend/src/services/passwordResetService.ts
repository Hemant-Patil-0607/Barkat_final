import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { logger } from '../utils/logger'
import { buildResetUrl, sendPasswordResetEmail } from './emailService'

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export const PASSWORD_RESET_EXPIRY_MINUTES = 15

export async function requestPasswordReset(
  email: string
): Promise<{ token: string } | { message: string }> {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } })
  // Always return same message to avoid email enumeration
  const generic = { message: 'If the email exists, a reset link has been sent' }
  if (!user || !user.isActive) return generic

  const raw = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashToken(raw)
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_EXPIRY_MINUTES * 60 * 1000)

  await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } })

  // Local development convenience: return the token directly so the existing
  // Electron/Web forgot-password flows keep working without email delivery.
  // Fail-closed: only an explicit development NODE_ENV takes this path.
  // Production (and any unset/unknown environment) NEVER returns the token.
  if (process.env.NODE_ENV === 'development') {
    return { token: raw }
  }
  try {
    const resetUrl = buildResetUrl(raw)
    await sendPasswordResetEmail({ to: user.email, resetUrl, expiresMinutes: PASSWORD_RESET_EXPIRY_MINUTES })
  } catch {
    // Never leak the token or delivery internals; the generic response stands.
    logger.error({ email: user.email }, 'password reset delivery failed')
  }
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
