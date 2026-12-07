/* CHG3-009 live-test setup (THROWAWAY, deleted after gate). */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const perms = await prisma.permission.findMany({
    where: { key: { in: ['units:write', 'letters:write', 'projects:write', 'payments:write'] } },
  })
  const role = await prisma.role.upsert({
    where: { name: 'importer_local_test' },
    update: { permissions: { set: perms.map((p) => ({ id: p.id })) } },
    create: { name: 'importer_local_test', displayName: 'Importer Local Test', permissions: { connect: perms.map((p) => ({ id: p.id })) } },
  })
  const passwordHash = await bcrypt.hash('Importer@123!', 10)
  await prisma.user.deleteMany({ where: { email: 'importer@local.test' } })
  await prisma.user.create({
    data: {
      email: 'importer@local.test', passwordHash, name: 'Importer',
      roles: { create: [{ roleId: role.id }] },
      projectAccess: { create: [{ projectId: 1011 }] },
    },
  })
  console.log(JSON.stringify({ importer: 'importer@local.test' }))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
