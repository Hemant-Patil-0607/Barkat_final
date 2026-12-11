import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { provisionSocietyForProject, removeSocietyBoundary } from './tenancyService'

function formatProjectCode(n: number): string {
  return `PRJ-${String(n).padStart(3, '0')}`
}

type ProjectCodeClient = {
  project: {
    findUnique: (args: unknown) => Promise<{ projectCode: string | null } | null>
    findMany: (args: unknown) => Promise<Array<{ projectCode: string | null }>>
    update: (args: unknown) => Promise<unknown>
  }
}

async function ensureProjectCode(projectId: number, client: ProjectCodeClient = prisma as unknown as ProjectCodeClient): Promise<void> {
  const project = await client.project.findUnique({ where: { id: projectId }, select: { projectCode: true } })
  if (project?.projectCode) return

  const all = await client.project.findMany({ select: { projectCode: true } })
  const used = new Set(all.map((p) => p.projectCode).filter(Boolean) as string[])
  let next = 1
  for (const code of used) {
    const m = code.match(/^PRJ-(\d+)$/)
    if (m) next = Math.max(next, parseInt(m[1], 10) + 1)
  }
  let candidate = formatProjectCode(next)
  while (used.has(candidate)) candidate = formatProjectCode(++next)
  await client.project.update({ where: { id: projectId }, data: { projectCode: candidate } })
}

export async function listProjects(projectIds?: number[] | null) {
  const where = projectIds ? { id: { in: projectIds } } : undefined
  return prisma.project.findMany({ where, orderBy: { name: 'asc' } })
}

export async function getProjectById(id: number, projectIds?: number[] | null) {
  if (projectIds && !projectIds.includes(id)) throw new AppError(403, 'Access denied to this project', 'FORBIDDEN')
  const project = await prisma.project.findUnique({ where: { id } })
  if (!project) throw new AppError(404, 'Project not found', 'NOT_FOUND')
  return project
}

export async function createProject(data: Record<string, unknown>, actorId?: string | null) {
  if (!data.name || typeof data.name !== 'string' || !data.name.trim()) {
    throw new AppError(400, 'Project name is required', 'VALIDATION_ERROR')
  }
  // Creating a society and its owning organisation is one atomic act: a
  // project must never exist outside a tenancy boundary.
  const projectId = await prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        name: (data.name as string).trim(),
        location: (data.location as string) || null,
        totalUnits: data.total_units != null ? Number(data.total_units) : null,
        address: (data.address as string) || null,
        city: (data.city as string) || null,
        state: (data.state as string) || null,
        pincode: (data.pincode as string) || null,
        status: (data.status as string) || 'Active',
        accountName: (data.account_name as string) || null,
        bankName: (data.bank_name as string) || null,
        accountNo: (data.account_no as string) || null,
        ifscCode: (data.ifsc_code as string) || null,
        branch: (data.branch as string) || null,
        branchAddress: (data.branch_address as string) || null,
        qrCodePath: (data.qr_code_path as string) || null,
        templateType: (data.template_type as string) || 'standard',
        paymentModes: (data.payment_modes as string) || null,
        contactEmail: (data.contact_email as string) || null,
        contactPhone: (data.contact_phone as string) || null,
        importProfileKey: (data.import_profile_key as string) || null,
      },
    })
    await ensureProjectCode(project.id, tx as unknown as ProjectCodeClient)
    await provisionSocietyForProject(tx, project.id, { createdById: actorId ?? null })
    return project.id
  })
  return prisma.project.findUnique({ where: { id: projectId } })
}

export async function updateProject(id: number, data: Record<string, unknown>) {
  const allowed = ['name', 'location', 'total_units', 'address', 'city', 'state', 'pincode', 'status',
    'account_name', 'bank_name', 'account_no', 'ifsc_code', 'branch', 'branch_address',
    'qr_code_path', 'template_type', 'payment_modes', 'contact_email', 'contact_phone',
    'registration_no', 'import_profile_key']
  const mapped: Record<string, unknown> = {}
  const fieldMap: Record<string, string> = {
    total_units: 'totalUnits', account_name: 'accountName', bank_name: 'bankName',
    account_no: 'accountNo', ifsc_code: 'ifscCode', branch_address: 'branchAddress',
    qr_code_path: 'qrCodePath', template_type: 'templateType', payment_modes: 'paymentModes',
    contact_email: 'contactEmail', contact_phone: 'contactPhone', registration_no: 'registrationNo',
    import_profile_key: 'importProfileKey', project_code: 'projectCode',
  }
  for (const key of allowed) {
    if (data[key] !== undefined) {
      mapped[fieldMap[key] ?? key] = data[key]
    }
  }
  if (data.project_code !== undefined) mapped.projectCode = data.project_code
  return prisma.project.update({ where: { id }, data: mapped as never })
}

export async function deleteProject(id: number) {
  // Removing a society removes its tenancy boundary, including the owning
  // organisation, so no orphan organisation is left behind.
  await prisma.$transaction(async (tx) => {
    await removeSocietyBoundary(tx as never, id)
    await tx.project.delete({ where: { id } })
  })
}

export async function getSectorConfigs(projectId: number) {
  return prisma.projectSectorPaymentConfig.findMany({ where: { projectId }, orderBy: { sectorCode: 'asc' } })
}

export async function saveSectorConfigs(projectId: number, configs: Record<string, unknown>[]) {
  await prisma.$transaction(async (tx) => {
    await tx.projectSectorPaymentConfig.deleteMany({ where: { projectId } })
    for (const c of configs) {
      await tx.projectSectorPaymentConfig.create({
        data: {
          projectId,
          sectorCode: String(c.sector_code ?? c.sectorCode ?? '').toUpperCase().trim(),
          accountName: String(c.account_name ?? c.accountName ?? '') || null,
          bankName: String(c.bank_name ?? c.bankName ?? '') || null,
          accountNo: String(c.account_no ?? c.accountNo ?? '') || null,
          ifscCode: String(c.ifsc_code ?? c.ifscCode ?? '') || null,
          branch: String(c.branch ?? '') || null,
          qrCodePath: String(c.qr_code_path ?? c.qrCodePath ?? '') || null,
          letterheadPath: String(c.letterhead_path ?? c.letterheadPath ?? '') || null,
        },
      })
    }
  })
}

export async function getChargesConfig(projectId: number) {
  const config = await prisma.projectChargesConfig.findUnique({ where: { projectId } })
  if (config) return config
  return {
    projectId,
    naTaxRatePerSqft: 0,
    solarContribution: 0,
    cableCharges: 0,
    penaltyPercentage: 0,
    penaltyLabel: 'Penalty',
    earlyPaymentDiscountPercentage: 0,
  }
}

export async function saveChargesConfig(data: Record<string, unknown>) {
  const projectId = Number(data.project_id ?? data.projectId)
  if (!projectId) throw new AppError(400, 'project_id is required', 'VALIDATION_ERROR')
  return prisma.projectChargesConfig.upsert({
    where: { projectId },
    update: {
      naTaxRatePerSqft: Number(data.na_tax_rate_per_sqft ?? data.naTaxRatePerSqft ?? 0),
      solarContribution: Number(data.solar_contribution ?? data.solarContribution ?? 0),
      cableCharges: Number(data.cable_charges ?? data.cableCharges ?? 0),
      penaltyPercentage: Number(data.penalty_percentage ?? data.penaltyPercentage ?? 0),
      penaltyLabel: String(data.penalty_label ?? data.penaltyLabel ?? 'Penalty'),
      earlyPaymentDiscountPercentage: Number(data.early_payment_discount_percentage ?? data.earlyPaymentDiscountPercentage ?? 0),
    },
    create: {
      projectId,
      naTaxRatePerSqft: Number(data.na_tax_rate_per_sqft ?? data.naTaxRatePerSqft ?? 0),
      solarContribution: Number(data.solar_contribution ?? data.solarContribution ?? 0),
      cableCharges: Number(data.cable_charges ?? data.cableCharges ?? 0),
      penaltyPercentage: Number(data.penalty_percentage ?? data.penaltyPercentage ?? 0),
      penaltyLabel: String(data.penalty_label ?? data.penaltyLabel ?? 'Penalty'),
      earlyPaymentDiscountPercentage: Number(data.early_payment_discount_percentage ?? data.earlyPaymentDiscountPercentage ?? 0),
    },
  })
}

export async function getDashboardStats(
  projectIds?: number[] | null,
  filters?: { financialYear?: string; unitType?: string; status?: string }
) {
  const projectWhere: Record<string, unknown> = projectIds ? { id: { in: projectIds } } : {}
  if (filters?.status) projectWhere.status = filters.status
  const projects = await prisma.project.count({ where: projectWhere })

  const unitWhere: Record<string, unknown> = {}
  if (projectIds) unitWhere.projectId = { in: projectIds }
  if (filters?.unitType) unitWhere.unitType = filters.unitType
  if (filters?.status) unitWhere.project = { status: filters.status }
  const units = await prisma.unit.count({ where: unitWhere })

  const letterWhere: Record<string, unknown> = {}
  if (projectIds) letterWhere.projectId = { in: projectIds }
  if (filters?.financialYear) letterWhere.financialYear = filters.financialYear
  if (filters?.unitType) letterWhere.unit = { unitType: filters.unitType }
  if (filters?.status) letterWhere.project = { status: filters.status }
  const letters = await prisma.maintenanceLetter.findMany({
    where: letterWhere as never,
    select: { finalAmount: true, isPaid: true },
  })

  const paymentWhere: Record<string, unknown> = {}
  if (projectIds) paymentWhere.projectId = { in: projectIds }
  if (filters?.financialYear) paymentWhere.financialYear = filters.financialYear
  if (filters?.unitType) paymentWhere.unit = { unitType: filters.unitType }
  if (filters?.status) paymentWhere.project = { status: filters.status }
  const payments = await prisma.payment.findMany({
    where: paymentWhere as never,
    select: { paymentAmount: true },
  })

  const totalBilled = letters.reduce((s, l) => s + Number(l.finalAmount), 0)
  const totalCollected = payments.reduce((s, p) => s + Number(p.paymentAmount), 0)
  const collectedThisYear = totalCollected
  const pendingUnits = letters.filter((l) => !l.isPaid).length

  return { projects, units, pendingUnits, collectedThisYear, totalBilled, totalOutstanding: totalBilled - totalCollected }
}

export async function getSetupSummary(
  projectId: number,
  financialYear?: string,
  projectIds?: number[] | null
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } })
  if (!project) throw new AppError(404, 'Project not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')

  const unitCount = await prisma.unit.count({ where: { projectId } })

  const unitsWithoutSectorCode = await prisma.unit.count({
    where: { projectId, OR: [{ sectorCode: null }, { sectorCode: '' }] },
  })

  const sectorRows = await prisma.unit.findMany({
    where: { projectId, sectorCode: { not: null } },
    distinct: ['sectorCode'],
    select: { sectorCode: true },
  })
  const sectorCodes = [...new Set(sectorRows.map((r) => r.sectorCode).filter(Boolean) as string[])].sort()

  const unitTypeRows = await prisma.unit.findMany({
    where: { projectId },
    distinct: ['unitType'],
    select: { unitType: true },
  })
  const unitTypes = [...new Set(unitTypeRows.map((r) => r.unitType).filter(Boolean) as string[])].sort()

  const sectorConfigs = await prisma.projectSectorPaymentConfig.findMany({ where: { projectId } })

  const configuredSectorCodes = sectorConfigs
    .filter((sc) => {
      return !!sc.sectorCode && (
        (!!sc.accountName && !!sc.bankName && !!sc.accountNo && !!sc.ifscCode) || !!sc.qrCodePath
      )
    })
    .map((sc) => sc.sectorCode)
    .filter(Boolean)

  const sectorsWithBankDetails = sectorConfigs.filter((sc) => {
    return !!sc.sectorCode && !!sc.accountName && !!sc.bankName && !!sc.accountNo && !!sc.ifscCode
  })

  const sectorsWithQr = new Set(
    sectorConfigs.filter((sc) => !!sc.qrCodePath).map((sc) => sc.sectorCode)
  )

  const hasDefaultPaymentDetails =
    !!project.accountName && !!project.bankName && !!project.accountNo && !!project.ifscCode

  const allSectorsConfigured = sectorCodes.length > 0 &&
    sectorCodes.every((sc) => sectorsWithBankDetails.some((swb) => swb.sectorCode === sc) || hasDefaultPaymentDetails)

  const sectorsMissingCorePaymentConfig = sectorCodes.filter(
    (sc) => !sectorsWithBankDetails.some((swb) => swb.sectorCode === sc) && !hasDefaultPaymentDetails
  )

  const isBankDetailsReady = unitCount > 0 && unitsWithoutSectorCode === 0 && sectorCodes.length > 0 && allSectorsConfigured
  const hasDefaultQr = !!project.qrCodePath

  const sectorsWithoutQrCoverage = sectorCodes.filter(
    (sc) => !hasDefaultQr && !sectorsWithQr.has(sc)
  )

  const rateYears = await prisma.maintenanceRate.findMany({
    where: { projectId },
    distinct: ['financialYear'],
    orderBy: { financialYear: 'desc' },
    select: { financialYear: true },
  })
  const rateYearsList = rateYears.map((r) => r.financialYear)

  const targetFY = financialYear || rateYearsList[0] || ''
  const hasRateForTargetFY = targetFY ? rateYearsList.includes(targetFY) : false

  let missingRateUnitTypes: string[] = []
  if (targetFY) {
    const rateTypes = await prisma.maintenanceRate.findMany({
      where: { projectId, financialYear: targetFY },
      distinct: ['unitType'],
      select: { unitType: true },
    })
    const rateTypeSet = new Set(rateTypes.map((r) => r.unitType))
    const coversAllUnits = rateTypeSet.has('All')
    missingRateUnitTypes = coversAllUnits
      ? []
      : unitTypes.filter((ut) => ut !== 'All' && !rateTypeSet.has(ut))
  }

  const blockers: string[] = []
  const warnings: string[] = []

  if (unitCount === 0) blockers.push('Import units before generating maintenance letters.')
  if (unitCount > 0 && unitsWithoutSectorCode > 0) blockers.push('Assign a sector code to every unit before generating maintenance letters.')
  if (!hasRateForTargetFY) {
    blockers.push(`Add maintenance rates for FY ${targetFY}.`)
  } else if (missingRateUnitTypes.length > 0) {
    blockers.push(`Add FY ${targetFY} rates for unit types: ${missingRateUnitTypes.join(', ')}.`)
  }
  if (!isBankDetailsReady) {
    if (sectorCodes.length === 0 && unitCount > 0 && unitsWithoutSectorCode === 0) {
      blockers.push('Detected units are missing sector grouping. Add sector codes to units first.')
    } else if (sectorsMissingCorePaymentConfig.length > 0) {
      blockers.push(`Complete sector bank details for: ${sectorsMissingCorePaymentConfig.join(', ')}.`)
    }
  }

  if (!project.importProfileKey) warnings.push('Import profile is not selected. Excel parsing may be inconsistent.')
  if (!project.templateType) warnings.push('Template type is not selected. Standard maintenance letter layout will be used.')
  if (hasDefaultPaymentDetails && sectorsMissingCorePaymentConfig.length > 0) {
    warnings.push('Some sectors will use the project default bank details because individual sector bank details are not configured yet.')
  }
  if (sectorsWithoutQrCoverage.length > 0) {
    warnings.push(`QR/barcode image is missing for: ${sectorsWithoutQrCoverage.join(', ')}. Letters will generate without a scannable code for those sectors.`)
  }

  return {
    project_id: projectId,
    project_name: project.name,
    template_type: project.templateType,
    import_profile_key: project.importProfileKey,
    unit_count: unitCount,
    sector_codes: sectorCodes,
    configured_sector_codes: configuredSectorCodes,
    sectors_missing_core_payment_config: sectorsMissingCorePaymentConfig,
    sectors_without_qr_coverage: sectorsWithoutQrCoverage,
    unit_types: unitTypes,
    rate_years: rateYearsList,
    has_default_payment_details: hasDefaultPaymentDetails,
    has_default_qr: hasDefaultQr,
    has_rate_for_financial_year: hasRateForTargetFY,
    missing_rate_unit_types: missingRateUnitTypes,
    blockers,
    warnings,
    ready_for_letters: blockers.length === 0,
  }
}

export async function getSetupSummaries(projectIds?: number[] | null, financialYear?: string) {
  const where = projectIds ? { id: { in: projectIds } } : undefined
  const projects = await prisma.project.findMany({ where, orderBy: { name: 'asc' } })
  const results = []
  for (const p of projects) {
    results.push(await getSetupSummary(p.id, financialYear, projectIds))
  }
  return results
}
