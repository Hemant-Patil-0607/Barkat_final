/**
 * Database Adapter Interface
 *
 * Abstracts database operations so services depend on this interface,
 * not on a specific driver. Two implementations:
 *  - PrismaAdapter  → PostgreSQL (Supabase) — production / online mode
 *  - (future) SqliteAdapter → better-sqlite3 — Electron offline mode
 */

// ---------------------------------------------------------------------------
// Generic row type helpers
// ---------------------------------------------------------------------------

export type QueryParams = unknown[]

// ---------------------------------------------------------------------------
// Adapter contract
// ---------------------------------------------------------------------------

export interface DatabaseAdapter {
  /** Execute SELECT returning all rows */
  query<T>(sql: string, params?: QueryParams): Promise<T[]>

  /** Execute SELECT returning first row or undefined */
  get<T>(sql: string, params?: QueryParams): Promise<T | undefined>

  /** Execute INSERT / UPDATE / DELETE */
  run(sql: string, params?: QueryParams): Promise<{ changes: number; lastInsertRowid?: number }>

  /** Execute function inside a transaction (rollback on throw) */
  transaction<T>(fn: () => Promise<T>): Promise<T>

  /** Check if connection is alive */
  isConnected(): Promise<boolean>

  /** Close connection */
  disconnect(): Promise<void>
}

// ---------------------------------------------------------------------------
// Helper: normalize Prisma Decimal / BigInt for JSON serialization
// ---------------------------------------------------------------------------

export function serializeRow<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (v !== null && typeof v === 'object' && 'toString' in (v as object) && (v as { toString(): string }).toString !== Object.prototype.toString) {
      // Prisma Decimal
      const str = String(v)
      const num = Number(str)
      out[k] = Number.isFinite(num) ? num : str
    } else if (typeof v === 'bigint') {
      out[k] = Number(v)
    } else {
      out[k] = v
    }
  }
  return out as T
}
