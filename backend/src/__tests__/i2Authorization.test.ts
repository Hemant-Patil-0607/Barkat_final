/**
 * I2 — server-enforced authorization.
 *
 * The tenancy model is only real if the *server* decides what a caller may
 * reach. These tests pin the four guarantees I2 introduced:
 *
 *  1. Platform-wide reach is a right (`platform:admin`), never a role name.
 *  2. A project stays reachable only while BOTH the legacy grant and an
 *     active society membership exist.
 *  3. The user directory is tenant-scoped: no cross-tenant PII, no foreign grants.
 *  4. A tenant caller cannot grant or escalate beyond what it holds.
 */
jest.mock('../db/prisma', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    societyMembership: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
    },
    society: { findUnique: jest.fn(), findMany: jest.fn() },
    organisationMembership: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    userProjectAccess: { findMany: jest.fn(), count: jest.fn(), deleteMany: jest.fn(), upsert: jest.fn() },
    role: { findMany: jest.fn() },
    userRole: { findMany: jest.fn(), createMany: jest.fn(), deleteMany: jest.fn() },
    auditLog: { create: jest.fn() },
  },
}))

process.env.AUTH_SECRET = 'i2-authorization-test-secret'

import type { NextFunction, Request, Response } from 'express'
import { prisma } from '../db/prisma'
import { authenticate, signAccessToken } from '../middleware/auth'
import * as userService from '../services/userService'
import * as tenancyService from '../services/tenancyService'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>>
const next = jest.fn() as jest.MockedFunction<NextFunction>

function reqWithToken(userId: string): Request {
  const token = signAccessToken(userId)
  return { headers: { authorization: `Bearer ${token}` } } as unknown as Request
}

function userRecord(overrides: {
  permissions?: string[]
  roles?: string[]
}) {
  return {
    id: 'user-1',
    email: 'user@example.test',
    name: 'Test User',
    isActive: true,
    roles: [
      {
        role: {
          name: overrides.roles?.[0] ?? 'manager',
          permissions: (overrides.permissions ?? []).map((key) => ({ key })),
        },
      },
    ],
  }
}

/** The legacy grant table, read while the scope is resolved. */
function mockGrants(projectIds: number[]) {
  P.userProjectAccess.findMany.mockResolvedValue(projectIds.map((projectId) => ({ projectId })))
}

beforeEach(() => {
  jest.clearAllMocks()
  P.societyMembership.findMany.mockResolvedValue([])
})

describe('I2 — platform reach is a right, not a role name', () => {
  it('a super_admin role without the platform right is scoped like anyone else', async () => {
    P.user.findUnique.mockResolvedValue(userRecord({ roles: ['super_admin'], permissions: ['projects:read'] }))
    mockGrants([1])
    P.societyMembership.findMany.mockResolvedValue([{ societyId: 's1', society: { projectId: 1 } }])
    const request = reqWithToken('user-1')
    await authenticate(request, {} as Response, next)
    const scoped = (request as unknown as { user: { isPlatformAdmin: boolean; projectIds: number[] | null } }).user
    expect(scoped.isPlatformAdmin).toBe(false)
    expect(scoped.projectIds).toEqual([1])
    expect(next).toHaveBeenCalledWith()
  })

  it('the platform right grants unrestricted reach', async () => {
    P.user.findUnique.mockResolvedValue(userRecord({ roles: ['super_admin'], permissions: ['platform:admin'] }))
    mockGrants([1])
    const request = reqWithToken('user-1')
    await authenticate(request, {} as Response, next)
    const scoped = (request as unknown as { user: { isPlatformAdmin: boolean; projectIds: number[] | null } }).user
    expect(scoped.isPlatformAdmin).toBe(true)
    expect(scoped.projectIds).toBeNull()
  })
})

describe('I2 — effective scope needs the grant AND the membership', () => {
  it('keeps a project only while its society membership is active', async () => {
    P.user.findUnique.mockResolvedValue(userRecord({ permissions: ['projects:read'] }))
    mockGrants([1, 2])
    P.societyMembership.findMany.mockResolvedValue([
      { societyId: 'society-a', society: { projectId: 1 } },
    ])
    const request = reqWithToken('user-1')
    await authenticate(request, {} as Response, next)
    const scoped = (request as unknown as { user: { projectIds: number[] | null; societyIds: string[] } }).user
    expect(scoped.projectIds).toEqual([1])
    expect(scoped.societyIds).toEqual(['society-a'])
  })

  it('drops a project whose membership was removed, even though the grant survives', async () => {
    P.user.findUnique.mockResolvedValue(userRecord({ permissions: ['projects:read'] }))
    mockGrants([1])
    P.societyMembership.findMany.mockResolvedValue([])
    const request = reqWithToken('user-1')
    await authenticate(request, {} as Response, next)
    const scoped = (request as unknown as { user: { projectIds: number[] | null } }).user
    expect(scoped.projectIds).toEqual([])
  })
})

describe('I2 — the user directory is tenant-scoped', () => {
  const scope = { userId: 'caller', isPlatformAdmin: false, projectIds: [1] }

  it('lists only users who share a project with the caller', async () => {
    P.user.findMany.mockResolvedValue([])
    await userService.listUsers(scope)
    expect(P.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectAccess: { some: { projectId: { in: [1] } } } },
      }),
    )
  })

  it('never exposes grants belonging to other societies', async () => {
    P.user.findMany.mockResolvedValue([])
    await userService.listUsers(scope)
    const args = P.user.findMany.mock.calls[0][0]
    expect(args.select.projectAccess.where).toEqual({ projectId: { in: [1] } })
  })

  it('lets a platform administrator see the whole directory', async () => {
    P.user.findMany.mockResolvedValue([])
    await userService.listUsers({ userId: 'root', isPlatformAdmin: true, projectIds: null })
    const args = P.user.findMany.mock.calls[0][0]
    expect(args.where).toBeUndefined()
    expect(args.select.projectAccess.where).toBeUndefined()
  })

  it('reports a user outside the caller scope as not found', async () => {
    P.user.findUnique.mockResolvedValue({
      id: 'other',
      email: 'other@example.test',
      name: 'Other',
      isActive: true,
      roles: [],
      projectAccess: [],
    })
    await expect(userService.getUserById('other', scope)).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    })
  })
})

describe('I2 — a tenant caller cannot grant or escalate beyond its reach', () => {
  const scope = { userId: 'caller', isPlatformAdmin: false, projectIds: [1] }

  it('refuses to grant a project outside the caller scope', async () => {
    P.role.findMany.mockResolvedValue([])
    await expect(
      userService.createUser(
        { email: 'new@example.test', password: 'Sup3rSecret!', name: 'New', roleIds: ['r1'], projectIds: [999] },
        scope,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' })
    expect(P.user.create).not.toHaveBeenCalled()
  })

  it('refuses to grant the platform right', async () => {
    P.role.findMany.mockResolvedValue([{ id: 'r1', permissions: [{ key: 'platform:admin' }] }])
    await expect(
      userService.createUser(
        { email: 'new@example.test', password: 'Sup3rSecret!', name: 'New', roleIds: ['r1'] },
        scope,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' })
    expect(P.user.create).not.toHaveBeenCalled()
  })

  it('refuses to delete a platform administrator', async () => {
    P.user.findUnique.mockResolvedValue({ id: 'root', email: 'root@example.test' })
    P.userProjectAccess.count.mockResolvedValue(1)
    P.userRole.findMany.mockResolvedValue([{ role: { permissions: [{ key: 'platform:admin' }] } }])
    await expect(userService.deleteUser('root', scope)).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    })
    expect(P.user.delete).not.toHaveBeenCalled()
  })

  it('refuses to administer a user outside the caller scope', async () => {
    P.user.findUnique.mockResolvedValue({ id: 'other', email: 'other@example.test' })
    P.userProjectAccess.count.mockResolvedValue(0)
    await expect(userService.updateUser('other', { name: 'Renamed' }, scope)).rejects.toMatchObject({
      statusCode: 404,
    })
  })
})

describe('I2 — removing a membership revokes the legacy project scope', () => {
  it('removes the project grant together with the society membership', async () => {
    P.societyMembership.findUnique.mockResolvedValue({ id: 'm1', societyId: 's1', userId: 'u1', status: 'active' })
    P.societyMembership.update.mockResolvedValue({ id: 'm1', status: 'removed' })
    P.society.findUnique.mockResolvedValue({ projectId: 7 })
    P.userProjectAccess.deleteMany.mockResolvedValue({ count: 1 })

    await tenancyService.removeSocietyMember('s1', 'u1')

    expect(P.societyMembership.update).toHaveBeenCalledWith({
      where: { id: 'm1' },
      data: { status: 'removed' },
    })
    expect(P.userProjectAccess.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', projectId: 7 },
    })
  })

  it('keeps the grant when the user still holds a direct membership', async () => {
    P.organisationMembership.findUnique.mockResolvedValue({ id: 'om1', status: 'active' })
    P.organisationMembership.update.mockResolvedValue({ id: 'om1', status: 'removed' })
    P.society.findMany.mockResolvedValue([{ id: 's1', projectId: 7 }])
    P.societyMembership.findUnique.mockResolvedValue({ status: 'active' })

    await tenancyService.removeOrganisationMember('o1', 'u1')

    expect(P.userProjectAccess.deleteMany).not.toHaveBeenCalled()
  })
})
