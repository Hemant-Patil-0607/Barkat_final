/**
 * I1 — Tenancy core.
 *
 * These tests pin the rules the tenancy model exists to protect:
 *   • a society has exactly one owning organisation, and that ownership never
 *     moves when its manager changes;
 *   • a management company owns no society and cannot appoint itself;
 *   • access is derived from memberships, never from client input;
 *   • receipt numbers are allocated atomically, not by MAX()+1.
 */
jest.mock('../db/prisma', () => ({
  prisma: {
    organisation: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn()
    },
    society: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), count: jest.fn() },
    societyMembership: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn()
    },
    organisationMembership: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn()
    },
    managementRelationship: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn()
    },
    invitation: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn()
    },
    user: { findUnique: jest.fn() },
    auditLog: { create: jest.fn() },
    project: { findUnique: jest.fn() },
    $transaction: jest.fn()
  }
}))

import { prisma } from '../db/prisma'
import * as tenancy from '../services/tenancyService'
import * as receiptSequence from '../services/receiptSequenceService'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>> & {
  $transaction: jest.Mock
}

function resetAll() {
  for (const model of Object.values(P)) {
    if (!model || typeof model !== 'object') continue
    for (const fn of Object.values(model)) if (typeof fn?.mockReset === 'function') fn.mockReset()
  }
}

const SOCIETY_ID = '11111111-1111-7111-8111-111111111111'
const ORG_ID = '22222222-2222-7222-8222-222222222222'
const MC_ID = '33333333-3333-7333-8333-333333333333'

beforeEach(() => resetAll())

describe('organisation types', () => {
  it('rejects an unknown organisation type', async () => {
    await expect(tenancy.createOrganisation({ name: 'X', type: 'FRANCHISE' })).rejects.toThrow(
      /must be one of/i
    )
  })

  it('a management company is created as MANAGEMENT_COMPANY, not as a society owner', async () => {
    P.organisation.findUnique.mockResolvedValue(null)
    P.organisation.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({ id: MC_ID, ...data })
    )
    const org = await tenancy.createManagementCompany({ name: 'Sunrise Facility Services' })
    expect(org.type).toBe('MANAGEMENT_COMPANY')
    expect(P.organisation.create.mock.calls[0][0].data.type).toBe('MANAGEMENT_COMPANY')
    // No society is ever provisioned alongside a management company.
    expect(P.society.create).not.toHaveBeenCalled()
  })
})

describe('society provisioning', () => {
  const tx = () => ({
    project: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 7, name: 'Green Valley', projectCode: 'PRJ-007' })
    },
    society: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    organisation: {
      upsert: jest.fn().mockResolvedValue({ id: ORG_ID, type: 'INDIVIDUAL_SOCIETY' })
    },
    societyMembership: { create: jest.fn() }
  })

  it('creates one INDIVIDUAL_SOCIETY organisation that owns the society', async () => {
    const t = tx()
    t.society.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: SOCIETY_ID,
      ...data
    }))
    const society = await tenancy.provisionSocietyForProject(t as never, 7, {
      createdById: 'user-1'
    })

    expect(t.organisation.upsert.mock.calls[0][0].create.type).toBe('INDIVIDUAL_SOCIETY')
    expect(t.society.create.mock.calls[0][0].data.organisationId).toBe(ORG_ID)
    expect(t.society.create.mock.calls[0][0].data.projectId).toBe(7)
    expect(society.id).toBe(SOCIETY_ID)
    // The creator becomes the society's first administrator.
    expect(t.societyMembership.create.mock.calls[0][0].data.roleKey).toBe('society_admin')
  })

  it('is idempotent — an existing society is returned untouched', async () => {
    const t = tx()
    t.society.findUnique.mockResolvedValue({ id: SOCIETY_ID })
    const society = await tenancy.provisionSocietyForProject(t as never, 7)
    expect(society.id).toBe(SOCIETY_ID)
    expect(t.society.create).not.toHaveBeenCalled()
    expect(t.organisation.upsert).not.toHaveBeenCalled()
  })

  it('refuses to provision for a project that does not exist', async () => {
    const t = tx()
    t.project.findUnique.mockResolvedValue(null)
    await expect(tenancy.provisionSocietyForProject(t as never, 99)).rejects.toThrow(
      /Project not found/i
    )
  })
})

describe('management relationships', () => {
  function relationSetup(managementType: string, societyType: string) {
    P.organisation.findUnique
      .mockResolvedValueOnce({ id: MC_ID, type: managementType })
      .mockResolvedValueOnce({ id: ORG_ID, type: societyType })
  }

  it('links a management company to a society organisation', async () => {
    relationSetup('MANAGEMENT_COMPANY', 'INDIVIDUAL_SOCIETY')
    P.managementRelationship.upsert.mockResolvedValue({ id: 'rel-1', status: 'invited' })
    const rel = await tenancy.inviteManagementCompany({
      managementOrganisationId: MC_ID,
      societyOrganisationId: ORG_ID
    })
    expect(rel.status).toBe('invited')
    expect(P.managementRelationship.upsert.mock.calls[0][0].create.societyOrganisationId).toBe(
      ORG_ID
    )
  })

  it('rejects a non-management organisation acting as the manager', async () => {
    relationSetup('INDIVIDUAL_SOCIETY', 'INDIVIDUAL_SOCIETY')
    await expect(
      tenancy.inviteManagementCompany({
        managementOrganisationId: MC_ID,
        societyOrganisationId: ORG_ID
      })
    ).rejects.toThrow(/MANAGEMENT_COMPANY/)
  })

  it('rejects an organisation managing itself', async () => {
    P.organisation.findUnique
      .mockResolvedValueOnce({ id: ORG_ID, type: 'MANAGEMENT_COMPANY' })
      .mockResolvedValueOnce({ id: ORG_ID, type: 'INDIVIDUAL_SOCIETY' })
    await expect(
      tenancy.inviteManagementCompany({
        managementOrganisationId: ORG_ID,
        societyOrganisationId: ORG_ID
      })
    ).rejects.toThrow(/cannot manage itself/i)
  })

  it('ending a relationship records the end date and audits the change', async () => {
    P.managementRelationship.findUnique.mockResolvedValue({
      id: 'rel-1',
      status: 'active',
      startsAt: new Date(),
      societyOrganisationId: ORG_ID,
      managementOrganisationId: MC_ID
    })
    P.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({
        managementRelationship: {
          update: jest.fn().mockResolvedValue({ id: 'rel-1', status: 'ended', endedAt: new Date() })
        },
        auditLog: { create: jest.fn() }
      })
    )
    const updated = await tenancy.setManagementRelationshipStatus('rel-1', 'ended', 'user-1')
    expect(updated.status).toBe('ended')
    expect(P.$transaction).toHaveBeenCalled()
  })
})

describe('society boundary removal', () => {
  it('clears manager links before deleting the society organisation', async () => {
    const tx = {
      society: {
        findUnique: jest.fn().mockResolvedValue({ id: SOCIETY_ID, organisationId: ORG_ID }),
        delete: jest.fn()
      },
      managementRelationship: { deleteMany: jest.fn() },
      organisation: { delete: jest.fn() }
    }
    await tenancy.removeSocietyBoundary(tx as never, 7)
    expect(tx.managementRelationship.deleteMany).toHaveBeenCalled()
    expect(tx.society.delete).toHaveBeenCalledWith({ where: { id: SOCIETY_ID } })
    expect(tx.organisation.delete).toHaveBeenCalledWith({ where: { id: ORG_ID } })
    // Order matters: RESTRICT would reject the organisation delete otherwise.
    expect(tx.managementRelationship.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.organisation.delete.mock.invocationCallOrder[0]
    )
  })

  it('does nothing when the project has no society row', async () => {
    const tx = {
      society: { findUnique: jest.fn().mockResolvedValue(null), delete: jest.fn() },
      managementRelationship: { deleteMany: jest.fn() },
      organisation: { delete: jest.fn() }
    }
    expect(await tenancy.removeSocietyBoundary(tx as never, 7)).toBeNull()
    expect(tx.organisation.delete).not.toHaveBeenCalled()
  })
})

describe('membership scoping', () => {
  it('a direct society membership grants that society only', async () => {
    P.society.findMany.mockResolvedValue([
      { id: SOCIETY_ID, organisationId: ORG_ID, name: 'A', project: { id: 1 } },
      { id: 'other', organisationId: 'other-org', name: 'B', project: { id: 2 } }
    ])
    P.societyMembership.findMany.mockResolvedValue([
      { societyId: SOCIETY_ID, roleKey: 'accountant' }
    ])
    P.organisationMembership.findMany.mockResolvedValue([])

    const accessible = await tenancy.listSocietiesForUser('user-1')
    expect(accessible).toHaveLength(1)
    expect(accessible[0]).toMatchObject({
      id: SOCIETY_ID,
      access: 'society_member',
      roleKey: 'accountant'
    })
  })

  it('a management company reaches a society only while the relationship is active', async () => {
    P.society.findMany.mockResolvedValue([
      { id: SOCIETY_ID, organisationId: ORG_ID, name: 'A', project: { id: 1 } }
    ])
    P.societyMembership.findMany.mockResolvedValue([])
    P.organisationMembership.findMany.mockResolvedValue([
      { organisationId: MC_ID, roleKey: 'organisation_owner' }
    ])
    P.managementRelationship.findMany.mockResolvedValue([
      { societyOrganisationId: ORG_ID, managementOrganisationId: MC_ID }
    ])

    const accessible = await tenancy.listSocietiesForUser('mc-user')
    expect(accessible).toHaveLength(1)
    expect(accessible[0]).toMatchObject({ access: 'managed' })

    // Suspending the relationship removes the reach: the query filters on
    // status 'active', so nothing is returned.
    P.managementRelationship.findMany.mockResolvedValue([])
    expect(await tenancy.listSocietiesForUser('mc-user')).toHaveLength(0)
  })

  it('rejects access to a society the user has no membership for', async () => {
    P.society.findMany.mockResolvedValue([
      { id: SOCIETY_ID, organisationId: ORG_ID, name: 'A', project: { id: 1 } }
    ])
    P.societyMembership.findMany.mockResolvedValue([])
    P.organisationMembership.findMany.mockResolvedValue([])
    await expect(tenancy.assertSocietyAccess('user-x', SOCIETY_ID)).rejects.toThrow(
      /Access denied to this society/
    )
  })

  it('validates role keys instead of accepting any string', async () => {
    P.society.findUnique.mockResolvedValue({ id: SOCIETY_ID })
    await expect(
      tenancy.addSocietyMember({ societyId: SOCIETY_ID, userId: 'u1', roleKey: 'god_mode' })
    ).rejects.toThrow(/must be one of/i)
  })
})

describe('invitations', () => {
  it('stores only a hash of the token and returns the token once', async () => {
    P.invitation.findFirst.mockResolvedValue(null)
    P.invitation.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'inv-1',
      email: data.email,
      roleKey: data.roleKey,
      expiresAt: data.expiresAt
    }))
    P.society.findUnique.mockResolvedValue({ id: SOCIETY_ID })

    const invitation = await tenancy.createInvitation({
      societyId: SOCIETY_ID,
      email: 'Owner@Example.com',
      roleKey: 'resident',
      invitedById: 'admin-1'
    })
    const stored = P.invitation.create.mock.calls[0][0].data
    expect(invitation.token).toMatch(/^[a-f0-9]{64}$/)
    expect(stored.tokenHash).toBe(tenancy.hashInvitationToken(invitation.token))
    expect(JSON.stringify(stored)).not.toContain(invitation.token)
    expect(stored.email).toBe('owner@example.com')
  })

  it('refuses a second pending invitation for the same address', async () => {
    P.society.findUnique.mockResolvedValue({ id: SOCIETY_ID })
    P.invitation.findFirst.mockResolvedValue({ id: 'existing' })
    await expect(
      tenancy.createInvitation({ societyId: SOCIETY_ID, email: 'a@b.com', roleKey: 'resident' })
    ).rejects.toThrow(/already pending/i)
  })

  it('requires exactly one target scope', async () => {
    await expect(
      tenancy.createInvitation({ email: 'a@b.com', roleKey: 'resident' })
    ).rejects.toThrow(/exactly one organisation or society/i)
  })

  it('rejects an expired invitation', async () => {
    P.invitation.findUnique.mockResolvedValue({
      id: 'inv-1',
      email: 'a@b.com',
      roleKey: 'resident',
      societyId: SOCIETY_ID,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: new Date(Date.now() - 1000),
      tokenHash: 'h'
    })
    await expect(tenancy.acceptInvitation('token', 'user-1')).rejects.toThrow(/expired/i)
  })

  it('rejects acceptance by a different email address', async () => {
    P.invitation.findUnique.mockResolvedValue({
      id: 'inv-1',
      email: 'a@b.com',
      roleKey: 'resident',
      societyId: SOCIETY_ID,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60000),
      tokenHash: 'h'
    })
    P.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'someone@else.com' })
    await expect(tenancy.acceptInvitation('token', 'user-1')).rejects.toThrow(/different email/i)
  })
})

describe('receipt numbering', () => {
  it('allocates through an atomic upsert, never MAX()+1', async () => {
    const client = { $queryRawUnsafe: jest.fn().mockResolvedValue([{ next_number: 5 }]) }
    const result = await receiptSequence.allocateReceiptNumber(client as never, {
      societyId: SOCIETY_ID
    })
    const sql = client.$queryRawUnsafe.mock.calls[0][0] as string
    expect(sql).toMatch(/ON CONFLICT .*DO UPDATE/s)
    expect(sql).toMatch(/RETURNING/i)
    expect(sql).not.toMatch(/MAX\(/i)
    expect(result).toMatchObject({ receiptNumber: 'REC-0004', sequence: 4 })
  })

  it('keeps numbering independent per society and per financial year', async () => {
    const client = { $queryRawUnsafe: jest.fn().mockResolvedValueOnce([{ next_number: 2 }]) }
    const result = await receiptSequence.allocateReceiptNumber(client as never, {
      societyId: SOCIETY_ID,
      financialYear: '2025-26'
    })
    expect(result).toMatchObject({ receiptNumber: 'REC-0001', financialYear: '2025-26' })
    const args = client.$queryRawUnsafe.mock.calls[0]
    expect(args[2]).toBe('2025-26')
    expect(args[1]).toBe(SOCIETY_ID)
  })

  it('bootstrapping the counter never lowers it below numbers already issued', async () => {
    const client = { $queryRawUnsafe: jest.fn().mockResolvedValue([]) }
    await receiptSequence.ensureSequenceCoversExisting(client as never, { societyId: SOCIETY_ID })
    const sql = client.$queryRawUnsafe.mock.calls[0][0] as string
    expect(sql).toMatch(/GREATEST/i)
    expect(sql).toMatch(/ON CONFLICT/i)
  })

  it('formats numbers with a 4-digit, prefix-scoped sequence', () => {
    expect(receiptSequence.formatReceiptNumber('REC', 1)).toBe('REC-0001')
    expect(receiptSequence.formatReceiptNumber('GRV', 42)).toBe('GRV-0042')
  })
})
