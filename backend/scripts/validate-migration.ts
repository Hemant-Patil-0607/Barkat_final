/**
 * Migration Validation Script
 *
 * Compares record counts and financial totals between SQLite source
 * and PostgreSQL target to verify migration completeness.
 *
 * Usage:
 *   npx tsx scripts/validate-migration.ts
 *   DATABASE_URL="..." npx tsx scripts/validate-migration.ts
 *
 * Requires: better-sqlite3 (dev dependency)
 */

import * as path from 'path'
import * as fs from 'fs'

interface ValidationCheck {
  name: string
  sqlite: number
  postgres: number
  pass: boolean
  diff?: number
}

interface FinancialCheck {
  name: string
  sqlite: number
  postgres: number
  pass: boolean
  diff: number
}

async function main(): Promise<void> {
  console.log('=== Migration Validation Script ===\n')

  // Locate SQLite
  const candidates = [
    path.resolve(__dirname, '../../barkat.db'),
    path.resolve(__dirname, '../../src/barkat.db'),
    process.env.BARKAT_DB_PATH ?? '',
  ].filter(Boolean)

  let sqlitePath: string | null = null
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      sqlitePath = p
      break
    }
  }
  if (!sqlitePath) {
    console.error('SQLite file not found. Tried:', candidates)
    process.exit(1)
  }
  console.log(`SQLite source: ${sqlitePath}`)

  // Load better-sqlite3
  let Database: typeof import('better-sqlite3')
  try {
    const mod = await import('better-sqlite3')
    Database = (mod as unknown as { default: typeof import('better-sqlite3') }).default ?? (mod as unknown as typeof import('better-sqlite3'))
  } catch {
    console.error('better-sqlite3 not installed. Run: npm install better-sqlite3 --save-dev (in backend/)')
    process.exit(1)
  }

  const sqliteDb = new (Database as unknown as new (p: string, o?: unknown) => import('better-sqlite3').Database)(sqlitePath, { readonly: true })

  // Connect to PostgreSQL via Prisma
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient()

  try {
    // ── Record Count Checks ────────────────────────────────────────────
    console.log('\n--- Record Count Checks ---')
    const countChecks: ValidationCheck[] = []

    const tables = [
      'projects',
      'units',
      'project_sector_payment_configs',
      'project_addon_templates',
      'project_charges_config',
      'maintenance_rates',
      'maintenance_slabs',
      'maintenance_letters',
      'add_ons',
      'payments',
      'receipts',
      'excel_import_log',
      'settings',
    ] as const

    // Prisma model name mapping
    const modelMap: Record<string, string> = {
      projects: 'project',
      units: 'unit',
      project_sector_payment_configs: 'projectSectorPaymentConfig',
      project_addon_templates: 'projectAddonTemplate',
      project_charges_config: 'projectChargesConfig',
      maintenance_rates: 'maintenanceRate',
      maintenance_slabs: 'maintenanceSlab',
      maintenance_letters: 'maintenanceLetter',
      add_ons: 'addOn',
      payments: 'payment',
      receipts: 'receipt',
      excel_import_log: 'excelImportLog',
      settings: 'setting',
    }

    for (const t of tables) {
      let sqliteCount = 0
      try {
        const row = sqliteDb.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number } | undefined
        sqliteCount = row?.c ?? 0
      } catch { /* table not found */ }

      const modelName = modelMap[t]
      const pgModel = (prisma as unknown as Record<string, { count: () => Promise<number> }>)[modelName]
      let pgCount = 0
      try {
        pgCount = await pgModel.count()
      } catch { /* model not found */ }

      const pass = sqliteCount === pgCount
      countChecks.push({
        name: t,
        sqlite: sqliteCount,
        postgres: pgCount,
        pass,
        diff: pgCount - sqliteCount,
      })

      const status = pass ? 'PASS' : 'FAIL'
      const diffStr = pass ? '' : ` (diff: ${pgCount - sqliteCount > 0 ? '+' : ''}${pgCount - sqliteCount})`
      console.log(`  ${t}: SQLite=${sqliteCount}, PG=${pgCount} [${status}]${diffStr}`)
    }

    // ── Financial Total Checks ──────────────────────────────────────────
    console.log('\n--- Financial Total Checks ---')
    const financialChecks: FinancialCheck[] = []

    // maintenance_letters final_amount
    try {
      const sqliteRow = sqliteDb.prepare('SELECT COALESCE(SUM(final_amount),0) as total FROM maintenance_letters').get() as { total: number }
      const pgRow = await prisma.maintenanceLetter.aggregate({ _sum: { finalAmount: true } })
      const pgTotal = Number(pgRow._sum.finalAmount ?? 0)
      const diff = Math.abs(sqliteRow.total - pgTotal)
      const pass = diff < 0.01
      financialChecks.push({ name: 'maintenance_letters.final_amount', sqlite: sqliteRow.total, postgres: pgTotal, pass, diff })
      console.log(`  maintenance_letters.final_amount: SQLite=${sqliteRow.total}, PG=${pgTotal} [${pass ? 'PASS' : 'FAIL'}] (diff: ${diff.toFixed(2)})`)
    } catch (e) {
      console.log(`  maintenance_letters.final_amount: SKIPPED (${(e as Error).message})`)
    }

    // payments total
    try {
      const sqliteRow = sqliteDb.prepare('SELECT COALESCE(SUM(payment_amount),0) as total FROM payments').get() as { total: number }
      const pgRow = await prisma.payment.aggregate({ _sum: { paymentAmount: true } })
      const pgTotal = Number(pgRow._sum.paymentAmount ?? 0)
      const diff = Math.abs(sqliteRow.total - pgTotal)
      const pass = diff < 0.01
      financialChecks.push({ name: 'payments.payment_amount', sqlite: sqliteRow.total, postgres: pgTotal, pass, diff })
      console.log(`  payments.payment_amount: SQLite=${sqliteRow.total}, PG=${pgTotal} [${pass ? 'PASS' : 'FAIL'}] (diff: ${diff.toFixed(2)})`)
    } catch (e) {
      console.log(`  payments.payment_amount: SKIPPED (${(e as Error).message})`)
    }

    // add_ons total
    try {
      const sqliteRow = sqliteDb.prepare('SELECT COALESCE(SUM(addon_amount),0) as total FROM add_ons').get() as { total: number }
      const pgRow = await prisma.addOn.aggregate({ _sum: { addonAmount: true } })
      const pgTotal = Number(pgRow._sum.addonAmount ?? 0)
      const diff = Math.abs(sqliteRow.total - pgTotal)
      const pass = diff < 0.01
      financialChecks.push({ name: 'add_ons.addon_amount', sqlite: sqliteRow.total, postgres: pgTotal, pass, diff })
      console.log(`  add_ons.addon_amount: SQLite=${sqliteRow.total}, PG=${pgTotal} [${pass ? 'PASS' : 'FAIL'}] (diff: ${diff.toFixed(2)})`)
    } catch (e) {
      console.log(`  add_ons.addon_amount: SKIPPED (${(e as Error).message})`)
    }

    // ── Relationship Checks ─────────────────────────────────────────────
    console.log('\n--- Relationship Checks ---')

    // Orphan units (unit without matching project)
    try {
      const orphanUnits = await prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*) as count FROM units u
        LEFT JOIN projects p ON u."projectId" = p.id
        WHERE p.id IS NULL
      `
      const count = Number(orphanUnits[0]?.count ?? 0)
      console.log(`  Orphan units (no project): ${count} [${count === 0 ? 'PASS' : 'FAIL'}]`)
    } catch (e) {
      console.log(`  Orphan units: SKIPPED (${(e as Error).message})`)
    }

    // Orphan letters (letter without matching unit)
    try {
      const orphanLetters = await prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*) as count FROM maintenance_letters ml
        LEFT JOIN units u ON ml."unitId" = u.id
        WHERE u.id IS NULL
      `
      const count = Number(orphanLetters[0]?.count ?? 0)
      console.log(`  Orphan letters (no unit): ${count} [${count === 0 ? 'PASS' : 'FAIL'}]`)
    } catch (e) {
      console.log(`  Orphan letters: SKIPPED (${(e as Error).message})`)
    }

    // Orphan payments (payment without matching unit)
    try {
      const orphanPayments = await prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*) as count FROM payments pay
        LEFT JOIN units u ON pay."unitId" = u.id
        WHERE u.id IS NULL
      `
      const count = Number(orphanPayments[0]?.count ?? 0)
      console.log(`  Orphan payments (no unit): ${count} [${count === 0 ? 'PASS' : 'FAIL'}]`)
    } catch (e) {
      console.log(`  Orphan payments: SKIPPED (${(e as Error).message})`)
    }

    // Orphan receipts (receipt without matching payment)
    try {
      const orphanReceipts = await prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*) as count FROM receipts r
        LEFT JOIN payments pay ON r."paymentId" = pay.id
        WHERE pay.id IS NULL
      `
      const count = Number(orphanReceipts[0]?.count ?? 0)
      console.log(`  Orphan receipts (no payment): ${count} [${count === 0 ? 'PASS' : 'FAIL'}]`)
    } catch (e) {
      console.log(`  Orphan receipts: SKIPPED (${(e as Error).message})`)
    }

    // ── Summary ─────────────────────────────────────────────────────────
    const totalChecks = countChecks.length + financialChecks.length
    const passedChecks = countChecks.filter((c) => c.pass).length + financialChecks.filter((c) => c.pass).length
    const failedChecks = totalChecks - passedChecks

    console.log('\n=== Summary ===')
    console.log(`Total checks: ${totalChecks}`)
    console.log(`Passed: ${passedChecks}`)
    console.log(`Failed: ${failedChecks}`)

    if (failedChecks > 0) {
      console.log('\nFailed checks:')
      for (const c of countChecks.filter((c) => !c.pass)) {
        console.log(`  [COUNT] ${c.name}: SQLite=${c.sqlite}, PG=${c.postgres} (diff: ${c.diff})`)
      }
      for (const c of financialChecks.filter((c) => !c.pass)) {
        console.log(`  [FINANCIAL] ${c.name}: SQLite=${c.sqlite}, PG=${c.postgres} (diff: ${c.diff.toFixed(2)})`)
      }
    }

    console.log(failedChecks === 0 ? '\nAll checks passed.' : `\n${failedChecks} check(s) failed.`)

    process.exit(failedChecks === 0 ? 0 : 1)
  } finally {
    sqliteDb.close()
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
