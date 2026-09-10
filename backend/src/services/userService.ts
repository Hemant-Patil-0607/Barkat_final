import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { hashPassword } from './authService'

export async function listUsers() {
  return prisma.user.findMany({
    select: { id: true, email: true, name: true, phone: true, isActive: true, lastLoginAt: true, createdAt: true,
      roles: { include: { role: true } },
      projectAccess: { include: { project: { select: { id: true, name: true } } } },
    },
    orderBy: { createdAt: 'desc' },
  })
}

export async function getUserById(id: string) {
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true, email: true, name: true, phone: true, isActive: true,
      lastLoginAt: true, createdAt: true, updatedAt: true,
      roles: { include: { role: true } },
      projectAccess: { include: { project: { select: { id: true, name: true } } } },
    },
  })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')
  return user
}

export async function createUser(data: {
  email: string
  password: string
  name: string
  phone?: string
  roleIds: string[]
  projectIds?: number[]
}) {
  if (!data.email || !data.password || !data.name) throw new AppError(400, 'Email, password and name are required', 'VALIDATION_ERROR')
  if (data.password.length < 8) throw new AppError(400, 'Password must be at least 8 characters', 'WEAK_PASSWORD')

  const existing = await prisma.user.findUnique({ where: { email: data.email.toLowerCase().trim() } })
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
        : undefined,
    },
    select: {
      id: true, email: true, name: true, phone: true, isActive: true,
      lastLoginAt: true, createdAt: true, updatedAt: true,
      roles: { include: { role: true } },
    },
  })

  await prisma.auditLog.create({ data: { action: 'create', entity: 'user', entityId: user.id, details: { email: user.email } as never } })
  return user
}

export async function updateUser(id: string, data: {
  name?: string
  phone?: string
  isActive?: boolean
  roleIds?: string[]
  projectIds?: number[]
}) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')

  const updateData: Record<string, unknown> = {}
  if (data.name !== undefined) updateData.name = data.name.trim()
  if (data.phone !== undefined) updateData.phone = data.phone?.trim() || null
  if (data.isActive !== undefined) updateData.isActive = data.isActive

  // Handle role reassignment
  if (data.roleIds !== undefined) {
    await prisma.userRole.deleteMany({ where: { userId: id } })
    if (data.roleIds.length > 0) {
      await prisma.userRole.createMany({ data: data.roleIds.map((roleId) => ({ userId: id, roleId })) })
    }
  }

  // Handle project access reassignment
  if (data.projectIds !== undefined) {
    await prisma.userProjectAccess.deleteMany({ where: { userId: id } })
    if (data.projectIds.length > 0) {
      await prisma.userProjectAccess.createMany({ data: data.projectIds.map((projectId) => ({ userId: id, projectId })) })
    }
  }

  if (Object.keys(updateData).length > 0) {
    return prisma.user.update({ where: { id }, data: updateData as never, select: {
      id: true, email: true, name: true, phone: true, isActive: true,
      lastLoginAt: true, createdAt: true, updatedAt: true,
      roles: { include: { role: true } },
    } })
  }

  return prisma.user.findUnique({ where: { id }, select: {
    id: true, email: true, name: true, phone: true, isActive: true,
    lastLoginAt: true, createdAt: true, updatedAt: true,
    roles: { include: { role: true } },
  } })
}

export async function deleteUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')
  await prisma.user.delete({ where: { id } })
  await prisma.auditLog.create({ data: { action: 'delete', entity: 'user', entityId: id } })
}

export async function listRoles() {
  return prisma.role.findMany({ include: { permissions: true }, orderBy: { name: 'asc' } })
}

export async function listPermissions() {
  return prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { key: 'asc' }] })
}
