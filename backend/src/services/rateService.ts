import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

export async function listRates(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = {}
  // D19: same explicit-projectId scope guard as unitService.
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied', 'FORBIDDEN')
  }
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }
  return prisma.maintenanceRate.findMany({ where: where as never, orderBy: { financialYear: 'desc' }, include: { slabs: true } })
}

export async function getRateById(id: number, projectIds?: number[] | null) {
  // D23: non-finite :id reaching Prisma throws a validation 500.
  if (!Number.isFinite(id)) throw new AppError(404, 'Rate not found', 'NOT_FOUND')
  const rate = await prisma.maintenanceRate.findUnique({ where: { id }, include: { slabs: true } })
  if (!rate) throw new AppError(404, 'Rate not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(rate.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return rate
}

export async function createRate(data: Record<string, unknown>, projectIds?: number[] | null) {
  const projectId = Number(data.project_id ?? data.projectId)
  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  const fy = String(data.financial_year ?? data.financialYear ?? '').trim()
  if (!fy) throw new AppError(400, 'financial_year is required', 'VALIDATION_ERROR')
  const ratePerSqft = Number(data.rate_per_sqft ?? data.ratePerSqft)
  if (!ratePerSqft || ratePerSqft <= 0) throw new AppError(400, 'Valid rate_per_sqft is required', 'VALIDATION_ERROR')
  const unitTypeRaw = (data.unit_type ?? data.unitType) as string | undefined
  const billingFrequencyRaw = (data.billing_frequency ?? data.billingFrequency) as string | undefined

  return prisma.maintenanceRate.create({
    data: {
      projectId,
      financialYear: fy,
      unitType: unitTypeRaw || 'Bungalow',
      ratePerSqft: ratePerSqft as never,
      gstPercent: (Number(data.gst_percent ?? data.gstPercent) || 0) as never,
      penaltyPercentage: data.penalty_percentage != null ? Number(data.penalty_percentage) as never : (data.penaltyPercentage != null ? Number(data.penaltyPercentage) as never : null),
      billingFrequency: billingFrequencyRaw || 'YEARLY',
    },
  })
}

export async function updateRate(id: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  await getRateById(id, projectIds)
  const update: Record<string, unknown> = {}
  if (data.rate_per_sqft !== undefined || data.ratePerSqft !== undefined) update.ratePerSqft = Number(data.rate_per_sqft ?? data.ratePerSqft)
  if (data.gst_percent !== undefined || data.gstPercent !== undefined) update.gstPercent = Number(data.gst_percent ?? data.gstPercent)
  if (data.penalty_percentage !== undefined) update.penaltyPercentage = data.penalty_percentage != null ? Number(data.penalty_percentage) : null
  if (data.unit_type !== undefined) update.unitType = data.unit_type as string
  if (data.financial_year !== undefined) update.financialYear = data.financial_year as string
  return prisma.maintenanceRate.update({ where: { id }, data: update as never })
}

export async function deleteRate(id: number, projectIds?: number[] | null) {
  await getRateById(id, projectIds)
  await prisma.maintenanceRate.delete({ where: { id } })
}

// Slabs — PRA-1 (readiness audit): every slab op must resolve the parent rate
// and enforce the caller's project scope before touching data.
export async function listSlabs(rateId: number, projectIds?: number[] | null) {
  await getRateById(rateId, projectIds)
  return prisma.maintenanceSlab.findMany({ where: { rateId }, orderBy: { dueDate: 'asc' } })
}

export async function addSlab(rateId: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  await getRateById(rateId, projectIds)
  return prisma.maintenanceSlab.create({
    data: {
      rateId,
      dueDate: new Date(data.due_date as string ?? data.dueDate as string),
      discountPercentage: Number(data.discount_percentage ?? data.discountPercentage ?? 0) as never,
      isEarlyPayment: Boolean(data.is_early_payment ?? data.isEarlyPayment),
    },
  })
}

export async function updateSlab(id: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  if (!Number.isFinite(id)) throw new AppError(404, 'Slab not found', 'NOT_FOUND')
  const slab = await prisma.maintenanceSlab.findUnique({ where: { id } })
  if (!slab) throw new AppError(404, 'Slab not found', 'NOT_FOUND')
  await getRateById(slab.rateId, projectIds)
  const update: Record<string, unknown> = {}
  if (data.due_date !== undefined || data.dueDate !== undefined) update.dueDate = new Date(data.due_date as string ?? data.dueDate as string)
  if (data.discount_percentage !== undefined || data.discountPercentage !== undefined) update.discountPercentage = Number(data.discount_percentage ?? data.discountPercentage)
  if (data.is_early_payment !== undefined || data.isEarlyPayment !== undefined) update.isEarlyPayment = Boolean(data.is_early_payment ?? data.isEarlyPayment)
  return prisma.maintenanceSlab.update({ where: { id }, data: update as never })
}

export async function deleteSlab(id: number, projectIds?: number[] | null) {
  if (!Number.isFinite(id)) throw new AppError(404, 'Slab not found', 'NOT_FOUND')
  const slab = await prisma.maintenanceSlab.findUnique({ where: { id } })
  if (!slab) throw new AppError(404, 'Slab not found', 'NOT_FOUND')
  await getRateById(slab.rateId, projectIds)
  await prisma.maintenanceSlab.delete({ where: { id } })
}
