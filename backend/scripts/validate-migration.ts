/**
 * Validate SQLite → PostgreSQL migration.
 *
 * Compares row counts and financial totals between SQLite and PostgreSQL.
 *
 * Usage:
 *   DATABASE_URL="..." DIRECT_URL="..." npx tsx scripts/validate-migration.ts
 */

import * as path from 'path'
import * as fs from 'fs'

async function main(): Promise<void> {
  // Locate SQLite
  const candidates = [
    path.resolve(__dirname, '../../barkat.db'),
    path.resolve(__dirname, '../../src/barkat.db'),
    process.env.BARKAT_DB_PATH ?? '',
  ].filter(Boolean)

  let sqlitePath: string | null = null
  for (const p of candidates) {
    if (fs.existsSync(p)) { sqlitePath = p; break }
  }
  if (!sqlitePath) {
    console.error('SQLite file not found. Tried:', candidates)
    process.exit(1)
  }

  let Database: typeof import('better-sqlite3')
  try {
    const mod = await import('better-sqlite3')
    Database = (mod as unknown as { default: typeof import('better-sqlite3') }).default ?? (mod as unknown as typeof import('better-sqlite3'))
  } catch {
    console.error('better-sqlite3 not installed.')
    process.exit(1)
  }

  const sqlite = new (Database as unknown as new (p: string, o?: unknown) => import('better-sqlite3').Database)(sqlitePath, { readonly: true })
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient()

  const tables = [
    'projects', 'units', 'project_sector_payment_configs', 'project_addon_templates',
    'project_charges_config', 'maintenance_rates', 'maintenance_slabs',
    'maintenance_letters', 'add_ons', 'payments', 'receipts', 'excel_import_log', 'settings',
  ]

  let allOk = true

  console.log('=== Row Count Comparison ===')
  console.log(`${'Table'.padEnd(32)} ${'SQLite'.padStart(8)} ${'Postgres'.padStart(8)}  Status`)
  console.log('-'.repeat(60))

  for (const t of tables) {
    let sqliteCount = 0
    try {
      const row = sqlite.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number } | undefined
      sqliteCount = row?.c ?? 0
    } catch { /* table missing */ }

    let pgCount = 0
    try {
      const result = await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int as c FROM "${t}"`) as { c: number }[]
      pgCount = result[0]?.c ?? 0
    } catch { /* table missing */ }

    const ok = sqliteCount === pgCount
    if (!ok) allOk = false
    console.log(`${t.padEnd(32)} ${String(sqliteCount).padStart(8)} ${String(pgCount).padStart(8)}  ${ok ? 'OK' : 'MISMATCH'}`)
  }

  console.log('\n=== Financial Totals ===')

  // Letters total
  try {
    const sTotal = (sqlite.prepare('SELECT COALESCE(SUM(final_amount),0) as t FROM maintenance_letters').get() as { t: number }).t
    const pgRows = await prisma.$queryRawUnsafe('SELECT COALESCE(SUM(final_amount),0)::float as t FROM "maintenance_letters"') as { t: number }[]
    const pTotal = pgRows[0]?.t ?? 0
    const ok = Math.abs(sTotal - pTotal) < 0.01
    if (!ok) allOk = false
    console.log(`  Letters  final_amount  SQLite=${sTotal}  PG=${pTotal}  ${ok ? 'OK' : 'MISMATCH'}`)
  } catch (e) { console.log('  Letters total check failed:', e) }

  // Payments total
  try {
    const sTotal = (sqlite.prepare('SELECT COALESCE(SUM(payment_amount),0) as t FROM payments').get() as { t: number }).t
    const pgRows = await prisma.$queryRawUnsafe('SELECT COALESCE(SUM(payment_amount),0)::float as t FROM "payments"') as { t: number }[]
    const pTotal = pgRows[0]?.t ?? 0
    const ok = Math.abs(sTotal - pTotal) < 0.01
    if (!ok) allOk = false
    console.log(`  Payments payment_amount SQLite=${sTotal}  PG=${pTotal}  ${ok ? 'OK' : 'MISMATCH'}`)
  } catch (e) { console.log('  Payments total check failed:', e) }

  // Arrears total
  try {
    const sTotal = (sqlite.prepare('SELECT COALESCE(SUM(arrears),0) as t FROM maintenance_letters').get() as { t: number }).t
    const pgRows = await prisma.$queryRawUnsafe('SELECT COALESCE(SUM(arrears),0)::float as t FROM "maintenance_letters"') as { t: number }[]
    const pTotal = pgRows[0]?.t ?? 0
    const ok = Math.abs(sTotal - pTotal) < 0.01
    if (!ok) allOk = false
    console.log(`  Letters  arrears       SQLite=${sTotal}  PG=${pTotal}  ${ok ? 'OK' : 'MISMATCH'}`)
  } catch (e) { console.log('  Arrears total check failed:', e) }

  console.log(`\n=== Result: ${allOk ? 'ALL CHECKS PASSED' : 'MISMATCHES FOUND — review above'} ===`)

  ;(sqlite as unknown as { close(): void }).close()
  await prisma.$disconnect()
  process.exit(allOk ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
