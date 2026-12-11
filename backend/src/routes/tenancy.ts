import { Router } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/auth'
import { validateBody } from '../middleware/validate'
import { AppError } from '../middleware/error'
import { prisma } from '../db/prisma'
import * as tenancy from '../services/tenancyService'

/**
 * Tenancy API (I1).
 *
 * Every handler resolves scope on the server from the caller's memberships —
 * no client-supplied organisation or society id is ever trusted on its own.
 * Until the legacy project-scoped routes move onto tenant context (I2) these
 * endpoints are the only tenancy surface.
 */
const router = Router()
router.use(authenticate)

function isPlatformAdmin(req: { user?: { isPlatformAdmin?: boolean } }): boolean {
  return Boolean(req.user?.isPlatformAdmin)
}

async function assertOrgAdmin(
  userId: string,
  organisationId: string,
  platformAdmin: boolean,
  action = 'manage'
): Promise<void> {
  if (platformAdmin) return
  const membership = await prisma.organisationMembership.findUnique({
    where: { organisationId_userId: { organisationId, userId } },
    select: { roleKey: true, status: true }
  })
  const allowed =
    membership?.status === 'active' &&
    (membership.roleKey === 'organisation_owner' || membership.roleKey === 'organisation_admin')
  if (!allowed) throw new AppError(403, `You cannot ${action} this organisation`, 'FORBIDDEN')
}

/**
 * Manage a society: platform admin, an active society_admin membership, or an
 * admin of the society's owning organisation. A management company's staff are
 * deliberately absent from this list — operating a society is not owning it.
 */
async function assertSocietyAdmin(
  userId: string,
  societyId: string,
  platformAdmin: boolean
): Promise<void> {
  if (platformAdmin) return
  const society = await prisma.society.findUnique({
    where: { id: societyId },
    select: { organisationId: true }
  })
  if (!society) throw new AppError(404, 'Society not found', 'NOT_FOUND')

  const membership = await prisma.societyMembership.findUnique({
    where: { societyId_userId: { societyId, userId } },
    select: { roleKey: true, status: true }
  })
  if (membership?.status === 'active' && membership.roleKey === 'society_admin') return
  await assertOrgAdmin(userId, society.organisationId, false, 'manage this society')
}

async function audit(
  userId: string | undefined,
  action: string,
  entity: string,
  entityId: string,
  details: Record<string, unknown>
) {
  await prisma.auditLog.create({
    data: { userId: userId ?? null, action, entity, entityId, details: details as never }
  })
}

// ── Context: what this user may open ───────────────────────────────────────

router.get('/context', async (req, res, next) => {
  try {
    const user = req.user!
    const platformAdmin = isPlatformAdmin(req)
    const [organisations, societies] = await Promise.all([
      tenancy.listOrganisationsForUser(user.id, platformAdmin),
      tenancy.listSocietiesForUser(user.id, platformAdmin)
    ])
    res.json({
      platformAdmin,
      organisations,
      societies,
      // A management company portfolio is derived, never merged into the
      // societies' own books.
      managedOrganisations: organisations.filter((o) => o.type === 'MANAGEMENT_COMPANY')
    })
  } catch (e) {
    next(e)
  }
})

// ── Organisations ──────────────────────────────────────────────────────────

router.get('/organisations/:organisationId', async (req, res, next) => {
  try {
    const organisationId = String(req.params.organisationId)
    const platformAdmin = isPlatformAdmin(req)
    if (!platformAdmin) {
      const membership = await prisma.organisationMembership.findUnique({
        where: { organisationId_userId: { organisationId, userId: req.user!.id } },
        select: { status: true }
      })
      const owned = await prisma.society.count({
        where: { organisationId, memberships: { some: { userId: req.user!.id, status: 'active' } } }
      })
      if (membership?.status !== 'active' && owned === 0) {
        throw new AppError(403, 'Access denied to this organisation', 'FORBIDDEN')
      }
    }
    const organisation = await tenancy.getOrganisation(organisationId)
    const relationships = await tenancy.listManagementRelationships(organisationId, 'managed')
    res.json({ ...organisation, managementRelationships: relationships })
  } catch (e) {
    next(e)
  }
})

const createOrgSchema = z.object({
  name: z.string().min(1),
  type: z.enum(tenancy.ORG_TYPES),
  slug: z.string().optional()
})

router.post('/organisations', validateBody(createOrgSchema), async (req, res, next) => {
  try {
    // Only the platform may create organisations: registration is invite-only,
    // so a customer can never self-provision a tenant.
    if (!isPlatformAdmin(req)) {
      throw new AppError(403, 'Only platform administrators can create organisations', 'FORBIDDEN')
    }
    if (req.body.type === 'INDIVIDUAL_SOCIETY') {
      throw new AppError(
        400,
        'An individual society is created together with its society, not on its own',
        'VALIDATION_ERROR'
      )
    }
    const organisation = await tenancy.createOrganisation({
      ...req.body,
      createdById: req.user!.id
    })
    await audit(req.user!.id, 'create', 'organisation', organisation.id, {
      type: organisation.type
    })
    res.status(201).json(organisation)
  } catch (e) {
    next(e)
  }
})

// ── Management relationships ───────────────────────────────────────────────

const relationshipSchema = z.object({
  managementOrganisationId: z.string().uuid(),
  societyOrganisationId: z.string().uuid()
})

router.post(
  '/management-relationships',
  validateBody(relationshipSchema),
  async (req, res, next) => {
    try {
      const { managementOrganisationId, societyOrganisationId } = req.body
      // The society appoints its manager; a management company cannot appoint
      // itself over a society it does not own.
      await assertOrgAdmin(
        req.user!.id,
        societyOrganisationId,
        isPlatformAdmin(req),
        'appoint a manager for'
      )
      const relationship = await tenancy.inviteManagementCompany({
        ...req.body,
        createdById: req.user!.id
      })
      await audit(req.user!.id, 'create', 'management_relationship', relationship.id, {
        managementOrganisationId,
        societyOrganisationId
      })
      res.status(201).json(relationship)
    } catch (e) {
      next(e)
    }
  }
)

const statusSchema = z.object({ status: z.enum(['active', 'suspended', 'ended']) })

router.patch(
  '/management-relationships/:id',
  validateBody(statusSchema),
  async (req, res, next) => {
    try {
      const relationship = await prisma.managementRelationship.findUnique({
        where: { id: String(req.params.id) }
      })
      if (!relationship) throw new AppError(404, 'Management relationship not found', 'NOT_FOUND')
      const platformAdmin = isPlatformAdmin(req)
      if (!platformAdmin) {
        const [managing, owned] = await Promise.all([
          prisma.organisationMembership.findUnique({
            where: {
              organisationId_userId: {
                organisationId: relationship.managementOrganisationId,
                userId: req.user!.id
              }
            },
            select: { roleKey: true, status: true }
          }),
          assertOrgAdmin(
            req.user!.id,
            relationship.societyOrganisationId,
            false,
            'change the manager of this'
          )
            .then(() => true)
            .catch(() => false)
        ])
        const isManager =
          managing?.status === 'active' &&
          (managing.roleKey === 'organisation_owner' || managing.roleKey === 'organisation_admin')
        // Either side may end a relationship; only the society side activates it.
        if (req.body.status === 'active' && !owned && !isManager) {
          throw new AppError(403, 'Only the society can activate this relationship', 'FORBIDDEN')
        }
        if (!owned && !isManager)
          throw new AppError(403, 'Access denied to this relationship', 'FORBIDDEN')
      }
      const updated = await tenancy.setManagementRelationshipStatus(
        String(req.params.id),
        req.body.status,
        req.user!.id
      )
      res.json(updated)
    } catch (e) {
      next(e)
    }
  }
)

// ── Memberships ────────────────────────────────────────────────────────────

const orgMemberSchema = z.object({
  userId: z.string().min(1),
  roleKey: z.enum(tenancy.ORG_ROLE_KEYS)
})

router.post(
  '/organisations/:organisationId/members',
  validateBody(orgMemberSchema),
  async (req, res, next) => {
    try {
      const organisationId = String(req.params.organisationId)
      await assertOrgAdmin(req.user!.id, organisationId, isPlatformAdmin(req))
      const membership = await tenancy.addOrganisationMember({ organisationId, ...req.body })
      await audit(req.user!.id, 'create', 'organisation_membership', membership.id, {
        organisationId,
        userId: req.body.userId,
        roleKey: req.body.roleKey
      })
      res.status(201).json(membership)
    } catch (e) {
      next(e)
    }
  }
)

router.delete('/organisations/:organisationId/members/:userId', async (req, res, next) => {
  try {
    const organisationId = String(req.params.organisationId)
    const userId = String(req.params.userId)
    await assertOrgAdmin(req.user!.id, organisationId, isPlatformAdmin(req))
    const membership = await prisma.organisationMembership.findUnique({
      where: { organisationId_userId: { organisationId, userId } }
    })
    if (!membership) throw new AppError(404, 'Membership not found', 'NOT_FOUND')
    if (membership.roleKey === 'organisation_owner') {
      throw new AppError(409, 'The organisation owner cannot be removed', 'CONFLICT')
    }
    // I2: the service also revokes the legacy project scope, so the removed
    // member loses access to the project's data, not just the membership row.
    await tenancy.removeOrganisationMember(organisationId, userId)
    await audit(req.user!.id, 'delete', 'organisation_membership', membership.id, {
      organisationId,
      userId
    })
    res.json({ success: true })
  } catch (e) {
    next(e)
  }
})

const societyMemberSchema = z.object({
  userId: z.string().min(1),
  roleKey: z.enum(tenancy.SOCIETY_ROLE_KEYS)
})

router.post(
  '/societies/:societyId/members',
  validateBody(societyMemberSchema),
  async (req, res, next) => {
    try {
      const societyId = String(req.params.societyId)
      await assertSocietyAdmin(req.user!.id, societyId, isPlatformAdmin(req))
      const membership = await tenancy.addSocietyMember({
        societyId,
        ...req.body,
        grantedById: req.user!.id
      })
      await audit(req.user!.id, 'create', 'society_membership', membership.id, {
        societyId,
        userId: req.body.userId,
        roleKey: req.body.roleKey
      })
      res.status(201).json(membership)
    } catch (e) {
      next(e)
    }
  }
)

router.delete('/societies/:societyId/members/:userId', async (req, res, next) => {
  try {
    const societyId = String(req.params.societyId)
    const userId = String(req.params.userId)
    await assertSocietyAdmin(req.user!.id, societyId, isPlatformAdmin(req))
    const membership = await prisma.societyMembership.findUnique({
      where: { societyId_userId: { societyId, userId } }
    })
    if (!membership) throw new AppError(404, 'Membership not found', 'NOT_FOUND')
    // I2: the service also revokes the legacy project scope, so the removed
    // member loses access to the project's data, not just the membership row.
    await tenancy.removeSocietyMember(societyId, userId)
    await audit(req.user!.id, 'delete', 'society_membership', membership.id, { societyId, userId })
    res.json({ success: true })
  } catch (e) {
    next(e)
  }
})

// ── Societies ──────────────────────────────────────────────────────────────

router.get('/societies/:societyId', async (req, res, next) => {
  try {
    const societyId = String(req.params.societyId)
    const access = await tenancy.assertSocietyAccess(req.user!.id, societyId, {
      isPlatformAdmin: isPlatformAdmin(req)
    })
    res.json({ ...access.society, viewerAccess: access.access, viewerRole: access.roleKey })
  } catch (e) {
    next(e)
  }
})

// ── Invitations (invite-only onboarding) ───────────────────────────────────

const invitationSchema = z.object({
  organisationId: z.string().uuid().optional(),
  societyId: z.string().uuid().optional(),
  email: z.string().email(),
  roleKey: z.string().min(1)
})

router.post('/invitations', validateBody(invitationSchema), async (req, res, next) => {
  try {
    const { organisationId, societyId } = req.body
    if (societyId) await assertSocietyAdmin(req.user!.id, societyId, isPlatformAdmin(req))
    else if (organisationId)
      await assertOrgAdmin(req.user!.id, organisationId, isPlatformAdmin(req))
    const invitation = await tenancy.createInvitation({ ...req.body, invitedById: req.user!.id })
    await audit(req.user!.id, 'create', 'invitation', invitation.id, {
      email: invitation.email,
      roleKey: invitation.roleKey,
      organisationId,
      societyId
    })
    res.status(201).json(invitation)
  } catch (e) {
    next(e)
  }
})

router.get('/invitations', async (req, res, next) => {
  try {
    const organisationId = req.query.organisationId ? String(req.query.organisationId) : undefined
    const societyId = req.query.societyId ? String(req.query.societyId) : undefined
    if (!organisationId && !societyId)
      throw new AppError(400, 'organisationId or societyId is required', 'VALIDATION_ERROR')
    if (societyId) await assertSocietyAdmin(req.user!.id, societyId, isPlatformAdmin(req))
    else if (organisationId)
      await assertOrgAdmin(req.user!.id, organisationId, isPlatformAdmin(req))
    res.json(await tenancy.listPendingInvitations({ organisationId, societyId }))
  } catch (e) {
    next(e)
  }
})

router.delete('/invitations/:id', async (req, res, next) => {
  try {
    const invitation = await prisma.invitation.findUnique({ where: { id: String(req.params.id) } })
    if (!invitation) throw new AppError(404, 'Invitation not found', 'NOT_FOUND')
    const platformAdmin = isPlatformAdmin(req)
    if (invitation.societyId)
      await assertSocietyAdmin(req.user!.id, invitation.societyId, platformAdmin)
    else if (invitation.organisationId)
      await assertOrgAdmin(req.user!.id, invitation.organisationId, platformAdmin)
    await tenancy.revokeInvitation(invitation.id)
    await audit(req.user!.id, 'delete', 'invitation', invitation.id, { email: invitation.email })
    res.json({ success: true })
  } catch (e) {
    next(e)
  }
})

const acceptSchema = z.object({ token: z.string().min(16) })

router.post('/invitations/accept', validateBody(acceptSchema), async (req, res, next) => {
  try {
    const invitation = await tenancy.acceptInvitation(req.body.token, req.user!.id)
    await audit(req.user!.id, 'update', 'invitation', invitation.id, { accepted: true })
    res.json({ success: true, invitationId: invitation.id })
  } catch (e) {
    next(e)
  }
})

export default router
