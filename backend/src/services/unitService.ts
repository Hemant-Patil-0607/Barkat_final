import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

function normalizeUnitType(t: string | undefined): string {
  const v = String(t ?? '').trim().toLowerCase()
  if (!v || v === 'flat' || v === 'bungalow' || v === 'bmf') return 'Bungalow'
  if (v === 'plot') return 'Plot'
  if (v === 'garden') return 'Garden'
  return 'Bungalow'
}

function normalizeStatus(s: string | undefined): string {
  const v = String(s ?? '').trim().toLowerCase()
  if (v === 'sold' || v === 'active') return 'Sold'
  if (v === 'unsold' || v === 'inactive') return 'Unsold'
  if (v === 'vacant') return 'Vacant'
  return 'Sold'
}

export async function listUnits(projectIds?: number[] | null, projectId?: number) {
  const where: Record<string, unknown> = {}
  // D19: an explicit projectId query must respect the caller's project scope
  // (same guard as getUnitById / excelService — previously bypassable).
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  }
  if (projectId) where.projectId = projectId
  else if (projectIds) where.projectId = { in: projectIds }
  return prisma.unit.findMany({ where: where as never, orderBy: [{ projectId: 'asc' }, { unitNumber: 'asc' }], include: { project: { select: { name: true } } } })
}

export async function getUnitById(id: number, projectIds?: number[] | null) {
  // D23: a non-finite :id (e.g. "null") reaching Prisma throws a validation
  // 500 — treat it as a plain missing record instead.
  if (!Number.isFinite(id)) throw new AppError(404, 'Unit not found', 'NOT_FOUND')
  const unit = await prisma.unit.findUnique({ where: { id } })
  if (!unit) throw new AppError(404, 'Unit not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(unit.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  return unit
}

export async function createUnit(data: Record<string, unknown>, projectIds?: number[] | null) {
  const projectId = Number(data.project_id ?? data.projectId)
  if (!projectId) throw new AppError(400, 'project_id is required', 'VALIDATION_ERROR')
  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  if (!data.unit_number && !data.unitNumber) throw new AppError(400, 'unit_number is required', 'VALIDATION_ERROR')

  const unitContact = data.contact_number ?? data.contactNumber
  const area = Number(data.area_sqft ?? data.areaSqft)
  if (!area || area <= 0) throw new AppError(400, 'Valid area_sqft is required', 'VALIDATION_ERROR')

  return prisma.unit.create({
    data: {
      projectId,
      unitNumber: String(data.unit_number ?? data.unitNumber).trim(),
      sectorCode: data.sector_code ? String(data.sector_code).toUpperCase().trim() : null,
      unitType: normalizeUnitType(data.unit_type as string),
      areaSqft: area as never,
      ownerName: String(data.owner_name ?? data.ownerName ?? 'Unknown').trim(),
      contactNumber: unitContact !== undefined && unitContact !== null && unitContact !== '' ? String(unitContact) : null,
      email: (data.email as string) || null,
      billingAddress: (data.billing_address ?? data.billingAddress as string) || null,
      residentAddress: (data.resident_address ?? data.residentAddress as string) || null,
      penalty: (Number(data.penalty) || 0) as never,
      status: normalizeStatus(data.status as string),
    },
  })
}

export async function updateUnit(id: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  const existing = await getUnitById(id, projectIds)
  const update: Record<string, unknown> = {}
  if (data.unit_number !== undefined || data.unitNumber !== undefined) update.unitNumber = String(data.unit_number ?? data.unitNumber).trim()
  if (data.sector_code !== undefined) update.sectorCode = data.sector_code ? String(data.sector_code).toUpperCase().trim() : null
  if (data.unit_type !== undefined) update.unitType = normalizeUnitType(data.unit_type as string)
  if (data.area_sqft !== undefined || data.areaSqft !== undefined) update.areaSqft = Number(data.area_sqft ?? data.areaSqft)
  if (data.owner_name !== undefined || data.ownerName !== undefined) update.ownerName = String(data.owner_name ?? data.ownerName).trim()
  if (data.contact_number !== undefined) update.contactNumber = data.contact_number ? String(data.contact_number) : null
  if (data.email !== undefined) update.email = data.email as string || null
  if (data.billing_address !== undefined) update.billingAddress = data.billing_address as string || null
  if (data.resident_address !== undefined) update.residentAddress = data.resident_address as string || null
  if (data.status !== undefined) update.status = normalizeStatus(data.status as string)
  if (data.project_id !== undefined) {
    const newPid = Number(data.project_id)
    if (projectIds && !projectIds.includes(newPid)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
    update.projectId = newPid
  }
  // Prevent moving unit to inaccessible project
  void existing
  return prisma.unit.update({ where: { id }, data: update as never })
}

export async function deleteUnit(id: number, projectIds?: number[] | null) {
  await getUnitById(id, projectIds)
  await prisma.unit.delete({ where: { id } })
}

export async function bulkDeleteUnits(ids: number[], projectIds?: number[] | null) {
  if (projectIds) {
    const units = await prisma.unit.findMany({ where: { id: { in: ids } }, select: { id: true, projectId: true } })
    for (const u of units) {
      if (!projectIds.includes(u.projectId)) throw new AppError(403, `Access denied to unit ${u.id}`, 'FORBIDDEN')
    }
  }
  await prisma.unit.deleteMany({ where: { id: { in: ids } } })
}
