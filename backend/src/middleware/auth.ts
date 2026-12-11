import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../db/prisma'
import { AppError } from './error'
import { platformScope, runWithTenantScope, societyScope } from '../tenant/context'

export interface AuthUser {
  id: string
  email: string
  name: string
  roles: string[]
  permissions: string[]
  /** Effective project scope. null = platform-wide reach. */
  projectIds: number[] | null
  /**
   * I2: platform-wide reach is a *right* (`platform:admin`), not a role name.
   * Only a holder of that permission may see beyond its own societies.
   */
  isPlatformAdmin: boolean
  /** Societies the caller currently holds an active membership in. */
  societyIds: string[]
}

// Express's Request type lives in express-serve-static-core; augmenting that
// interface avoids the legacy `namespace` merging syntax while keeping
// `req.user` typed everywhere.
declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser
  }
}

function getSecret(): string {
  const s = process.env.AUTH_SECRET
  if (!s) throw new Error('AUTH_SECRET not configured')
  return s
}

export function signAccessToken(userId: string): string {
  return jwt.sign({ sub: userId, type: 'access' }, getSecret(), {
    expiresIn: (process.env.JWT_EXPIRES_IN as string) ?? '15m'
  } as jwt.SignOptions)
}

export function signRefreshToken(userId: string, sessionId: string): string {
  return jwt.sign({ sub: userId, sid: sessionId, type: 'refresh' }, getSecret(), {
    expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN as string) ?? '7d'
  } as jwt.SignOptions)
}

export function verifyToken(token: string): jwt.JwtPayload {
  return jwt.verify(token, getSecret()) as jwt.JwtPayload
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) {
      throw new AppError(401, 'Missing or invalid authorization header', 'UNAUTHORIZED')
    }
    const token = header.slice(7)
    // QAB-3: ANY failure raised while parsing/verifying the token is a client
    // authentication failure and must return 401 — jsonwebtoken (9.x) leaks a
    // bare SyntaxError ("Unexpected end of JSON input") for tokens whose
    // payload segment decodes to invalid JSON, which the previous catch
    // (JsonWebTokenError/TokenExpiredError only) did not cover and the request
    // then surfaced as a 500. AUTH_SECRET misconfiguration intentionally
    // remains a server error (500), not a masqueraded 401.
    let payload: jwt.JwtPayload
    try {
      payload = verifyToken(token)
    } catch (tokenErr) {
      if (tokenErr instanceof Error && tokenErr.message === 'AUTH_SECRET not configured')
        return next(tokenErr)
      return next(new AppError(401, 'Invalid or expired token', 'UNAUTHORIZED'))
    }

    if (payload.type !== 'access') {
      throw new AppError(401, 'Invalid token type', 'UNAUTHORIZED')
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub as string },
      include: {
        roles: { include: { role: { include: { permissions: true } } } }
      }
    })

    if (!user || !user.isActive) {
      throw new AppError(401, 'User not found or inactive', 'UNAUTHORIZED')
    }

    const roles = user.roles.map((ur) => ur.role.name)
    const permissions = [
      ...new Set(user.roles.flatMap((ur) => ur.role.permissions.map((p) => p.key)))
    ]

    // I2: the platform right is carried by a permission, so it can be granted,
    // revoked and audited. A role *name* used to switch tenancy off silently.
    const isPlatformAdmin = permissions.includes('platform:admin')

    // The grants and memberships are read under an explicit platform scope:
    // they are the *scope resolution* tables, so the server has to be able to
    // read them before it knows which tenant the caller belongs to.
    const resolution = await runWithTenantScope(platformScope('scope-resolution', user.id), () =>
      loadScopeResolution(user.id)
    )
    const grants = resolution.grants.map((g) => g.projectId)
    let societyIds: string[] = []
    let effective = grants

    if (!isPlatformAdmin) {
      const memberships = resolution.memberships
      if (memberships) {
        const permitted = new Map(memberships.map((m) => [m.projectId, m.societyId]))
        // Least privilege: a project is reachable only while BOTH the legacy
        // grant and an active society membership exist. Revoking either one
        // closes the door, whichever side revoked it.
        effective = grants.filter((id) => permitted.has(id))
        societyIds = effective.map((id) => permitted.get(id)!).filter(Boolean)
      }
    }

    const projectIds = isPlatformAdmin ? null : effective

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      roles,
      permissions,
      projectIds,
      isPlatformAdmin,
      societyIds
    }

    // I2b: from here on the request runs inside the caller's tenant scope.
    // Every query it makes carries these GUCs, so row level security decides
    // which rows it may see.
    const scope = isPlatformAdmin
      ? platformScope('request', user.id)
      : societyScope({ societyIds, projectIds: effective }, 'request', user.id)
    await runWithTenantScope(scope, async () => {
      next()
    })
  } catch (err) {
    if (err instanceof AppError) return next(err)
    if (err instanceof jwt.JsonWebTokenError || err instanceof jwt.TokenExpiredError) {
      return next(new AppError(401, 'Invalid or expired token', 'UNAUTHORIZED'))
    }
    next(err)
  }
}

/** Optional auth — populates req.user if token present, otherwise continues */
export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) return next()
  return authenticate(req, _res as Response, next)
}

/**
 * I2 — the scope resolution tables for a user.
 *
 * Returns null memberships when the tenancy tables are not deployed yet, so a
 * stack that has not run the I1 migrations keeps its previous behaviour
 * instead of locking every user out.
 */
async function loadScopeResolution(userId: string): Promise<{
  grants: Array<{ projectId: number }>
  memberships: Array<{ societyId: string; projectId: number }> | null
}> {
  const model = (prisma as unknown as { societyMembership?: { findMany?: unknown } })
    .societyMembership
  const grants = await prisma.userProjectAccess.findMany({
    where: { userId },
    select: { projectId: true }
  })
  if (typeof model?.findMany !== 'function') return { grants, memberships: null }
  try {
    const rows = await prisma.societyMembership.findMany({
      where: { userId, status: 'active' },
      select: { societyId: true, society: { select: { projectId: true } } }
    })
    return {
      grants,
      memberships: rows.map((r) => ({ societyId: r.societyId, projectId: r.society.projectId }))
    }
  } catch (err) {
    const code = (err as { code?: string })?.code
    if (code === 'P2021' || code === 'P2022') return { grants, memberships: null }
    throw err
  }
}
