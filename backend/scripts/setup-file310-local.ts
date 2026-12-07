/* CHG3-010 live-test setup (THROWAWAY, deleted after gate). */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const pick = async (keys: string[]) => prisma.permission.findMany({ where: { key: { in: keys } } })
  const mkRole = async (name: string, keys: string[]) => {
    const perms = await pick(keys)
    return prisma.role.upsert({
      where: { name },
      update: { permissions: { set: perms.map((p) => ({ id: p.id })) } },
      create: { name, displayName: name, permissions: { connect: perms.map((p) => ({ id: p.id })) } },
    })
  }
  const viewerRole = await mkRole('viewer310', ['letters:read', 'payments:read', 'projects:read'])
  const writerRole = await mkRole('writer310', ['projects:write', 'projects:read'])
  const passwordHash = await bcrypt.hash('Test@123!', 10)
  for (const [email, roleId, projectId] of [
    ['viewer310@local.test', viewerRole.id, 1011],
    ['writer310@local.test', writerRole.id, 1011],
  ] as const) {
    await prisma.user.deleteMany({ where: { email } })
    await prisma.user.create({
      data: {
        email, passwordHash, name: email.split('@')[0],
        roles: { create: [{ roleId }] },
        projectAccess: { create: [{ projectId }] },
      },
    })
  }
  console.log(JSON.stringify({ viewer: 'viewer310@local.test', writer: 'writer310@local.test' }))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
