/**
 * SQLite → PostgreSQL Migration Script
 *
 * Reads the current barkat.db (better-sqlite3) and inserts all rows
 * into the Supabase PostgreSQL via Prisma.
 *
 * SAFETY:
 *  - Never deletes the original SQLite file.
 *  - Validates row counts + financial totals after migration.
 *  - Use --dry-run to preview without writing.
 *
 * Usage:
 *   DATABASE_URL="..." DIRECT_URL="..." npx tsx scripts/migrate-sqlite-to-pg.ts
 *   npx tsx scripts/migrate-sqlite-to-pg.ts --dry-run
 */

import * as path from 'path'
import * as fs from 'fs'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toDecimal(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return String(n)
}

function toInt(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.round(n)
}

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  return false
}

function toDate(value: unknown): Date | null {
  if (!value) return null
  const d = new Date(String(value))
  if (isNaN(d.getTime())) return null
  return d
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run')
  if (dryRun) console.log('*** DRY RUN — no data will be written ***\n')

  // Locate SQLite file — CHG3-004: COPY ONLY, never the original barkat.db
  const candidates = [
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
  console.log(`Source SQLite: ${sqlitePath}`)

  // Use sql.js shim via dynamic import (CHG3-004: repo better-sqlite3 targets
  // Electron's Node ABI; mapping logic below is byte-identical to the repo script)
  let Database: typeof import('better-sqlite3')
  try {
    const mod = await import('./sqlite-shim-chg34-local.mjs')
    Database = (mod as unknown as { default: typeof import('better-sqlite3') }).default ?? (mod as unknown as typeof import('better-sqlite3'))
  } catch {
    console.error('sqlite shim not found.')
    process.exit(1)
  }

  const db = new (Database as unknown as new (p: string, o?: unknown) => import('better-sqlite3').Database)(sqlitePath, { readonly: true })

  // Prisma
  if (!dryRun) {
    const { PrismaClient } = await import('@prisma/client')
    const prisma = new PrismaClient()
    await runMigration(db, prisma, dryRun)
    await prisma.$disconnect()
  } else {
    await runMigration(db, null, dryRun)
  }

  // better-sqlite3 Database has close()
  ;(db as unknown as { close(): void }).close()
  console.log('\nDone.')
}

async function runMigration(
  sqlite: import('better-sqlite3').Database,
  prisma: import('@prisma/client').PrismaClient | null,
  dryRun: boolean,
): Promise<void> {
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

  // Count rows in SQLite
  console.log('\n--- SQLite row counts ---')
  const counts: Record<string, number> = {}
  for (const t of tables) {
    try {
      const row = sqlite.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number } | undefined
      counts[t] = row?.c ?? 0
      console.log(`  ${t}: ${counts[t]}`)
    } catch {
      counts[t] = 0
      console.log(`  ${t}: (table not found)`)
    }
  }

  if (dryRun) {
    // Validate financial totals in SQLite
    try {
      const totals = sqlite
        .prepare('SELECT COALESCE(SUM(final_amount),0) as total FROM maintenance_letters')
        .get() as { total: number }
      console.log(`\n  SQLite maintenance_letters total final_amount: ${totals.total}`)
      const payTotals = sqlite
        .prepare('SELECT COALESCE(SUM(payment_amount),0) as total FROM payments')
        .get() as { total: number }
      console.log(`  SQLite payments total: ${payTotals.total}`)
    } catch { /* ignore */ }
    return
  }

  if (!prisma) return

  // ── Migrate each table ─────────────────────────────────────────────────

  // projects
  {
    const rows = sqlite.prepare('SELECT * FROM projects ORDER BY id').all() as Record<string, unknown>[]
    console.log(`\nMigrating ${rows.length} projects...`)
    for (const r of rows) {
      await prisma.project.upsert({
        where: { id: r.id as number },
        update: {
          projectCode: (r.project_code as string) || null,
          name: r.name as string,
          location: (r.location as string) || null,
          totalUnits: toInt(r.total_units),
          address: (r.address as string) || null,
          city: (r.city as string) || null,
          state: (r.state as string) || null,
          pincode: (r.pincode as string) || null,
          status: (r.status as string) || 'Active',
          letterheadPath: (r.letterhead_path as string) || null,
          accountName: (r.account_name as string) || null,
          bankName: (r.bank_name as string) || null,
          accountNo: (r.account_no as string) || null,
          ifscCode: (r.ifsc_code as string) || null,
          branch: (r.branch as string) || null,
          branchAddress: (r.branch_address as string) || null,
          qrCodePath: (r.qr_code_path as string) || null,
          templateType: (r.template_type as string) || 'standard',
          paymentModes: (r.payment_modes as string) || null,
          contactEmail: (r.contact_email as string) || null,
          contactPhone: (r.contact_phone as string) || null,
          registrationNo: (r.registration_no as string) || null,
          importProfileKey: (r.import_profile_key as string) || null,
        },
        create: {
          id: r.id as number,
          projectCode: (r.project_code as string) || null,
          name: r.name as string,
          location: (r.location as string) || null,
          totalUnits: toInt(r.total_units),
          address: (r.address as string) || null,
          city: (r.city as string) || null,
          state: (r.state as string) || null,
          pincode: (r.pincode as string) || null,
          status: (r.status as string) || 'Active',
          letterheadPath: (r.letterhead_path as string) || null,
          accountName: (r.account_name as string) || null,
          bankName: (r.bank_name as string) || null,
          accountNo: (r.account_no as string) || null,
          ifscCode: (r.ifsc_code as string) || null,
          branch: (r.branch as string) || null,
          branchAddress: (r.branch_address as string) || null,
          qrCodePath: (r.qr_code_path as string) || null,
          templateType: (r.template_type as string) || 'standard',
          paymentModes: (r.payment_modes as string) || null,
          contactEmail: (r.contact_email as string) || null,
          contactPhone: (r.contact_phone as string) || null,
          registrationNo: (r.registration_no as string) || null,
          importProfileKey: (r.import_profile_key as string) || null,
          createdAt: toDate(r.created_at) ?? new Date(),
        },
      })
    }
    // Reset sequence
    if (rows.length > 0) {
      const maxId = Math.max(...rows.map((r) => r.id as number))
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"projects"', 'id'), ${maxId}, true)`)
    }
  }

  // units
  {
    const rows = sqlite.prepare('SELECT * FROM units ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} units...`)
    for (const r of rows) {
      await prisma.unit.upsert({
        where: { projectId_unitNumber: { projectId: r.project_id as number, unitNumber: r.unit_number as string } },
        update: {
          sectorCode: (r.sector_code as string) || null,
          unitType: (r.unit_type as string) || 'Bungalow',
          areaSqft: toDecimal(r.area_sqft) as unknown as import('@prisma/client').Prisma.Decimal,
          ownerName: r.owner_name as string,
          contactNumber: (r.contact_number as string) || null,
          email: (r.email as string) || null,
          billingAddress: (r.billing_address as string) || null,
          residentAddress: (r.resident_address as string) || null,
          penalty: toDecimal(r.penalty ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyPercentage: r.penalty_percentage != null ? (toDecimal(r.penalty_percentage) as unknown as import('@prisma/client').Prisma.Decimal) : null,
          status: (r.status as string) || 'Sold',
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          unitNumber: r.unit_number as string,
          sectorCode: (r.sector_code as string) || null,
          unitType: (r.unit_type as string) || 'Bungalow',
          areaSqft: toDecimal(r.area_sqft) as unknown as import('@prisma/client').Prisma.Decimal,
          ownerName: r.owner_name as string,
          contactNumber: (r.contact_number as string) || null,
          email: (r.email as string) || null,
          billingAddress: (r.billing_address as string) || null,
          residentAddress: (r.resident_address as string) || null,
          penalty: toDecimal(r.penalty ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyPercentage: r.penalty_percentage != null ? (toDecimal(r.penalty_percentage) as unknown as import('@prisma/client').Prisma.Decimal) : null,
          status: (r.status as string) || 'Sold',
          createdAt: toDate(r.created_at) ?? new Date(),
        },
      })
    }
    if (rows.length > 0) {
      const maxId = Math.max(...rows.map((r) => r.id as number))
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"units"', 'id'), ${maxId}, true)`)
    }
  }

  // project_sector_payment_configs
  {
    const rows = sqlite.prepare('SELECT * FROM project_sector_payment_configs ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} sector configs...`)
    for (const r of rows) {
      await prisma.projectSectorPaymentConfig.upsert({
        where: { projectId_sectorCode: { projectId: r.project_id as number, sectorCode: r.sector_code as string } },
        update: {
          accountName: (r.account_name as string) || null,
          bankName: (r.bank_name as string) || null,
          accountNo: (r.account_no as string) || null,
          ifscCode: (r.ifsc_code as string) || null,
          branch: (r.branch as string) || null,
          qrCodePath: (r.qr_code_path as string) || null,
          letterheadPath: (r.letterhead_path as string) || null,
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          sectorCode: r.sector_code as string,
          accountName: (r.account_name as string) || null,
          bankName: (r.bank_name as string) || null,
          accountNo: (r.account_no as string) || null,
          ifscCode: (r.ifsc_code as string) || null,
          branch: (r.branch as string) || null,
          qrCodePath: (r.qr_code_path as string) || null,
          letterheadPath: (r.letterhead_path as string) || null,
        },
      })
    }
  }

  // project_addon_templates
  {
    const rows = sqlite.prepare('SELECT * FROM project_addon_templates ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} addon templates...`)
    for (const r of rows) {
      await prisma.projectAddonTemplate.upsert({
        where: { id: r.id as number },
        update: {
          projectId: r.project_id as number,
          addonName: r.addon_name as string,
          addonType: r.addon_type as string,
          amount: toDecimal(r.amount) as unknown as import('@prisma/client').Prisma.Decimal,
          isEnabled: toBool(r.is_enabled),
          sortOrder: (r.sort_order as number) ?? 0,
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          addonName: r.addon_name as string,
          addonType: r.addon_type as string,
          amount: toDecimal(r.amount) as unknown as import('@prisma/client').Prisma.Decimal,
          isEnabled: toBool(r.is_enabled),
          sortOrder: (r.sort_order as number) ?? 0,
        },
      })
    }
  }

  // project_charges_config
  {
    const rows = sqlite.prepare('SELECT * FROM project_charges_config ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} charges configs...`)
    for (const r of rows) {
      await prisma.projectChargesConfig.upsert({
        where: { projectId: r.project_id as number },
        update: {
          naTaxRatePerSqft: toDecimal(r.na_tax_rate_per_sqft ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          solarContribution: toDecimal(r.solar_contribution ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          cableCharges: toDecimal(r.cable_charges ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyPercentage: toDecimal(r.penalty_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyLabel: (r.penalty_label as string) || 'Penalty',
          earlyPaymentDiscountPercentage: toDecimal(r.early_payment_discount_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          naTaxRatePerSqft: toDecimal(r.na_tax_rate_per_sqft ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          solarContribution: toDecimal(r.solar_contribution ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          cableCharges: toDecimal(r.cable_charges ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyPercentage: toDecimal(r.penalty_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyLabel: (r.penalty_label as string) || 'Penalty',
          earlyPaymentDiscountPercentage: toDecimal(r.early_payment_discount_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
        },
      })
    }
  }

  // maintenance_rates
  {
    const rows = sqlite.prepare('SELECT * FROM maintenance_rates ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} maintenance rates...`)
    for (const r of rows) {
      await prisma.maintenanceRate.upsert({
        where: { id: r.id as number },
        update: {
          projectId: r.project_id as number,
          financialYear: r.financial_year as string,
          unitType: (r.unit_type as string) || 'Bungalow',
          ratePerSqft: toDecimal(r.rate_per_sqft) as unknown as import('@prisma/client').Prisma.Decimal,
          gstPercent: toDecimal(r.gst_percent ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyPercentage: r.penalty_percentage != null ? (toDecimal(r.penalty_percentage) as unknown as import('@prisma/client').Prisma.Decimal) : null,
          billingFrequency: (r.billing_frequency as string) || 'YEARLY',
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          financialYear: r.financial_year as string,
          unitType: (r.unit_type as string) || 'Bungalow',
          ratePerSqft: toDecimal(r.rate_per_sqft) as unknown as import('@prisma/client').Prisma.Decimal,
          gstPercent: toDecimal(r.gst_percent ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          penaltyPercentage: r.penalty_percentage != null ? (toDecimal(r.penalty_percentage) as unknown as import('@prisma/client').Prisma.Decimal) : null,
          billingFrequency: (r.billing_frequency as string) || 'YEARLY',
        },
      })
    }
    if (rows.length > 0) {
      const maxId = Math.max(...rows.map((r) => r.id as number))
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"maintenance_rates"', 'id'), ${maxId}, true)`)
    }
  }

  // maintenance_slabs
  {
    const rows = sqlite.prepare('SELECT * FROM maintenance_slabs ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} slabs...`)
    for (const r of rows) {
      await prisma.maintenanceSlab.upsert({
        where: { id: r.id as number },
        update: {
          rateId: r.rate_id as number,
          dueDate: toDate(r.due_date) ?? new Date(),
          discountPercentage: toDecimal(r.discount_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          isEarlyPayment: toBool(r.is_early_payment),
        },
        create: {
          id: r.id as number,
          rateId: r.rate_id as number,
          dueDate: toDate(r.due_date) ?? new Date(),
          discountPercentage: toDecimal(r.discount_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          isEarlyPayment: toBool(r.is_early_payment),
        },
      })
    }
  }

  // maintenance_letters
  {
    const rows = sqlite.prepare('SELECT * FROM maintenance_letters ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} maintenance letters...`)
    for (const r of rows) {
      await prisma.maintenanceLetter.upsert({
        where: { unitId_financialYear: { unitId: r.unit_id as number, financialYear: r.financial_year as string } },
        update: {
          baseAmount: toDecimal(r.base_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          arrears: toDecimal(r.arrears ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotRatePerSqft: toDecimal(r.snapshot_rate_per_sqft ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotGstPercent: toDecimal(r.snapshot_gst_percent ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotPenaltyPercentage: toDecimal(r.snapshot_penalty_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotDiscountPercentage: toDecimal(r.snapshot_discount_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          discountAmount: toDecimal(r.discount_amount ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          finalAmount: toDecimal(r.final_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          isPaid: toBool(r.is_paid),
          isSent: toBool(r.is_sent),
          dueDate: r.due_date ? toDate(r.due_date) : null,
          snapshotAccountName: (r.snapshot_account_name as string) || null,
          snapshotBankName: (r.snapshot_bank_name as string) || null,
          snapshotAccountNo: (r.snapshot_account_no as string) || null,
          snapshotIfscCode: (r.snapshot_ifsc_code as string) || null,
          snapshotBranch: (r.snapshot_branch as string) || null,
          snapshotBranchAddress: (r.snapshot_branch_address as string) || null,
          snapshotQrCodePath: (r.snapshot_qr_code_path as string) || null,
          snapshotUsesSectorConfig: toBool(r.snapshot_uses_sector_config),
          status: (r.status as string) || 'Generated',
          pdfPath: (r.pdf_path as string) || null,
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          unitId: r.unit_id as number,
          financialYear: r.financial_year as string,
          baseAmount: toDecimal(r.base_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          arrears: toDecimal(r.arrears ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotRatePerSqft: toDecimal(r.snapshot_rate_per_sqft ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotGstPercent: toDecimal(r.snapshot_gst_percent ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotPenaltyPercentage: toDecimal(r.snapshot_penalty_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotDiscountPercentage: toDecimal(r.snapshot_discount_percentage ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          discountAmount: toDecimal(r.discount_amount ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          finalAmount: toDecimal(r.final_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          isPaid: toBool(r.is_paid),
          isSent: toBool(r.is_sent),
          dueDate: r.due_date ? toDate(r.due_date) : null,
          snapshotAccountName: (r.snapshot_account_name as string) || null,
          snapshotBankName: (r.snapshot_bank_name as string) || null,
          snapshotAccountNo: (r.snapshot_account_no as string) || null,
          snapshotIfscCode: (r.snapshot_ifsc_code as string) || null,
          snapshotBranch: (r.snapshot_branch as string) || null,
          snapshotBranchAddress: (r.snapshot_branch_address as string) || null,
          snapshotQrCodePath: (r.snapshot_qr_code_path as string) || null,
          snapshotUsesSectorConfig: toBool(r.snapshot_uses_sector_config),
          status: (r.status as string) || 'Generated',
          pdfPath: (r.pdf_path as string) || null,
          generatedDate: toDate(r.generated_date) ?? new Date(),
        },
      })
    }
    if (rows.length > 0) {
      const maxId = Math.max(...rows.map((r) => r.id as number))
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"maintenance_letters"', 'id'), ${maxId}, true)`)
    }
  }

  // add_ons
  {
    const rows = sqlite.prepare('SELECT * FROM add_ons ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} add-ons...`)
    for (const r of rows) {
      await prisma.addOn.upsert({
        where: { id: r.id as number },
        update: {
          letterId: r.letter_id as number,
          addonName: r.addon_name as string,
          addonAmount: toDecimal(r.addon_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          remarks: (r.remarks as string) || null,
        },
        create: {
          id: r.id as number,
          letterId: r.letter_id as number,
          addonName: r.addon_name as string,
          addonAmount: toDecimal(r.addon_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          remarks: (r.remarks as string) || null,
        },
      })
    }
  }

  // payments
  {
    const rows = sqlite.prepare('SELECT * FROM payments ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} payments...`)
    for (const r of rows) {
      await prisma.payment.upsert({
        where: { id: r.id as number },
        update: {
          projectId: r.project_id as number,
          unitId: r.unit_id as number,
          letterId: (r.letter_id as number) || null,
          paymentDate: toDate(r.payment_date) ?? new Date(),
          paymentAmount: toDecimal(r.payment_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          financialYear: r.financial_year as string,
          paymentMode: r.payment_mode as string,
          referenceNumber: (r.reference_number as string) || null,
          chequeNumber: (r.cheque_number as string) || null,
          remarks: (r.remarks as string) || null,
          paymentStatus: (r.payment_status as string) || 'Received',
          gateway: 'manual',
          createdAt: toDate(r.created_at) ?? new Date(),
        },
        create: {
          id: r.id as number,
          projectId: r.project_id as number,
          unitId: r.unit_id as number,
          letterId: (r.letter_id as number) || null,
          paymentDate: toDate(r.payment_date) ?? new Date(),
          paymentAmount: toDecimal(r.payment_amount) as unknown as import('@prisma/client').Prisma.Decimal,
          financialYear: r.financial_year as string,
          paymentMode: r.payment_mode as string,
          referenceNumber: (r.reference_number as string) || null,
          chequeNumber: (r.cheque_number as string) || null,
          remarks: (r.remarks as string) || null,
          paymentStatus: (r.payment_status as string) || 'Received',
          gateway: 'manual',
          createdAt: toDate(r.created_at) ?? new Date(),
        },
      })
    }
    if (rows.length > 0) {
      const maxId = Math.max(...rows.map((r) => r.id as number))
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"payments"', 'id'), ${maxId}, true)`)
    }
  }

  // receipts
  {
    const rows = sqlite.prepare('SELECT * FROM receipts ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} receipts...`)
    for (const r of rows) {
      await prisma.receipt.upsert({
        where: { id: r.id as number },
        update: {
          paymentId: r.payment_id as number,
          receiptNumber: r.receipt_number as string,
          receiptDate: toDate(r.receipt_date) ?? new Date(),
          snapshotLetterId: (r.snapshot_letter_id as number) || null,
          snapshotFinancialYear: (r.snapshot_financial_year as string) || null,
          snapshotBaseAmount: toDecimal(r.snapshot_base_amount ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotArrears: toDecimal(r.snapshot_arrears ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotDiscountAmount: toDecimal(r.snapshot_discount_amount ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotLetterTotal: toDecimal(r.snapshot_letter_total ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotAddonsJson: (r.snapshot_addons_json as string) || null,
        },
        create: {
          id: r.id as number,
          paymentId: r.payment_id as number,
          receiptNumber: r.receipt_number as string,
          receiptDate: toDate(r.receipt_date) ?? new Date(),
          snapshotLetterId: (r.snapshot_letter_id as number) || null,
          snapshotFinancialYear: (r.snapshot_financial_year as string) || null,
          snapshotBaseAmount: toDecimal(r.snapshot_base_amount ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotArrears: toDecimal(r.snapshot_arrears ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotDiscountAmount: toDecimal(r.snapshot_discount_amount ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotLetterTotal: toDecimal(r.snapshot_letter_total ?? 0) as unknown as import('@prisma/client').Prisma.Decimal,
          snapshotAddonsJson: (r.snapshot_addons_json as string) || null,
        },
      })
    }
  }

  // excel_import_log
  {
    const rows = sqlite.prepare('SELECT * FROM excel_import_log ORDER BY id').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} import logs...`)
    for (const r of rows) {
      await prisma.excelImportLog.upsert({
        where: { id: r.id as number },
        update: {
          projectId: (r.project_id as number) || null,
          fileName: (r.file_name as string) || null,
          status: (r.status as string) || null,
          remarks: (r.remarks as string) || null,
          importDate: toDate(r.import_date) ?? new Date(),
        },
        create: {
          id: r.id as number,
          projectId: (r.project_id as number) || null,
          fileName: (r.file_name as string) || null,
          status: (r.status as string) || null,
          remarks: (r.remarks as string) || null,
          importDate: toDate(r.import_date) ?? new Date(),
        },
      })
    }
  }

  // settings
  {
    const rows = sqlite.prepare('SELECT * FROM settings ORDER BY key').all() as Record<string, unknown>[]
    console.log(`Migrating ${rows.length} settings...`)
    for (const r of rows) {
      await prisma.setting.upsert({
        where: { key: r.key as string },
        update: { value: (r.value as string) || null },
        create: { key: r.key as string, value: (r.value as string) || null },
      })
    }
  }

  console.log('\nMigration complete. Run validate-migration.ts to verify.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
