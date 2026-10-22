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

// QAB-5: sensible application-level caps for direct API writes. Unicode
// (including emoji / Devanagari) remains valid; only control characters and
// unbounded lengths are rejected. SQL lookalikes in unit_number are not a
// security concern (Prisma parameterizes every query — verified in the QA
// report), so no character whitelist is imposed; the caps only reject clearly
// unreasonable input without over-restricting real society data.
const UNIT_NUMBER_MAX = 50
const OWNER_NAME_MAX = 200

function validateUnitField(value: string, field: string, max: number): string {
  if (value.length > max) throw new AppError(400, `${field} must be at most ${max} characters`, 'VALIDATION_ERROR')
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new AppError(400, `${field} contains invalid control characters`, 'VALIDATION_ERROR')
  return value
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

  // QAB-4: canonical business rule — owner name is REQUIRED, matching the UI
  // form (required rule) and the Excel import path ("owner name is required").
  // The previous silent "Unknown" default contradicted both flows.
  const unitNumber = String(data.unit_number ?? data.unitNumber ?? '').trim()
  if (!unitNumber) throw new AppError(400, 'unit_number is required', 'VALIDATION_ERROR')
  validateUnitField(unitNumber, 'unit_number', UNIT_NUMBER_MAX)

  const ownerName = String(data.owner_name ?? data.ownerName ?? '').trim()
  if (!ownerName) throw new AppError(400, 'owner_name is required', 'VALIDATION_ERROR')
  validateUnitField(ownerName, 'owner_name', OWNER_NAME_MAX)

  const unitContact = data.contact_number ?? data.contactNumber
  const area = Number(data.area_sqft ?? data.areaSqft)
  if (!area || area <= 0) throw new AppError(400, 'Valid area_sqft is required', 'VALIDATION_ERROR')

  return prisma.unit.create({
    data: {
      projectId,
      unitNumber,
      sectorCode: data.sector_code ? String(data.sector_code).toUpperCase().trim() : null,
      unitType: normalizeUnitType(data.unit_type as string),
      areaSqft: area as never,
      ownerName,
      contactNumber: unitContact !== undefined && unitContact !== null && unitContact !== '' ? String(unitContact) : null,
      email: (data.email as string) || null,
      billingAddress: ((data.billing_address ?? data.billingAddress) as string | undefined) || null,
      residentAddress: ((data.resident_address ?? data.residentAddress) as string | undefined) || null,
      penalty: (Number(data.penalty) || 0) as never,
      status: normalizeStatus(data.status as string),
    },
  })
}

export async function updateUnit(id: number, data: Record<string, unknown>, projectIds?: number[] | null) {
  const existing = await getUnitById(id, projectIds)
  const update: Record<string, unknown> = {}
  if (data.unit_number !== undefined || data.unitNumber !== undefined) {
    const unitNumber = String(data.unit_number ?? data.unitNumber ?? '').trim()
    if (!unitNumber) throw new AppError(400, 'unit_number is required', 'VALIDATION_ERROR')
    update.unitNumber = validateUnitField(unitNumber, 'unit_number', UNIT_NUMBER_MAX)
  }
  if (data.sector_code !== undefined) update.sectorCode = data.sector_code ? String(data.sector_code).toUpperCase().trim() : null
  if (data.unit_type !== undefined) update.unitType = normalizeUnitType(data.unit_type as string)
  if (data.area_sqft !== undefined || data.areaSqft !== undefined) {
    const area = Number(data.area_sqft ?? data.areaSqft)
    if (!area || area <= 0) throw new AppError(400, 'Valid area_sqft is required', 'VALIDATION_ERROR')
    update.areaSqft = area
  }
  if (data.owner_name !== undefined || data.ownerName !== undefined) {
    // QAB-4/5: same required + bounded validation as createUnit.
    const ownerName = String(data.owner_name ?? data.ownerName ?? '').trim()
    if (!ownerName) throw new AppError(400, 'owner_name cannot be blank', 'VALIDATION_ERROR')
    update.ownerName = validateUnitField(ownerName, 'owner_name', OWNER_NAME_MAX)
  }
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
