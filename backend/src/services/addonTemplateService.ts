import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

export async function getProjectTemplates(projectId: number) {
  return prisma.projectAddonTemplate.findMany({
    where: { projectId },
    orderBy: [{ sortOrder: 'asc' }, { addonName: 'asc' }],
  })
}

export async function getEnabledTemplates(projectId: number) {
  return prisma.projectAddonTemplate.findMany({
    where: { projectId, isEnabled: true },
    orderBy: [{ sortOrder: 'asc' }, { addonName: 'asc' }],
  })
}

export async function createTemplate(data: {
  project_id: number
  addon_name: string
  addon_type: string
  amount: number
  is_enabled?: boolean
  sort_order?: number
}) {
  return prisma.projectAddonTemplate.create({
    data: {
      projectId: data.project_id,
      addonName: data.addon_name,
      addonType: data.addon_type,
      amount: data.amount as never,
      isEnabled: data.is_enabled ?? true,
      sortOrder: data.sort_order ?? 0,
    },
  })
}

export async function updateTemplate(id: number, data: Record<string, unknown>) {
  const existing = await prisma.projectAddonTemplate.findUnique({ where: { id } })
  if (!existing) throw new AppError(404, 'Addon template not found', 'NOT_FOUND')

  const update: Record<string, unknown> = {}
  if (data.addon_name !== undefined) update.addonName = data.addon_name
  if (data.addonType !== undefined || data.addon_type !== undefined) update.addonType = data.addon_type ?? data.addonType
  if (data.amount !== undefined) update.amount = data.amount
  if (data.is_enabled !== undefined) update.isEnabled = data.is_enabled
  if (data.sort_order !== undefined) update.sortOrder = data.sort_order

  return prisma.projectAddonTemplate.update({ where: { id }, data: update as never })
}

export async function deleteTemplate(id: number) {
  const existing = await prisma.projectAddonTemplate.findUnique({ where: { id } })
  if (!existing) throw new AppError(404, 'Addon template not found', 'NOT_FOUND')
  await prisma.projectAddonTemplate.delete({ where: { id } })
}

export async function reorderTemplates(templates: { id: number; sort_order: number }[]) {
  await prisma.$transaction(
    templates.map((t) =>
      prisma.projectAddonTemplate.update({
        where: { id: t.id },
        data: { sortOrder: t.sort_order },
      })
    )
  )
}

export async function initializeDefaultTemplates(projectId: number) {
  const existing = await getProjectTemplates(projectId)
  if (existing.length > 0) return true

  const defaults = [
    { addonName: 'N.A. Tax', addonType: 'rate_per_sqft', amount: 0, isEnabled: false, sortOrder: 1 },
    { addonName: 'Solar Contribution', addonType: 'fixed', amount: 0, isEnabled: false, sortOrder: 2 },
    { addonName: 'Cable Charges', addonType: 'fixed', amount: 0, isEnabled: false, sortOrder: 3 },
  ]

  await prisma.projectAddonTemplate.createMany({
    data: defaults.map((d) => ({ ...d, projectId, amount: d.amount as never })),
  })
  return true
}

export async function migrateFromChargesConfig(projectId: number) {
  const existing = await getProjectTemplates(projectId)
  if (existing.length > 0) return true

  const config = await prisma.projectChargesConfig.findUnique({ where: { projectId } })
  if (!config) return initializeDefaultTemplates(projectId)

  const templates = [
    { addonName: 'N.A. Tax', addonType: 'rate_per_sqft', amount: Number(config.naTaxRatePerSqft), isEnabled: Number(config.naTaxRatePerSqft) > 0, sortOrder: 1 },
    { addonName: 'Solar Contribution', addonType: 'fixed', amount: Number(config.solarContribution), isEnabled: Number(config.solarContribution) > 0, sortOrder: 2 },
    { addonName: 'Cable Charges', addonType: 'fixed', amount: Number(config.cableCharges), isEnabled: Number(config.cableCharges) > 0, sortOrder: 3 },
  ]

  await prisma.projectAddonTemplate.createMany({
    data: templates.map((t) => ({ ...t, projectId, amount: t.amount as never })),
  })
  return true
}
