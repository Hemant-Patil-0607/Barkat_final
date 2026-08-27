import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

function formatProjectCode(n: number): string {
  return `PRJ-${String(n).padStart(3, '0')}`
}

async function ensureProjectCode(projectId: number): Promise<void> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { projectCode: true } })
  if (project?.projectCode) return

  const all = await prisma.project.findMany({ select: { projectCode: true } })
  const used = new Set(all.map((p) => p.projectCode).filter(Boolean) as string[])
  let next = 1
  for (const code of used) {
    const m = code.match(/^PRJ-(\d+)$/)
    if (m) next = Math.max(next, parseInt(m[1], 10) + 1)
  }
  let candidate = formatProjectCode(next)
  while (used.has(candidate)) candidate = formatProjectCode(++next)
  await prisma.project.update({ where: { id: projectId }, data: { projectCode: candidate } })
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

export async function createProject(data: Record<string, unknown>) {
  if (!data.name || typeof data.name !== 'string' || !data.name.trim()) {
    throw new AppError(400, 'Project name is required', 'VALIDATION_ERROR')
  }
  const project = await prisma.project.create({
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
  await ensureProjectCode(project.id)
  return prisma.project.findUnique({ where: { id: project.id } })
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
  await prisma.project.delete({ where: { id } })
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
          accountName: (c.account_name ?? c.accountName as string) || null,
          bankName: (c.bank_name ?? c.bankName as string) || null,
          accountNo: (c.account_no ?? c.accountNo as string) || null,
          ifscCode: (c.ifsc_code ?? c.ifscCode as string) || null,
          branch: (c.branch as string) || null,
          qrCodePath: (c.qr_code_path ?? c.qrCodePath as string) || null,
          letterheadPath: (c.letterhead_path ?? c.letterheadPath as string) || null,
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
      naTaxRatePerSqft: data.na_tax_rate_per_sqft ?? data.naTaxRatePerSqft ?? 0 as never,
      solarContribution: data.solar_contribution ?? data.solarContribution ?? 0 as never,
      cableCharges: data.cable_charges ?? data.cableCharges ?? 0 as never,
      penaltyPercentage: data.penalty_percentage ?? data.penaltyPercentage ?? 0 as never,
      penaltyLabel: (data.penalty_label ?? data.penaltyLabel as string) || 'Penalty',
      earlyPaymentDiscountPercentage: data.early_payment_discount_percentage ?? data.earlyPaymentDiscountPercentage ?? 0 as never,
    },
    create: {
      projectId,
      naTaxRatePerSqft: data.na_tax_rate_per_sqft ?? data.naTaxRatePerSqft ?? 0 as never,
      solarContribution: data.solar_contribution ?? data.solarContribution ?? 0 as never,
      cableCharges: data.cable_charges ?? data.cableCharges ?? 0 as never,
      penaltyPercentage: data.penalty_percentage ?? data.penaltyPercentage ?? 0 as never,
      penaltyLabel: (data.penalty_label ?? data.penaltyLabel as string) || 'Penalty',
      earlyPaymentDiscountPercentage: data.early_payment_discount_percentage ?? data.earlyPaymentDiscountPercentage ?? 0 as never,
    },
  })
}

export async function getDashboardStats(projectIds?: number[] | null) {
  const projectWhere = projectIds ? { id: { in: projectIds } } : undefined
  const projects = await prisma.project.count({ where: projectWhere })
  const units = await prisma.unit.count({ where: projectWhere ? { projectId: { in: projectIds! } } : undefined })
  const letters = await prisma.maintenanceLetter.findMany({
    where: projectIds ? { projectId: { in: projectIds } } : undefined,
    select: { finalAmount: true, isPaid: true },
  })
  const payments = await prisma.payment.findMany({
    where: projectIds ? { projectId: { in: projectIds } } : undefined,
    select: { paymentAmount: true },
  })
  const totalBilled = letters.reduce((s, l) => s + Number(l.finalAmount), 0)
  const totalCollected = payments.reduce((s, p) => s + Number(p.paymentAmount), 0)
  const pendingUnits = letters.filter((l) => !l.isPaid).length

  return { projects, units, pendingUnits, totalBilled, totalCollected, totalOutstanding: totalBilled - totalCollected }
}
