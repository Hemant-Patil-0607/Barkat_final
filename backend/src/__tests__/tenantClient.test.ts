/**
 * I2b — the tenant-aware data client.
 *
 * The client is the enforcement point: a tenant-owned query cannot run without
 * a tenant scope, and a query that runs with a scope runs on a transaction
 * that carries the scope's GUCs, so PostgreSQL's row level security decides
 * what it may see.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>

function fakeClient() {
  const gucs: string[] = []
  const tx = {
    $executeRawUnsafe: jest.fn(async (sql: string) => {
      gucs.push(sql)
      return 1
    }),
    project: { findMany: jest.fn(async () => [{ id: 1 }]) },
    payment: { findMany: jest.fn(async () => []) },
    user: { findUnique: jest.fn(async () => ({ id: 'u1' })) },
    auditLog: { create: jest.fn(async () => ({ id: 'a1' })) },
  }
  const base = {
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    project: { findMany: jest.fn(async () => [{ id: 99 }]) },
    payment: { findMany: jest.fn(async () => [{ id: 98 }]) },
    user: { findUnique: jest.fn(async () => ({ id: 'direct' })) },
    auditLog: { create: jest.fn(async () => ({ id: 'direct-audit' })) },
  } as unknown as AnyRecord
  return { base: base as unknown as TenantClientBase, tx, gucs }
}

import { createTenantAwareClient, TenantContextMissingError, type TenantClientBase } from '../db/tenantPrisma'
import { currentScope, platformScope, runWithTenantScope, societyScope } from '../tenant/context'

const SCOPE = societyScope({ societyIds: ['s1'], projectIds: [1, 2] }, 'test', 'u1')

beforeEach(() => {
  jest.clearAllMocks()
})

describe('I2b — tenant-scoped models refuse to run without a scope', () => {
  it('refuses a tenant query when no scope is active', async () => {
    const { base } = fakeClient()
    const client = createTenantAwareClient(base)
    await expect(client.project.findMany({})).rejects.toThrow(TenantContextMissingError)
    expect(base.project.findMany).not.toHaveBeenCalled()
  })

  it('refuses raw SQL when no scope is active', async () => {
    const { base } = fakeClient()
    const client = createTenantAwareClient(base)
    await expect(client.$queryRawUnsafe('SELECT 1')).rejects.toThrow(TenantContextMissingError)
  })

  it('still allows platform models, because identity precedes any tenant', async () => {
    const { base } = fakeClient()
    const client = createTenantAwareClient(base)
    await expect(client.user.findUnique({ where: { id: 'u1' } })).resolves.toEqual({ id: 'direct' })
  })

  it('allows the audit log, which records platform-level actions', async () => {
    const { base } = fakeClient()
    const client = createTenantAwareClient(base)
    await expect(client.auditLog.create({ data: {} } as never)).resolves.toEqual({ id: 'direct-audit' })
  })
})

describe('I2b — a scoped query runs on a scoped transaction', () => {
  it('sets the scope GUCs before the query runs', async () => {
    const { base, tx, gucs } = fakeClient()
    const client = createTenantAwareClient(base)
    const rows = await runWithTenantScope(SCOPE, () => client.project.findMany({}))
    expect(rows).toEqual([{ id: 1 }])
    expect(gucs).toHaveLength(1)
    expect(gucs[0]).toContain("set_config('app.is_platform', 'off', true)")
    expect(gucs[0]).toContain("set_config('app.project_ids', '1,2', true)")
    expect(gucs[0]).toContain("set_config('app.society_ids', 's1', true)")
    expect(tx.project.findMany).toHaveBeenCalled()
    expect(base.project.findMany).not.toHaveBeenCalled()
  })

  it('binds a platform scope for the operator', async () => {
    const { base, gucs } = fakeClient()
    const client = createTenantAwareClient(base)
    await runWithTenantScope(platformScope('test', 'u1'), () => client.project.findMany({}))
    expect(gucs[0]).toContain("set_config('app.is_platform', 'on', true)")
  })
})

describe('I2b — a service transaction joins the scope', () => {
  it('runs the callback on the scoped transaction, not a new one', async () => {
    const { base, tx, gucs } = fakeClient()
    const client = createTenantAwareClient(base)
    const result = await runWithTenantScope(SCOPE, () =>
      client.$transaction(async (t: AnyRecord) => {
        await t.project.findMany({})
        return 'done'
      }),
    )
    expect(result).toBe('done')
    expect(base.$transaction).toHaveBeenCalledTimes(1)
    expect(gucs).toHaveLength(1)
    expect(tx.project.findMany).toHaveBeenCalled()
  })

  it('uses the ambient transaction for queries made inside it', async () => {
    const { base, tx } = fakeClient()
    const client = createTenantAwareClient(base)
    await runWithTenantScope(SCOPE, () =>
      client.$transaction(async () => {
        // A query written against the client inside a transaction must reuse
        // that transaction, not open a second one.
        await client.payment.findMany({})
      }),
    )
    expect(base.$transaction).toHaveBeenCalledTimes(1)
    expect(tx.payment.findMany).toHaveBeenCalled()
  })
})

describe('I2b — the scope is visible only to the work inside it', () => {
  it('exposes the scope inside and removes it afterwards', async () => {
    expect(currentScope()).toBeUndefined()
    await runWithTenantScope(SCOPE, async () => {
      expect(currentScope()?.projectIds).toEqual([1, 2])
    })
    expect(currentScope()).toBeUndefined()
  })

  it('refuses a silent switch to another tenant', async () => {
    await expect(
      runWithTenantScope(SCOPE, () =>
        runWithTenantScope(societyScope({ societyIds: ['s2'], projectIds: [9] }, 'test'), async () => 'never'),
      ),
    ).rejects.toThrow(/switched inside an active tenant scope/)
  })

  it('allows a deliberate switch', async () => {
    const other = societyScope({ societyIds: ['s2'], projectIds: [9] }, 'test')
    await expect(
      runWithTenantScope(SCOPE, () => runWithTenantScope(other, async () => currentScope()?.projectIds, { override: true })),
    ).resolves.toEqual([9])
  })
})
