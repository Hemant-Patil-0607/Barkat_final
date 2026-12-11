import type { Request, Response, NextFunction } from 'express'
import { AppError } from './error'

/**
 * Require one of the given permissions.
 *
 * A platform administrator (holder of the `platform:admin` right) bypasses the
 * check — it is a right, not a role name, so it can be granted deliberately.
 */
export function requirePermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user
    if (!user) {
      next(new AppError(401, 'Not authenticated', 'UNAUTHORIZED'))
      return
    }
    if (user.isPlatformAdmin) {
      next()
      return
    }
    const hasPermission = permissions.some((p) => user.permissions.includes(p))
    if (!hasPermission) {
      next(new AppError(403, `Missing permission: ${permissions.join(' or ')}`, 'FORBIDDEN'))
      return
    }
    next()
  }
}

/**
 * Require the platform-wide right.
 *
 * Platform operations — backups, restores, integrity repair — read and write
 * every society's data. Under row level security a tenant's scope would
 * silently narrow them to that tenant, so they are reserved to the platform
 * operator rather than to whoever holds a tenant permission.
 */
export function requirePlatformAdmin() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user
    if (!user) {
      next(new AppError(401, 'Not authenticated', 'UNAUTHORIZED'))
      return
    }
    if (!user.isPlatformAdmin) {
      next(
        new AppError(403, 'This operation is reserved to the platform administrator', 'FORBIDDEN')
      )
      return
    }
    next()
  }
}

/**
 * Require one of the given roles.
 */
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user
    if (!user) {
      next(new AppError(401, 'Not authenticated', 'UNAUTHORIZED'))
      return
    }
    if (user.isPlatformAdmin) {
      next()
      return
    }
    const hasRole = roles.some((r) => user.roles.includes(r))
    if (!hasRole) {
      next(new AppError(403, `Missing role: ${roles.join(' or ')}`, 'FORBIDDEN'))
      return
    }
    next()
  }
}
