import { prisma } from '../db/prisma'
import { platformScope, runWithTenantScope, societyScope, type TenantScope } from './context'

/**
 * I2b — resolving a tenant scope for work that does not start with a session.
 *
 * Some flows are public or system-driven: a resident opening a payment link, a
 * provider webhook, a background worker. They have no caller's scope to
 * inherit, so the server resolves one from the record itself and then runs the
 * work inside it — the record's own society, and nothing else.
 */

/**
 * The scope of the society that owns a project.
 *
 * The lookup itself runs under an explicit platform scope: the scope of the
 * record is not known until it is read.
 */
export async function scopeForProject(projectId: number, reason: string): Promise<TenantScope> {
  return runWithTenantScope(
    platformScope(`${reason}-resolution`),
    async () => {
      const society = await prisma.society.findFirst({ where: { projectId }, select: { id: true } })
      return societyScope(
        { societyIds: society ? [society.id] : [], projectIds: [projectId] },
        reason
      )
    },
    { override: true }
  )
}

/** The scope of the society that owns a payment link, resolved by its token. */
export async function scopeForPaymentLinkToken(
  token: string,
  reason: string
): Promise<TenantScope> {
  return runWithTenantScope(
    platformScope(`${reason}-resolution`),
    async () => {
      const link = await prisma.paymentLink.findUnique({
        where: { token },
        select: { projectId: true }
      })
      if (!link) return societyScope({ societyIds: [], projectIds: [] }, reason)
      const society = await prisma.society.findFirst({
        where: { projectId: link.projectId },
        select: { id: true }
      })
      return societyScope(
        { societyIds: society ? [society.id] : [], projectIds: [link.projectId] },
        reason
      )
    },
    { override: true }
  )
}
