import { PrismaClient } from '@prisma/client'
import { createTenantAwareClient, type TenantClientBase } from './tenantPrisma'

declare global {
  var __barkatPrisma: PrismaClient | undefined
}

function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error']
  })
}

/**
 * The raw client. Only the tenant-aware wrapper below should be used by
 * application code; the raw client is kept for connection management and for
 * the migrations tooling.
 */
export const basePrisma: PrismaClient = globalThis.__barkatPrisma ?? createPrismaClient()

if (process.env.NODE_ENV !== 'production') {
  globalThis.__barkatPrisma = basePrisma
}

/**
 * The application client.
 *
 * I2b: every query that runs while a tenant scope is active runs on a
 * transaction carrying the scope's GUCs, so PostgreSQL's row level security
 * decides which rows the query may see. A query that would touch tenant data
 * without a scope is refused instead of running unscoped.
 */
export const prisma: PrismaClient = createTenantAwareClient(
  basePrisma as unknown as TenantClientBase
)

export async function connectDatabase(): Promise<void> {
  await basePrisma.$connect()
}

export async function disconnectDatabase(): Promise<void> {
  await basePrisma.$disconnect()
}
