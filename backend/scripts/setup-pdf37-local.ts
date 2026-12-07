/* CHG3-007 live-test setup (THROWAWAY, deleted after gate).
 * Creates viewer user (project 1011 only), discovers real test records,
 * creates one clearly-labeled TEST letter only if no bank-complete letter exists.
 * Prints one JSON line. Idempotent.
 */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const perms = await prisma.permission.findMany({ where: { key: { in: ['letters:read', 'payments:read'] } } })
  const viewerRole = await prisma.role.upsert({
    where: { name: 'viewer' },
    update: { permissions: { set: perms.map((p) => ({ id: p.id })) } },
    create: { name: 'viewer', displayName: 'Viewer', permissions: { connect: perms.map((p) => ({ id: p.id })) } },
  })
  const passwordHash = await bcrypt.hash('Viewer@123!', 10)
  await prisma.user.deleteMany({ where: { email: 'viewer@local.test' } })
  const viewer = await prisma.user.create({
    data: {
      email: 'viewer@local.test', passwordHash, name: 'Viewer',
      roles: { create: [{ roleId: viewerRole.id }] },
      projectAccess: { create: [{ projectId: 1011 }] },
    },
  })

  // Exporter: reports:export permission but project 1011 only (isolation probe)
  const expPerms = await prisma.permission.findMany({ where: { key: { in: ['reports:export'] } } })
  const expRole = await prisma.role.upsert({
    where: { name: 'exporter_local_test' },
    update: { permissions: { set: expPerms.map((p) => ({ id: p.id })) } },
    create: { name: 'exporter_local_test', displayName: 'Exporter Local Test', permissions: { connect: expPerms.map((p) => ({ id: p.id })) } },
  })
  await prisma.user.deleteMany({ where: { email: 'exporter@local.test' } })
  await prisma.user.create({
    data: {
      email: 'exporter@local.test', passwordHash, name: 'Exporter',
      roles: { create: [{ roleId: expRole.id }] },
      projectAccess: { create: [{ projectId: 1011 }] },
    },
  })

  const bankLetter = await prisma.maintenanceLetter.findFirst({
    where: {
      projectId: 1012,
      snapshotAccountName: { not: null }, snapshotAccountNo: { not: null },
      snapshotBankName: { not: null }, snapshotIfscCode: { not: null },
    },
    orderBy: { id: 'asc' },
  })
  const banklessLetter = await prisma.maintenanceLetter.findFirst({
    where: { projectId: 1012, OR: [{ snapshotAccountNo: null }, { snapshotBankName: null }] },
    orderBy: { id: 'asc' },
  })
  const payment = await prisma.payment.findFirst({ where: { projectId: 1012 }, orderBy: { id: 'asc' } })
  let testLetterId: number | null = null
  if (!bankLetter) {
    const unit = await prisma.unit.findFirst({ where: { projectId: 1012 }, orderBy: { id: 'asc' } })
    if (!unit) throw new Error('no unit in project 1012')
    const created = await prisma.maintenanceLetter.create({
      data: {
        projectId: 1012, unitId: unit.id, financialYear: '2099-00',
        baseAmount: 5000, arrears: 500, discountAmount: 250, finalAmount: 6250,
        snapshotDiscountPercentage: 5,
        snapshotAccountName: 'TEST Society Ac', snapshotBankName: 'TEST Bank',
        snapshotAccountNo: '999999', snapshotIfscCode: 'TEST0001',
        snapshotBranch: 'TEST Branch', snapshotBranchAddress: 'TEST Street',
        snapshotUsesSectorConfig: false, status: 'Generated',
      },
    })
    testLetterId = created.id
  }
  console.log(JSON.stringify({
    viewerId: viewer.id,
    bankLetterId: bankLetter?.id ?? testLetterId,
    bankLetterIsTestFixture: !bankLetter,
    banklessLetterId: banklessLetter?.id ?? null,
    paymentId: payment?.id ?? null,
  }))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
