import { randomBytes, createHash } from 'node:crypto'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

/**
 * Tenancy core (I1).
 *
 * Barkat is a society ERP that can also be operated through management
 * companies — not a management-company application with societies underneath.
 * Every rule here follows from that:
 *
 *   • a society has exactly one owning organisation (unique organisation_id);
 *   • a MANAGEMENT_COMPANY owns no society and reaches one only through an
 *     explicit, revocable ManagementRelationship;
 *   • a society's financial identity lives on the society's own organisation,
 *     so changing managers never reprices, renumbers or reassigns anything.
 *
 * Nothing in this module decides access for the legacy project-scoped routes
 * yet. It provides the tenancy facts those routes will be switched onto in I2.
 */

export const ORG_TYPES = ['INDIVIDUAL_SOCIETY', 'MANAGEMENT_COMPANY'] as const
export type OrgType = (typeof ORG_TYPES)[number]

export const ORG_ROLE_KEYS = ['organisation_owner', 'organisation_admin', 'member'] as const
export const SOCIETY_ROLE_KEYS = [
  'society_admin',
  'accountant',
  'billing_staff',
  'viewer',
  'resident'
] as const

function assertRole(key: string, allowed: readonly string[], label: string): void {
  if (!allowed.includes(key)) {
    throw new AppError(400, `${label} must be one of: ${allowed.join(', ')}`, 'VALIDATION_ERROR')
  }
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'organisation'
  )
}

async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base)
  let candidate = root
  for (let i = 2; i < 1000; i++) {
    const existing = await prisma.organisation.findUnique({
      where: { slug: candidate },
      select: { id: true }
    })
    if (!existing) return candidate
    candidate = `${root}-${i}`
  }
  throw new AppError(409, 'Could not allocate a unique organisation slug', 'CONFLICT')
}

// ── Organisations ──────────────────────────────────────────────────────────

export async function createOrganisation(input: {
  name: string
  type: string
  createdById?: string | null
  slug?: string
}) {
  const name = (input.name ?? '').trim()
  if (!name) throw new AppError(400, 'Organisation name is required', 'VALIDATION_ERROR')
  if (!ORG_TYPES.includes(input.type as OrgType)) {
    throw new AppError(
      400,
      `Organisation type must be one of: ${ORG_TYPES.join(', ')}`,
      'VALIDATION_ERROR'
    )
  }
  const slug = input.slug ? slugify(input.slug) : await uniqueSlug(name)
  const clash = await prisma.organisation.findUnique({ where: { slug }, select: { id: true } })
  if (clash) throw new AppError(409, 'Organisation slug already exists', 'CONFLICT')

  return prisma.organisation.create({
    data: { name, type: input.type, slug, createdById: input.createdById ?? null }
  })
}

/** A management company that has taken over a society never owns it. */
export async function createManagementCompany(input: {
  name: string
  createdById?: string | null
  slug?: string
}) {
  return createOrganisation({ ...input, type: 'MANAGEMENT_COMPANY' })
}

export async function getOrganisation(id: string) {
  const org = await prisma.organisation.findUnique({
    where: { id },
    include: { ownedSociety: { select: { id: true, name: true, projectId: true } } }
  })
  if (!org) throw new AppError(404, 'Organisation not found', 'NOT_FOUND')
  return org
}

export async function listOrganisationsForUser(userId: string, isPlatformAdmin = false) {
  if (isPlatformAdmin) {
    return prisma.organisation.findMany({ orderBy: { name: 'asc' } })
  }
  const memberships = await prisma.organisationMembership.findMany({
    where: { userId, status: 'active' },
    select: { organisationId: true }
  })
  const ids = memberships.map((m) => m.organisationId)
  if (ids.length === 0) return []
  return prisma.organisation.findMany({ where: { id: { in: ids } }, orderBy: { name: 'asc' } })
}

// ── Societies ──────────────────────────────────────────────────────────────

/**
 * Provision a society for a project. Runs inside the caller's transaction when
 * one is supplied so a project can never exist without its tenancy row.
 */
export async function provisionSocietyForProject(
  tx: Pick<typeof prisma, 'organisation' | 'society' | 'project' | 'societyMembership'>,
  projectId: number,
  options: { createdById?: string | null; createdByRole?: string } = {}
) {
  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, projectCode: true }
  })
  if (!project) throw new AppError(404, 'Project not found', 'NOT_FOUND')

  const existing = await tx.society.findUnique({ where: { projectId }, select: { id: true } })
  if (existing) return existing

  const slugBase = project.projectCode
    ? `society-${project.projectCode}`
    : `society-project-${project.id}`
  const organisation = await tx.organisation.upsert({
    where: { slug: slugify(slugBase) },
    update: {},
    create: {
      name: project.name,
      type: 'INDIVIDUAL_SOCIETY',
      slug: slugify(slugBase),
      createdById: options.createdById ?? null
    }
  })

  const society = await tx.society.create({
    data: {
      organisationId: organisation.id,
      projectId: project.id,
      name: project.name,
      code: project.projectCode,
      createdById: options.createdById ?? null
    }
  })

  if (options.createdById) {
    await tx.societyMembership.create({
      data: {
        societyId: society.id,
        userId: options.createdById,
        roleKey: options.createdByRole ?? 'society_admin',
        status: 'active',
        grantedById: options.createdById
      }
    })
  }
  return society
}

export async function getSociety(id: string) {
  const society = await prisma.society.findUnique({
    where: { id },
    include: {
      organisation: { select: { id: true, name: true, type: true, slug: true } },
      memberships: { where: { status: 'active' }, select: { userId: true, roleKey: true } }
    }
  })
  if (!society) throw new AppError(404, 'Society not found', 'NOT_FOUND')
  return society
}

export async function getSocietyByProjectId(projectId: number) {
  return prisma.society.findUnique({ where: { projectId } })
}

/**
 * Every society a user may open, with the source of that access spelled out.
 * Used by the workspace switcher and, later, by tenant resolution.
 */
export async function listSocietiesForUser(userId: string, isPlatformAdmin = false) {
  const societies = await prisma.society.findMany({
    orderBy: { name: 'asc' },
    include: {
      organisation: { select: { id: true, name: true, type: true } },
      project: { select: { id: true, name: true, projectCode: true, city: true } }
    }
  })
  if (isPlatformAdmin) {
    return societies.map((s) => ({
      ...s,
      access: 'platform_admin' as const,
      roleKey: 'super_admin'
    }))
  }

  const [societyMemberships, orgMemberships] = await Promise.all([
    prisma.societyMembership.findMany({
      where: { userId, status: 'active' },
      select: { societyId: true, roleKey: true }
    }),
    prisma.organisationMembership.findMany({
      where: { userId, status: 'active' },
      select: { organisationId: true, roleKey: true }
    })
  ])

  const direct = new Map(societyMemberships.map((m) => [m.societyId, m.roleKey]))
  // A management company reaches a society only while the relationship is live.
  const managedOrgs = orgMemberships.length
    ? await prisma.managementRelationship.findMany({
        where: {
          status: 'active',
          managementOrganisationId: { in: orgMemberships.map((m) => m.organisationId) }
        },
        select: { societyOrganisationId: true, managementOrganisationId: true }
      })
    : []
  const managed = new Map(
    managedOrgs.map((r) => [r.societyOrganisationId, r.managementOrganisationId])
  )

  const result: Array<Record<string, unknown>> = []
  for (const society of societies) {
    const directRole = direct.get(society.id)
    if (directRole) {
      result.push({ ...society, access: 'society_member', roleKey: directRole })
      continue
    }
    if (managed.has(society.organisationId)) {
      result.push({ ...society, access: 'managed', roleKey: 'portfolio_manager' })
      continue
    }
    const ownsOrg = orgMemberships.find((m) => m.organisationId === society.organisationId)
    if (ownsOrg) {
      result.push({ ...society, access: 'organisation_member', roleKey: ownsOrg.roleKey })
    }
  }
  return result
}

/** Server-side scope check used by every tenancy read/write. */
export async function assertSocietyAccess(
  userId: string,
  societyId: string,
  opts: { isPlatformAdmin?: boolean } = {}
) {
  if (opts.isPlatformAdmin) {
    const society = await prisma.society.findUnique({ where: { id: societyId } })
    if (!society) throw new AppError(404, 'Society not found', 'NOT_FOUND')
    return { society, access: 'platform_admin' as const, roleKey: 'super_admin' }
  }
  const access = await listSocietiesForUser(userId)
  const match = access.find((s) => (s as { id: string }).id === societyId) as
    | { roleKey: string; access: string }
    | undefined
  if (!match) throw new AppError(403, 'Access denied to this society', 'FORBIDDEN')
  const society = await prisma.society.findUnique({ where: { id: societyId } })
  if (!society) throw new AppError(404, 'Society not found', 'NOT_FOUND')
  return {
    society,
    access: match.access as 'society_member' | 'managed' | 'organisation_member',
    roleKey: match.roleKey
  }
}

// ── Memberships ────────────────────────────────────────────────────────────

export async function addOrganisationMember(input: {
  organisationId: string
  userId: string
  roleKey: string
  grantedById?: string | null
}) {
  assertRole(input.roleKey, ORG_ROLE_KEYS, 'Organisation role')
  const org = await prisma.organisation.findUnique({
    where: { id: input.organisationId },
    select: { id: true }
  })
  if (!org) throw new AppError(404, 'Organisation not found', 'NOT_FOUND')
  const membership = await prisma.organisationMembership.upsert({
    where: {
      organisationId_userId: { organisationId: input.organisationId, userId: input.userId }
    },
    update: { roleKey: input.roleKey, status: 'active' },
    create: {
      organisationId: input.organisationId,
      userId: input.userId,
      roleKey: input.roleKey,
      status: 'active'
    }
  })
  // Mirror the legacy grant: an organisation member administers its societies,
  // so the project-scoped routes must let them work in them.
  await mirrorOrganisationProjects(input.userId, input.organisationId)
  return membership
}

/**
 * I2 — reverse mirror. Removing a membership must close the legacy project
 * scope too, otherwise a removed member keeps reading the society's payments,
 * letters and units through the project-scoped routes.
 */
export async function removeSocietyMember(societyId: string, userId: string) {
  const membership = await prisma.societyMembership.findUnique({
    where: { societyId_userId: { societyId, userId } }
  })
  if (!membership) throw new AppError(404, 'Membership not found', 'NOT_FOUND')
  await prisma.societyMembership.update({
    where: { id: membership.id },
    data: { status: 'removed' }
  })
  const society = await prisma.society.findUnique({
    where: { id: societyId },
    select: { projectId: true }
  })
  if (society) {
    await prisma.userProjectAccess.deleteMany({ where: { userId, projectId: society.projectId } })
  }
  return membership
}

/** I2 — reverse mirror for organisation membership. */
export async function removeOrganisationMember(organisationId: string, userId: string) {
  const membership = await prisma.organisationMembership.findUnique({
    where: { organisationId_userId: { organisationId, userId } }
  })
  if (!membership) throw new AppError(404, 'Membership not found', 'NOT_FOUND')
  await prisma.organisationMembership.update({
    where: { id: membership.id },
    data: { status: 'removed' }
  })
  await revokeOrganisationProjects(userId, organisationId)
  return membership
}

/** Grant the legacy project scope for every society the organisation owns. */
async function mirrorOrganisationProjects(userId: string, organisationId: string): Promise<void> {
  const societies = await prisma.society.findMany({
    where: { organisationId },
    select: { id: true, projectId: true }
  })
  for (const society of societies) {
    await prisma.userProjectAccess.upsert({
      where: { userId_projectId: { userId, projectId: society.projectId } },
      update: {},
      create: { userId, projectId: society.projectId }
    })
    // The society-level membership is the record the tenant model reads, so a
    // grant without a membership would never pass the scope check.
    await prisma.societyMembership.upsert({
      where: { societyId_userId: { societyId: society.id, userId } },
      update: { status: 'active' },
      create: {
        societyId: society.id,
        userId,
        roleKey: 'society_admin',
        status: 'active'
      }
    })
  }
}

/**
 * Revoke the legacy project scope of an organisation's societies, unless the
 * user still holds a direct membership in that society.
 */
async function revokeOrganisationProjects(userId: string, organisationId: string): Promise<void> {
  const societies = await prisma.society.findMany({
    where: { organisationId },
    select: { id: true, projectId: true }
  })
  for (const society of societies) {
    const direct = await prisma.societyMembership.findUnique({
      where: { societyId_userId: { societyId: society.id, userId } },
      select: { status: true }
    })
    if (direct?.status === 'active') continue
    await prisma.userProjectAccess.deleteMany({ where: { userId, projectId: society.projectId } })
  }
}

export async function addSocietyMember(input: {
  societyId: string
  userId: string
  roleKey: string
  grantedById?: string | null
}) {
  assertRole(input.roleKey, SOCIETY_ROLE_KEYS, 'Society role')
  const society = await prisma.society.findUnique({
    where: { id: input.societyId },
    select: { id: true, projectId: true }
  })
  if (!society) throw new AppError(404, 'Society not found', 'NOT_FOUND')
  const membership = await prisma.societyMembership.upsert({
    where: { societyId_userId: { societyId: input.societyId, userId: input.userId } },
    update: { roleKey: input.roleKey, status: 'active' },
    create: {
      societyId: input.societyId,
      userId: input.userId,
      roleKey: input.roleKey,
      status: 'active',
      grantedById: input.grantedById ?? null
    }
  })
  // Mirror the legacy grant so the project-scoped routes honour the new member.
  await prisma.userProjectAccess.upsert({
    where: { userId_projectId: { userId: input.userId, projectId: society.projectId } },
    update: {},
    create: { userId: input.userId, projectId: society.projectId }
  })
  return membership
}

/** Dual write: keep user_project_access and society_memberships in step. */
export async function mirrorProjectAccess(
  tx: Pick<typeof prisma, 'society' | 'societyMembership'>,
  userId: string,
  projectIds: number[],
  grantedById?: string | null
) {
  for (const projectId of projectIds) {
    const society = await tx.society.findUnique({ where: { projectId }, select: { id: true } })
    if (!society) continue
    await tx.societyMembership.upsert({
      where: { societyId_userId: { societyId: society.id, userId } },
      update: { status: 'active' },
      create: {
        societyId: society.id,
        userId,
        roleKey: 'society_admin',
        status: 'active',
        grantedById: grantedById ?? null
      }
    })
  }
}

/**
 * Remove a society's tenancy boundary when its project is deleted.
 *
 * Manager links are references to organisations that are about to disappear, so
 * they are cleared first (they are RESTRICTed, deliberately, to stop a society
 * organisation being deleted while it is still managed). Everything that hangs
 * off the society — memberships, invitations, receipt counters — cascades.
 */
export async function removeSocietyBoundary(
  tx: {
    society: {
      findUnique: (a: unknown) => Promise<{ id: string; organisationId: string } | null>
      delete: (a: unknown) => Promise<unknown>
    }
    managementRelationship: { deleteMany: (a: unknown) => Promise<unknown> }
    organisation: { delete: (a: unknown) => Promise<unknown> }
  },
  projectId: number
) {
  const society = await tx.society.findUnique({
    where: { projectId },
    select: { id: true, organisationId: true }
  })
  if (!society) return null
  await tx.managementRelationship.deleteMany({
    where: {
      OR: [
        { managementOrganisationId: society.organisationId },
        { societyOrganisationId: society.organisationId }
      ]
    }
  })
  await tx.society.delete({ where: { id: society.id } })
  await tx.organisation.delete({ where: { id: society.organisationId } })
  return society
}

// ── Management relationships ───────────────────────────────────────────────

export async function inviteManagementCompany(input: {
  managementOrganisationId: string
  societyOrganisationId: string
  createdById?: string | null
}) {
  const [management, societyOrg] = await Promise.all([
    prisma.organisation.findUnique({
      where: { id: input.managementOrganisationId },
      select: { id: true, type: true }
    }),
    prisma.organisation.findUnique({
      where: { id: input.societyOrganisationId },
      select: { id: true, type: true }
    })
  ])
  if (!management) throw new AppError(404, 'Management organisation not found', 'NOT_FOUND')
  if (!societyOrg) throw new AppError(404, 'Society organisation not found', 'NOT_FOUND')
  if (management.type !== 'MANAGEMENT_COMPANY') {
    throw new AppError(
      400,
      'The managing organisation must be a MANAGEMENT_COMPANY',
      'VALIDATION_ERROR'
    )
  }
  if (societyOrg.type !== 'INDIVIDUAL_SOCIETY') {
    throw new AppError(400, 'Only a society organisation can be managed', 'VALIDATION_ERROR')
  }
  if (management.id === societyOrg.id) {
    throw new AppError(400, 'An organisation cannot manage itself', 'VALIDATION_ERROR')
  }
  return prisma.managementRelationship.upsert({
    where: {
      managementOrganisationId_societyOrganisationId: {
        managementOrganisationId: input.managementOrganisationId,
        societyOrganisationId: input.societyOrganisationId
      }
    },
    update: { status: 'invited', endedAt: null },
    create: {
      managementOrganisationId: input.managementOrganisationId,
      societyOrganisationId: input.societyOrganisationId,
      status: 'invited',
      createdById: input.createdById ?? null
    }
  })
}

export async function setManagementRelationshipStatus(
  id: string,
  status: 'active' | 'suspended' | 'ended',
  actorId?: string | null
) {
  const rel = await prisma.managementRelationship.findUnique({ where: { id } })
  if (!rel) throw new AppError(404, 'Management relationship not found', 'NOT_FOUND')
  return prisma.$transaction(async (tx) => {
    const updated = await tx.managementRelationship.update({
      where: { id },
      data: {
        status,
        startsAt: status === 'active' && !rel.startsAt ? new Date() : rel.startsAt,
        endedAt: status === 'ended' ? new Date() : null
      }
    })
    await tx.auditLog.create({
      data: {
        userId: actorId ?? null,
        action: 'update',
        entity: 'management_relationship',
        entityId: id,
        details: {
          from: rel.status,
          to: status,
          // The society keeps its own financial identity throughout.
          societyOrganisationId: rel.societyOrganisationId,
          managementOrganisationId: rel.managementOrganisationId
        } as never
      }
    })
    return updated
  })
}

export async function listManagementRelationships(
  organisationId: string,
  direction: 'managed' | 'managing'
) {
  return prisma.managementRelationship.findMany({
    where:
      direction === 'managed'
        ? { societyOrganisationId: organisationId }
        : { managementOrganisationId: organisationId },
    orderBy: { createdAt: 'desc' },
    include: {
      managementOrganisation: { select: { id: true, name: true } },
      societyOrganisation: {
        select: { id: true, name: true, ownedSociety: { select: { id: true, projectId: true } } }
      }
    }
  })
}

// ── Invitations (invite-only onboarding) ───────────────────────────────────

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function createInvitation(input: {
  organisationId?: string | null
  societyId?: string | null
  email: string
  roleKey: string
  invitedById?: string | null
  ttlMs?: number
}) {
  const email = (input.email ?? '').trim().toLowerCase()
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new AppError(400, 'A valid email address is required', 'VALIDATION_ERROR')
  }
  const targets = [input.organisationId ?? null, input.societyId ?? null].filter(Boolean)
  if (targets.length !== 1) {
    throw new AppError(
      400,
      'An invitation targets exactly one organisation or society',
      'VALIDATION_ERROR'
    )
  }
  if (input.societyId) assertRole(input.roleKey, SOCIETY_ROLE_KEYS, 'Society role')
  else assertRole(input.roleKey, ORG_ROLE_KEYS, 'Organisation role')

  if (input.societyId) {
    const society = await prisma.society.findUnique({
      where: { id: input.societyId },
      select: { id: true }
    })
    if (!society) throw new AppError(404, 'Society not found', 'NOT_FOUND')
    const pending = await prisma.invitation.findFirst({
      where: {
        societyId: input.societyId,
        email,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() }
      },
      select: { id: true }
    })
    if (pending)
      throw new AppError(409, 'An invitation is already pending for this address', 'CONFLICT')
  }

  const token = randomBytes(32).toString('hex')
  const invitation = await prisma.invitation.create({
    data: {
      organisationId: input.organisationId ?? null,
      societyId: input.societyId ?? null,
      email,
      roleKey: input.roleKey,
      tokenHash: hashInvitationToken(token),
      invitedById: input.invitedById ?? null,
      expiresAt: new Date(Date.now() + (input.ttlMs ?? INVITATION_TTL_MS))
    },
    select: { id: true, email: true, roleKey: true, expiresAt: true }
  })
  // The raw token is returned once and never stored in clear text.
  return { ...invitation, token }
}

export async function acceptInvitation(token: string, userId: string) {
  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) }
  })
  if (!invitation) throw new AppError(404, 'Invitation not found', 'NOT_FOUND')
  if (invitation.acceptedAt) throw new AppError(409, 'Invitation already accepted', 'CONFLICT')
  if (invitation.revokedAt) throw new AppError(409, 'Invitation has been revoked', 'CONFLICT')
  if (invitation.expiresAt.getTime() < Date.now())
    throw new AppError(410, 'Invitation has expired', 'EXPIRED')

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true }
  })
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND')
  if (user.email.toLowerCase() !== invitation.email) {
    throw new AppError(403, 'Invitation was issued to a different email address', 'FORBIDDEN')
  }

  return prisma.$transaction(async (tx) => {
    if (invitation.societyId) {
      await tx.societyMembership.upsert({
        where: { societyId_userId: { societyId: invitation.societyId, userId } },
        update: { roleKey: invitation.roleKey, status: 'active' },
        create: {
          societyId: invitation.societyId,
          userId,
          roleKey: invitation.roleKey,
          status: 'active',
          grantedById: invitation.invitedById ?? null
        }
      })
    } else if (invitation.organisationId) {
      await tx.organisationMembership.upsert({
        where: { organisationId_userId: { organisationId: invitation.organisationId, userId } },
        update: { roleKey: invitation.roleKey, status: 'active' },
        create: {
          organisationId: invitation.organisationId,
          userId,
          roleKey: invitation.roleKey,
          status: 'active'
        }
      })
    }
    return tx.invitation.update({
      where: { id: invitation.id },
      data: { acceptedAt: new Date(), acceptedUserId: userId }
    })
  })
}

export async function revokeInvitation(id: string) {
  const invitation = await prisma.invitation.findUnique({ where: { id } })
  if (!invitation) throw new AppError(404, 'Invitation not found', 'NOT_FOUND')
  if (invitation.acceptedAt)
    throw new AppError(409, 'Accepted invitations cannot be revoked', 'CONFLICT')
  // Revocation keeps the audit trail: the row is never deleted.
  return prisma.invitation.update({ where: { id }, data: { revokedAt: new Date() } })
}

export async function listPendingInvitations(scope: {
  organisationId?: string
  societyId?: string
}) {
  return prisma.invitation.findMany({
    where: {
      ...(scope.societyId ? { societyId: scope.societyId } : {}),
      ...(scope.organisationId ? { organisationId: scope.organisationId } : {}),
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() }
    },
    select: { id: true, email: true, roleKey: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' }
  })
}
