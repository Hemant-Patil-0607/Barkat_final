/**
 * Seed 2 societies × ~1500 units = 3000 units for staging isolation test.
 * Requires DATABASE_URL. Idempotent — skips if societies already exist.
 * Usage: DATABASE_URL="..." npx tsx scripts/seed-3000.ts
 */
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()

async function main(): Promise<void> {
  const societies = [
    { name: 'Barkat Society A', location: 'Pune A', projectCode: 'PRJ-901' },
    { name: 'Barkat Society B', location: 'Pune B', projectCode: 'PRJ-902' },
  ]

  const unitTypes = ['Bungalow', 'Plot', 'Garden'] as const

  for (const s of societies) {
    let project = await prisma.project.findFirst({ where: { projectCode: s.projectCode } })
    if (!project) {
      project = await prisma.project.create({ data: { name: s.name, location: s.location, projectCode: s.projectCode, status: 'Active' } })
      console.log(`Created project ${project.name} id=${project.id}`)
      // Rates for FY 2024-25 and 2025-26
      for (const fy of ['2024-25', '2025-26']) {
        for (const ut of unitTypes) {
          await prisma.maintenanceRate.create({ data: { projectId: project.id, financialYear: fy, unitType: ut, ratePerSqft: ut === 'Plot' ? 2.5 : 3.0 as never, gstPercent: 18 as never } })
        }
      }
    } else {
      console.log(`Project ${s.name} already exists id=${project.id}`)
    }

    const existingCount = await prisma.unit.count({ where: { projectId: project.id } })
    if (existingCount >= 1500) { console.log(`  ${existingCount} units already — skipping`); continue }

    const batchSize = 500
    for (let i = existingCount; i < 1500; i += batchSize) {
      const batch = Array.from({ length: Math.min(batchSize, 1500 - i) }, (_, j) => {
        const n = i + j + 1
        const sector = String.fromCharCode(65 + (n % 3)) // A,B,C
        return {
          projectId: project.id,
          unitNumber: `${sector}-${String(n).padStart(4, '0')}`,
          sectorCode: sector,
          unitType: unitTypes[n % 3],
          areaSqft: (800 + (n % 400)) as unknown as never,
          ownerName: `Owner ${n}`,
          status: 'Sold',
        }
      })
      await prisma.unit.createMany({ data: batch as never, skipDuplicates: true })
      console.log(`  Inserted ${batch.length} units (${i + batch.length}/1500)`)
    }
  }

  // Create isolation test users if not exist
  const bcrypt = await import('bcryptjs')
  const roles = await prisma.role.findMany({ where: { name: { in: ['manager', 'viewer'] } } })
  const roleMap = Object.fromEntries(roles.map((r) => [r.name, r.id]))
  const projects = await prisma.project.findMany({ where: { projectCode: { in: ['PRJ-901', 'PRJ-902'] } } })
  const projA = projects.find((p) => p.projectCode === 'PRJ-901')!
  const projB = projects.find((p) => p.projectCode === 'PRJ-902')!

  for (const [email, proj] of [['a@barkat.test', projA], ['b@barkat.test', projB]] as const) {
    const exists = await prisma.user.findUnique({ where: { email } })
    if (!exists) {
      const hash = await bcrypt.hash('Test@123', 10)
      const user = await prisma.user.create({ data: { email, passwordHash: hash, name: email.split('@')[0], isActive: true } })
      await prisma.userRole.create({ data: { userId: user.id, roleId: roleMap['manager'] } })
      await prisma.userProjectAccess.create({ data: { userId: user.id, projectId: proj.id } })
      console.log(`Created user ${email} -> ${proj.name}`)
    }
  }

  console.log('Seed 3000 done.')
}

main().catch((e) => { console.error(e); process.exit(1) }).finally(() => prisma.$disconnect())
