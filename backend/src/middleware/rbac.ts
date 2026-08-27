import type { Request, Response, NextFunction } from 'express'
import { AppError } from './error'

/**
 * Require one of the given permissions.
 * Super admin bypasses all checks.
 */
export function requirePermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user
    if (!user) {
      next(new AppError(401, 'Not authenticated', 'UNAUTHORIZED'))
      return
    }
    if (user.roles.includes('super_admin')) {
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
 * Require one of the given roles.
 */
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user
    if (!user) {
      next(new AppError(401, 'Not authenticated', 'UNAUTHORIZED'))
      return
    }
    if (user.roles.includes('super_admin')) {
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
