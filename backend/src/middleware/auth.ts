import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../db/prisma'
import { AppError } from './error'

export interface AuthUser {
  id: string
  email: string
  name: string
  roles: string[]
  permissions: string[]
  projectIds: number[] | null // null = all projects (super_admin)
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

function getSecret(): string {
  const s = process.env.AUTH_SECRET
  if (!s) throw new Error('AUTH_SECRET not configured')
  return s
}

export function signAccessToken(userId: string): string {
  return jwt.sign({ sub: userId, type: 'access' }, getSecret(), {
    expiresIn: (process.env.JWT_EXPIRES_IN as string) ?? '15m',
  } as jwt.SignOptions)
}

export function signRefreshToken(userId: string, sessionId: string): string {
  return jwt.sign({ sub: userId, sid: sessionId, type: 'refresh' }, getSecret(), {
    expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN as string) ?? '7d',
  } as jwt.SignOptions)
}

export function verifyToken(token: string): jwt.JwtPayload {
  return jwt.verify(token, getSecret()) as jwt.JwtPayload
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) {
      throw new AppError(401, 'Missing or invalid authorization header', 'UNAUTHORIZED')
    }
    const token = header.slice(7)
    const payload = verifyToken(token)

    if (payload.type !== 'access') {
      throw new AppError(401, 'Invalid token type', 'UNAUTHORIZED')
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub as string },
      include: {
        roles: { include: { role: { include: { permissions: true } } } },
        projectAccess: true,
      },
    })

    if (!user || !user.isActive) {
      throw new AppError(401, 'User not found or inactive', 'UNAUTHORIZED')
    }

    const roles = user.roles.map((ur) => ur.role.name)
    const permissions = [...new Set(user.roles.flatMap((ur) => ur.role.permissions.map((p) => p.key)))]
    const isSuperAdmin = roles.includes('super_admin')
    const projectIds = isSuperAdmin ? null : user.projectAccess.map((pa) => pa.projectId)

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      roles,
      permissions,
      projectIds,
    }

    next()
  } catch (err) {
    if (err instanceof AppError) return next(err)
    if (err instanceof jwt.JsonWebTokenError || err instanceof jwt.TokenExpiredError) {
      return next(new AppError(401, 'Invalid or expired token', 'UNAUTHORIZED'))
    }
    next(err)
  }
}

/** Optional auth — populates req.user if token present, otherwise continues */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) return next()
  return authenticate(req, _res as Response, next)
}
