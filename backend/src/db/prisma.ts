import { PrismaClient } from '@prisma/client'

declare global {
  // eslint-disable-next-line no-var
  var __barkatPrisma: PrismaClient | undefined
}

function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })
}

/**
 * Singleton PrismaClient.
 * Reuses the same instance across hot-reloads in development.
 */
export const prisma: PrismaClient = globalThis.__barkatPrisma ?? createPrismaClient()

if (process.env.NODE_ENV !== 'production') {
  globalThis.__barkatPrisma = prisma
}

export async function connectDatabase(): Promise<void> {
  await prisma.$connect()
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect()
}
