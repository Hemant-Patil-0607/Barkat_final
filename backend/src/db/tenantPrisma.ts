import { Prisma, type PrismaClient } from '@prisma/client'
import {
  currentScope,
  runInScope,
  tenantGucStatement,
  tenantTransaction,
  type TenantScope,
  type TransactionClient
} from '../tenant/context'

/**
 * I2b — the tenant-aware data client.
 *
 * The application used to scope every query by hand: each service remembered
 * to add `projectId: { in: scope }`, and a single forgotten filter was a
 * cross-tenant read. This client removes the need to remember.
 *
 * Rules:
 *   1. While a tenant scope is active, every query runs on a transaction that
 *      carries the scope's GUCs, so PostgreSQL's row level security decides
 *      what the query may see — whatever WHERE clause the service wrote.
 *   2. Without a scope, tenant-owned data cannot be queried at all. The client
 *      refuses rather than quietly returning another society's records.
 *   3. A service-level `prisma.$transaction(...)` joins the scope's
 *      transaction, so multi-statement writes stay atomic and stay scoped.
 */

/** Models whose rows belong to a society or project. */
export const TENANT_MODELS: ReadonlySet<string> = new Set([
  'project',
  'society',
  'organisation',
  'organisationMembership',
  'societyMembership',
  'managementRelationship',
  'invitation',
  'receiptSequence',
  'unit',
  'payment',
  'receipt',
  'maintenanceLetter',
  'maintenanceRate',
  'maintenanceSlab',
  'addOn',
  'societyPaymentConfig',
  'projectSectorPaymentConfig',
  'projectAddonTemplate',
  'projectChargesConfig',
  'paymentLink',
  'fileAsset',
  'excelImportLog',
  'userProjectAccess',
  'whatsAppLog'
])

/**
 * Models that may be written without a tenant scope.
 *
 * The audit log records platform-level actions (a login, a user created) that
 * belong to no society, so it must be writable before any society is known.
 * Reads of it are still scoped by row level security.
 */
export const SCOPE_OPTIONAL_MODELS: ReadonlySet<string> = new Set(['auditLog'])

/** Models that are legitimately platform-wide (identity, RBAC, settings). */
export const PLATFORM_MODELS: ReadonlySet<string> = new Set([
  'user',
  'session',
  'role',
  'permission',
  'userRole',
  'passwordResetToken',
  'setting',
  'backupLog'
])

export class TenantContextMissingError extends Error {
  readonly code = 'TENANT_CONTEXT_MISSING'
  constructor(what: string) {
    super(
      `"${what}" is tenant-scoped and was accessed without a tenant context. ` +
        'Establish a tenant scope (runWithTenantScope) so PostgreSQL row level security can scope it - ' +
        "an unscoped read here would return another society's records."
    )
    this.name = 'TenantContextMissingError'
  }
}

/** Interactive transactions are short; the default 5s budget is too tight for reports. */
const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const

type AnyRecord = Record<string, unknown>

/**
 * The shape the wrapper needs from a Prisma client. Kept structural so the
 * wrapper can be exercised with a stub client in tests.
 */
export interface TenantClientBase {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $transaction: (...args: any[]) => any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any
}

/**
 * Run fn on a transaction that carries the scope's GUCs.
 *
 * The GUCs are set before fn runs, never after, so the very first statement of
 * the transaction is already scoped.
 */
async function runInTenantTransaction<T>(
  base: TenantClientBase,
  scope: TenantScope,
  fn: (tx: TransactionClient) => Promise<T>
): Promise<T> {
  // `.bind(base)`: Prisma's $transaction reads the client's own engine
  // configuration, so it must keep its receiver.
  const runTx = (
    base.$transaction as unknown as (
      fn: (tx: TransactionClient) => Promise<T>,
      options: typeof TX_OPTIONS
    ) => Promise<T>
  ).bind(base)
  return runTx(async (tx) => {
    await tx.$executeRawUnsafe(tenantGucStatement(scope))
    return fn(tx as TransactionClient)
  }, TX_OPTIONS)
}

/**
 * Wrap a client so that every query respects the tenant scope.
 *
 * The wrapper is deliberately thin: it decides *where* a query runs and
 * *whether it may run at all*, never what the query looks like. The row level
 * security policies decide the rows.
 */
export function createTenantAwareClient(base: TenantClientBase): PrismaClient {
  return new Proxy(base as unknown as PrismaClient, {
    get(target, prop, receiver) {
      if (typeof prop !== 'string') return Reflect.get(target, prop, receiver)

      if (prop === '$transaction') {
        return (...args: unknown[]) => runTenantTransaction(target, args)
      }

      if (prop.startsWith('$queryRaw') || prop.startsWith('$executeRaw')) {
        return (...args: unknown[]) => runRaw(target, prop, args)
      }

      if (prop === '$connect' || prop === '$disconnect' || prop === '$on' || prop === '$extends') {
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      }

      if (TENANT_MODELS.has(prop) || SCOPE_OPTIONAL_MODELS.has(prop) || PLATFORM_MODELS.has(prop)) {
        return modelProxy(target, prop)
      }

      return Reflect.get(target, prop, receiver)
    }
  })
}

function modelProxy(base: TenantClientBase, model: string): AnyRecord {
  return new Proxy(
    {},
    {
      get(_target, op: string | symbol) {
        if (typeof op !== 'string') return undefined
        return (args?: unknown) => runModelOperation(base, model, op, args)
      }
    }
  )
}

async function runModelOperation(
  base: TenantClientBase,
  model: string,
  op: string,
  args: unknown
): Promise<unknown> {
  const ambientTx = tenantTransaction()
  const scope = currentScope()

  // Inside an open transaction every query already runs on the scoped
  // connection — including the relation queries Prisma issues for `include`.
  if (ambientTx) {
    const delegate = (ambientTx as unknown as AnyRecord)[model] as AnyRecord
    const fn = delegate[op] as (...a: unknown[]) => unknown
    return fn.call(delegate, args)
  }

  if (!scope) {
    if (PLATFORM_MODELS.has(model) || SCOPE_OPTIONAL_MODELS.has(model)) {
      const delegate = (base as unknown as AnyRecord)[model] as AnyRecord
      const fn = delegate[op] as (...a: unknown[]) => unknown
      return fn.call(delegate, args)
    }
    throw new TenantContextMissingError(model)
  }

  // A scope is active: run the query on a scoped transaction so row level
  // security applies — including to the relation queries behind `include`.
  return runInTenantTransaction(base, scope, async (tx) => {
    const delegate = (tx as unknown as AnyRecord)[model] as AnyRecord
    const fn = delegate[op] as (...a: unknown[]) => unknown
    return fn.call(delegate, args)
  })
}

async function runTenantTransaction(base: TenantClientBase, args: unknown[]): Promise<unknown> {
  const [first, second] = args as [(tx: TransactionClient) => unknown, unknown?]
  // A caller may widen the transaction budget (a workbook import needs more
  // than the default); its options win over ours.
  const options =
    second && typeof second === 'object'
      ? { ...TX_OPTIONS, ...(second as Partial<typeof TX_OPTIONS>) }
      : TX_OPTIONS
  const ambientTx = tenantTransaction()
  const scope = currentScope()

  // Already inside a scoped transaction: join it, so the work stays atomic
  // and stays inside one tenant.
  if (ambientTx) {
    if (typeof first !== 'function') {
      return (base.$transaction as unknown as (...a: unknown[]) => unknown).bind(base)(...args)
    }
    return first(ambientTx)
  }

  // The array form is only used for platform-level work (password reset
  // tokens), which has no tenant scope to bind.
  if (Array.isArray(first) || typeof first !== 'function') {
    return (base.$transaction as unknown as (...a: unknown[]) => unknown).bind(base)(...args)
  }

  if (!scope) {
    // No scope: the transaction may only touch platform data. Wrap the
    // transaction client so a tenant query inside it is refused instead of
    // running unscoped.
    const guarded = createTenantAwareClient(base)
    const runTx = (
      base.$transaction as unknown as (
        fn: (tx: TransactionClient) => unknown,
        options: typeof TX_OPTIONS
      ) => Promise<unknown>
    ).bind(base)
    return runTx(async () => first(guarded), options)
  }

  const runTx = (
    base.$transaction as unknown as (
      fn: (tx: TransactionClient) => Promise<unknown>,
      options: typeof TX_OPTIONS
    ) => Promise<unknown>
  ).bind(base)
  return runTx(async (tx: TransactionClient) => {
    await tx.$executeRawUnsafe(tenantGucStatement(scope))
    return runInScope(scope, tx, async () => first(tx))
  }, options)
}

async function runRaw(base: TenantClientBase, prop: string, args: unknown[]): Promise<unknown> {
  const ambientTx = tenantTransaction()
  const scope = currentScope()

  if (ambientTx) {
    const fn = (ambientTx as unknown as AnyRecord)[prop] as (...a: unknown[]) => unknown
    return fn.apply(ambientTx, args)
  }

  if (!scope) {
    // Raw SQL is tenant data too: refuse it rather than run it unscoped.
    throw new TenantContextMissingError(prop)
  }

  return runInTenantTransaction(base, scope, async (tx) => {
    const fn = (tx as unknown as AnyRecord)[prop] as (...a: unknown[]) => unknown
    return fn.apply(tx, args)
  })
}

export { Prisma }
