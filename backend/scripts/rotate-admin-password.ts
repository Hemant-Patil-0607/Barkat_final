/**
 * Administrative password rotation (credential-independent).
 *
 * Usage (never pass secrets on the command line — use the environment):
 *   ADMIN_EMAIL=admin@barkat.local ADMIN_NEW_PASSWORD='...' npm run admin:rotate-password
 *
 * Updates the bcrypt hash, revokes every active session and pending reset
 * token for that account, and prints only the account email — never the
 * password or hash. Intended for staging/production operator use when email
 * delivery is unavailable; a real email reset remains the preferred path.
 */
import { PrismaClient } from '@prisma/client'
import * as bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const email = (process.env.ADMIN_EMAIL ?? 'admin@barkat.local').trim().toLowerCase()
  const password = process.env.ADMIN_NEW_PASSWORD ?? ''
  if (password.length < 12) {
    throw new Error('ADMIN_NEW_PASSWORD must be at least 12 characters')
  }
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) throw new Error(`No account found for ${email}`)

  const passwordHash = await bcrypt.hash(password, 10)
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash, isActive: true } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
    prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
  ])
  console.log(`Password rotated for ${email}; all sessions and reset tokens revoked.`)
}

main()
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
