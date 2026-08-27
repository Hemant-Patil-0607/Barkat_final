import type { Request, Response, NextFunction } from 'express'
import { AppError } from './error'

/**
 * Ensure the authenticated user has access to the project referenced in
 * req.params.projectId or req.body.projectId or req.query.projectId.
 * Super admin (projectIds === null) bypasses.
 */
export function requireProjectAccess(paramName = 'projectId') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user
    if (!user) {
      next(new AppError(401, 'Not authenticated', 'UNAUTHORIZED'))
      return
    }
    if (user.projectIds === null) {
      next()
      return
    }

    const raw =
      (req.params[paramName] as string | undefined) ??
      (req.body?.[paramName] as string | number | undefined)?.toString() ??
      (req.query[paramName] as string | undefined)

    if (!raw) {
      // No project ID in request — let handler decide (e.g. list all accessible)
      next()
      return
    }

    const projectId = Number(raw)
    if (!Number.isFinite(projectId) || !user.projectIds.includes(projectId)) {
      next(new AppError(403, 'Access denied to this project', 'FORBIDDEN'))
      return
    }
    next()
  }
}

/**
 * Filter helper: returns Prisma where clause for project scoping.
 * If user is super_admin, returns empty (no filter).
 * Otherwise returns { projectId: { in: [...] } } or { id: { in: [...] } } for projects table.
 */
export function projectScopeFilter(
  user: { projectIds: number[] | null } | undefined,
  field: string,
): Record<string, unknown> | undefined {
  if (!user || user.projectIds === null) return undefined
  if (user.projectIds.length === 0) return { [field]: { in: [-1] } } // no access → match nothing
  return { [field]: { in: user.projectIds } }
}
