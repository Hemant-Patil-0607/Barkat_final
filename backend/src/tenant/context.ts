import { AsyncLocalStorage } from 'node:async_hooks'
import type { Prisma } from '@prisma/client'

/**
 * I2b — tenant context.
 *
 * A tenant scope says *which societies* the current work belongs to. It is held
 * per async call stack, so concurrent requests never share one.
 *
 * It is not just a label: every query that runs while a scope is active runs on
 * a transaction that carries the scope's GUCs, and PostgreSQL's row level
 * security policies read those GUCs. A query that runs without a scope cannot
 * touch tenant data at all — the data layer refuses it rather than quietly
 * returning another society's records.
 */

export type TenantKind = 'platform' | 'society'

export interface TenantScope {
  kind: TenantKind
  /** Societies the work may touch. Empty for a platform scope. */
  societyIds: string[]
  /** Projects the work may touch. Empty for a platform scope. */
  projectIds: number[]
  /** The authenticated user the work acts for. */
  userId?: string
  /** Why this scope exists — 'request' | 'worker' | 'public-link' | 'scope-resolution' | … */
  reason: string
}

export interface ScopeState {
  scope: TenantScope
  /** The transaction currently bound to the scope, when one is open. */
  tx?: Prisma.TransactionClient
}

export type TransactionClient = Prisma.TransactionClient

const storage = new AsyncLocalStorage<ScopeState>()

/** The scope of the work in flight, if any. */
export function currentScope(): TenantScope | undefined {
  return storage.getStore()?.scope
}

/** The transaction bound to the current scope, if any. */
export function tenantTransaction(): TransactionClient | undefined {
  return storage.getStore()?.tx
}

/**
 * Run fn as the given tenant.
 *
 * Nesting the *same* scope is allowed and simply continues. Nesting a
 * *different* scope is refused unless the caller says so explicitly: a silent
 * switch inside a scope is how a cross-tenant write gets shipped. The explicit
 * override is used where a public token must be resolved before the caller's
 * own scope is known.
 */
export async function runWithTenantScope<T>(
  scope: TenantScope,
  fn: () => Promise<T>,
  options: { override?: boolean } = {}
): Promise<T> {
  const existing = storage.getStore()
  if (existing) {
    if (!sameScope(existing.scope, scope)) {
      if (!options.override) {
        throw new Error(
          `Tenant context switched inside an active tenant scope (${describeScope(existing.scope)} -> ${describeScope(scope)}); ` +
            'run the other tenant as a separate top-level task, or pass { override: true } where the switch is deliberate'
        )
      }
      // A deliberate switch: the nested work runs under the new scope.
      return storage.run({ scope }, fn)
    }
    return fn()
  }
  return storage.run({ scope }, fn)
}

/** Run fn inside a scope that already has an open transaction. */
export function runInScope<T>(
  scope: TenantScope,
  tx: TransactionClient,
  fn: () => Promise<T>
): Promise<T> {
  return storage.run({ scope, tx }, fn)
}

function sameScope(a: TenantScope, b: TenantScope): boolean {
  return (
    a.kind === b.kind &&
    a.userId === b.userId &&
    a.societyIds.join(',') === b.societyIds.join(',') &&
    a.projectIds.join(',') === b.projectIds.join(',')
  )
}

function escapeLiteral(value: string): string {
  return value.replace(/'/g, "''")
}

/**
 * The GUC statement for a scope.
 *
 * One statement sets every signal the policies read, inside a single round
 * trip: whether this is platform work, which projects and societies are in
 * reach, and who is acting. `set_config(..., true)` is transaction-local, so
 * the values die with the transaction and cannot leak into the next request
 * that borrows the same pooled connection.
 */
export function tenantGucStatement(scope: TenantScope): string {
  const platform = scope.kind === 'platform' ? 'on' : 'off'
  const projects = scope.projectIds.join(',')
  const societies = scope.societyIds.join(',')
  return (
    `SELECT set_config('app.is_platform', '${platform}', true), ` +
    `set_config('app.project_ids', '${escapeLiteral(projects)}', true), ` +
    `set_config('app.society_ids', '${escapeLiteral(societies)}', true), ` +
    `set_config('app.user_id', '${escapeLiteral(scope.userId ?? '')}', true)`
  )
}

export function describeScope(scope: TenantScope): string {
  return scope.kind === 'platform'
    ? 'platform'
    : `societies:[${scope.societyIds.join(',')}] projects:[${scope.projectIds.join(',')}]`
}

/** A platform scope: the operator reaches every tenant. */
export function platformScope(reason: string, userId?: string): TenantScope {
  return { kind: 'platform', societyIds: [], projectIds: [], userId, reason }
}

/** A society scope: the work may touch exactly these societies and projects. */
export function societyScope(
  input: { societyIds: string[]; projectIds: number[] },
  reason: string,
  userId?: string
): TenantScope {
  return {
    kind: 'society',
    societyIds: input.societyIds,
    projectIds: input.projectIds,
    userId,
    reason
  }
}
