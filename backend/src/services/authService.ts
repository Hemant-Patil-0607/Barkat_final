import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { prisma } from '../db/prisma'
import { signAccessToken, signRefreshToken, verifyToken } from '../middleware/auth'
import { AppError } from '../middleware/error'

export async function login(email: string, password: string): Promise<{
  accessToken: string
  refreshToken: string
  user: { id: string; email: string; name: string; roles: string[] }
}> {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    include: { roles: { include: { role: true } } },
  })
  if (!user) throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS')
  if (!user.isActive) throw new AppError(403, 'Account is deactivated', 'ACCOUNT_INACTIVE')

  const valid = await bcrypt.compare(password, user.passwordHash)
  if (!valid) throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS')

  const accessToken = signAccessToken(user.id)

  // Create session for refresh token
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      token: crypto.randomBytes(32).toString('hex'), // placeholder, will be replaced by JWT
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  })
  const refreshToken = signRefreshToken(user.id, session.id)

  // Store hashed refresh token
  await prisma.session.update({
    where: { id: session.id },
    data: { token: await bcrypt.hash(refreshToken, 10) },
  })

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
  await prisma.auditLog.create({
    data: { userId: user.id, action: 'login', entity: 'user', entityId: user.id },
  })

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, email: user.email, name: user.name, roles: user.roles.map((r) => r.role.name) },
  }
}

export async function refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
  let payload: { sub: string; sid: string; type: string }
  try {
    payload = verifyToken(refreshToken) as typeof payload
  } catch {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_TOKEN')
  }
  if (payload.type !== 'refresh') throw new AppError(401, 'Invalid token type', 'INVALID_TOKEN')

  const session = await prisma.session.findUnique({ where: { id: payload.sid } })
  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    throw new AppError(401, 'Session expired or revoked', 'SESSION_EXPIRED')
  }
  // Verify token matches stored hash
  const valid = await bcrypt.compare(refreshToken, session.token)
  if (!valid) throw new AppError(401, 'Invalid refresh token', 'INVALID_TOKEN')

  const newAccessToken = signAccessToken(payload.sub)

  // Rotate refresh token
  const newSession = await prisma.session.create({
    data: {
      userId: payload.sub,
      token: 'placeholder',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  })
  const newRefreshToken = signRefreshToken(payload.sub, newSession.id)
  await prisma.session.update({
    where: { id: newSession.id },
    data: { token: await bcrypt.hash(newRefreshToken, 10) },
  })
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } })

  return { accessToken: newAccessToken, refreshToken: newRefreshToken }
}

export async function logout(userId: string, refreshToken?: string): Promise<void> {
  if (refreshToken) {
    try {
      const payload = verifyToken(refreshToken) as { sid: string }
      if (payload.sid) {
        await prisma.session.updateMany({ where: { id: payload.sid }, data: { revokedAt: new Date() } })
      }
    } catch { /* ignore invalid token on logout */ }
  } else {
    await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })
  }
  await prisma.auditLog.create({ data: { userId, action: 'logout', entity: 'user', entityId: userId } })
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')
  const valid = await bcrypt.compare(currentPassword, user.passwordHash)
  if (!valid) throw new AppError(401, 'Current password is incorrect', 'INVALID_PASSWORD')
  if (newPassword.length < 8) throw new AppError(400, 'Password must be at least 8 characters', 'WEAK_PASSWORD')
  const hash = await bcrypt.hash(newPassword, 10)
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: hash } })
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10)
}
