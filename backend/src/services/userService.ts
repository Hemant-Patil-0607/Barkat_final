import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { hashPassword } from './authService'
import { mirrorProjectAccess } from './tenancyService'

/**
 * I2 — the caller's effective reach.
 *
 * `projectIds === null` means platform-wide reach (holder of the
 * `platform:admin` right). Otherwise it is the exact set of projects the
 * caller may reach, already intersected with their society memberships.
 */
export interface CallerScope {
  userId: string
  isPlatformAdmin: boolean
  projectIds: number[] | null
}

function visibleProjectIds(scope: CallerScope): number[] {
  return scope.isPlatformAdmin ? [] : (scope.projectIds ?? [])
}

/**
 * The user directory, seen from the caller's tenant.
 *
 * A caller only sees users who share a project with them, and only the grants
 * they are entitled to see — the platform-wide directory (every user's email,
 * phone and project grants) was a cross-tenant leak and is now closed.
 */
export async function listUsers(scope: CallerScope) {
  const platform = scope.isPlatformAdmin
  const projectIds = visibleProjectIds(scope)
  return prisma.user.findMany({
    where: platform ? undefined : { projectAccess: { some: { projectId: { in: projectIds } } } },
    select: {
      id: true,
      email: true,
      name: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      roles: { include: { role: true } },
      projectAccess: {
        where: platform ? undefined : { projectId: { in: projectIds } },
        include: { project: { select: { id: true, name: true } } }
      }
    },
    orderBy: { createdAt: 'desc' }
  })
}

/**
 * One user, seen from the caller's tenant. A user outside the caller's reach
 * is reported as not found rather than forbidden, so the endpoint cannot be
 * used to enumerate the platform's accounts.
 */
export async function getUserById(id: string, scope: CallerScope) {
  const platform = scope.isPlatformAdmin
  const projectIds = visibleProjectIds(scope)
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      name: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      updatedAt: true,
      roles: { include: { role: true } },
      projectAccess: {
        where: platform ? undefined : { projectId: { in: projectIds } },
        include: { project: { select: { id: true, name: true } } }
      }
    }
  })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')
  if (!platform && user.projectAccess.length === 0) {
    // No shared project: the caller must not learn that this account exists.
    throw new AppError(404, 'User not found', 'NOT_FOUND')
  }
  return user
}

/** I2 — a tenant caller cannot hand out access it does not hold itself. */
function assertGrantsWithinScope(scope: CallerScope, projectIds: number[] | undefined): void {
  if (scope.isPlatformAdmin || !projectIds?.length) return
  const outside = projectIds.filter((id) => !(scope.projectIds ?? []).includes(id))
  if (outside.length > 0) {
    throw new AppError(
      403,
      `You cannot grant access to project(s) outside your scope: ${outside.join(', ')}`,
      'FORBIDDEN'
    )
  }
}

/** I2 — only a platform administrator may hand out the platform right. */
async function assertNoPlatformEscalation(
  scope: CallerScope,
  roleIds: string[] | undefined
): Promise<void> {
  if (scope.isPlatformAdmin || !roleIds?.length) return
  const roles = await prisma.role.findMany({
    where: { id: { in: roleIds } },
    select: { id: true, permissions: { select: { key: true } } }
  })
  const escalating = roles.filter((r) => r.permissions.some((p) => p.key === 'platform:admin'))
  if (escalating.length > 0) {
    throw new AppError(403, 'You cannot grant platform administration rights', 'FORBIDDEN')
  }
}

/** True when the account holds the platform-wide right. */
async function holdsPlatformRight(userId: string): Promise<boolean> {
  const roles = await prisma.userRole.findMany({
    where: { userId },
    select: { role: { select: { permissions: { select: { key: true } } } } }
  })
  return roles.some((ur) => ur.role.permissions.some((p) => p.key === 'platform:admin'))
}

export async function createUser(
  data: {
    email: string
    password: string
    name: string
    phone?: string
    roleIds: string[]
    projectIds?: number[]
  },
  scope?: CallerScope
) {
  if (!data.email || !data.password || !data.name)
    throw new AppError(400, 'Email, password and name are required', 'VALIDATION_ERROR')
  if (data.password.length < 8)
    throw new AppError(400, 'Password must be at least 8 characters', 'WEAK_PASSWORD')

  if (scope) {
    await assertNoPlatformEscalation(scope, data.roleIds)
    assertGrantsWithinScope(scope, data.projectIds)
  }

  const existing = await prisma.user.findUnique({
    where: { email: data.email.toLowerCase().trim() }
  })
  if (existing) throw new AppError(409, 'Email already exists', 'CONFLICT')

  const passwordHash = await hashPassword(data.password)

  const user = await prisma.user.create({
    data: {
      email: data.email.toLowerCase().trim(),
      passwordHash,
      name: data.name.trim(),
      phone: data.phone?.trim() || null,
      roles: { create: data.roleIds.map((roleId) => ({ roleId })) },
      projectAccess: data.projectIds?.length
        ? { create: data.projectIds.map((projectId) => ({ projectId })) }
        : undefined
    },
    select: {
      id: true,
      email: true,
      name: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      updatedAt: true,
      roles: { include: { role: true } }
    }
  })

  // Dual write: the society membership mirrors the legacy project grant so the
  // tenancy layer sees the same access the product already honours (I2 enforcement).
  if (data.projectIds?.length) {
    await mirrorProjectAccess(prisma, user.id, data.projectIds)
  }

  await prisma.auditLog.create({
    data: {
      action: 'create',
      entity: 'user',
      entityId: user.id,
      details: { email: user.email } as never
    }
  })
  return user
}

export async function updateUser(
  id: string,
  data: {
    name?: string
    phone?: string
    isActive?: boolean
    roleIds?: string[]
    projectIds?: number[]
  },
  scope?: CallerScope
) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')

  if (scope) {
    await assertNoPlatformEscalation(scope, data.roleIds)
    assertGrantsWithinScope(scope, data.projectIds)
    // A tenant caller may only administer accounts inside its own reach.
    if (!scope.isPlatformAdmin) {
      const shared = await prisma.userProjectAccess.count({
        where: { userId: id, projectId: { in: scope.projectIds ?? [] } }
      })
      if (shared === 0) {
        throw new AppError(404, 'User not found', 'NOT_FOUND')
      }
    }
  }

  const updateData: Record<string, unknown> = {}
  if (data.name !== undefined) updateData.name = data.name.trim()
  if (data.phone !== undefined) updateData.phone = data.phone?.trim() || null
  if (data.isActive !== undefined) updateData.isActive = data.isActive

  // Handle role reassignment
  if (data.roleIds !== undefined) {
    await prisma.userRole.deleteMany({ where: { userId: id } })
    if (data.roleIds.length > 0) {
      await prisma.userRole.createMany({
        data: data.roleIds.map((roleId) => ({ userId: id, roleId }))
      })
    }
  }

  // Handle project access reassignment
  if (data.projectIds !== undefined) {
    await prisma.userProjectAccess.deleteMany({ where: { userId: id } })
    if (data.projectIds.length > 0) {
      await prisma.userProjectAccess.createMany({
        data: data.projectIds.map((projectId) => ({ userId: id, projectId }))
      })
    }
    // Keep the tenancy mirror in step: revoked projects must revoke membership.
    await prisma.societyMembership.updateMany({
      where: { userId: id, society: { projectId: { notIn: data.projectIds } } },
      data: { status: 'removed' }
    })
    await mirrorProjectAccess(prisma, id, data.projectIds)
  }

  if (Object.keys(updateData).length > 0) {
    return prisma.user.update({
      where: { id },
      data: updateData as never,
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        roles: { include: { role: true } }
      }
    })
  }

  return prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      name: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      updatedAt: true,
      roles: { include: { role: true } }
    }
  })
}

export async function deleteUser(id: string, scope?: CallerScope) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')

  if (scope && !scope.isPlatformAdmin) {
    // I2: a tenant caller cannot delete an account outside its own reach, and
    // can never delete the platform operator.
    const shared = await prisma.userProjectAccess.count({
      where: { userId: id, projectId: { in: scope.projectIds ?? [] } }
    })
    if (shared === 0) throw new AppError(404, 'User not found', 'NOT_FOUND')
    if (await holdsPlatformRight(id)) {
      throw new AppError(403, 'You cannot delete a platform administrator', 'FORBIDDEN')
    }
  }

  await prisma.user.delete({ where: { id } })
  // The tenancy memberships are not foreign keys on users, so they would be
  // left behind as orphans that still name a society. Remove them with the
  // account.
  await prisma.societyMembership.deleteMany({ where: { userId: id } })
  await prisma.organisationMembership.deleteMany({ where: { userId: id } })
  await prisma.auditLog.create({ data: { action: 'delete', entity: 'user', entityId: id } })
}

export async function listRoles() {
  return prisma.role.findMany({ include: { permissions: true }, orderBy: { name: 'asc' } })
}

export async function listPermissions() {
  return prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { key: 'asc' }] })
}
