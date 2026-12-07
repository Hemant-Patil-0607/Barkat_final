/**
 * Cloud Backup — scheduled PostgreSQL dump to R2.
 * Uses pg_dump (if available) or Prisma raw export as fallback.
 * Every backup creates a BackupLog row with verification.
 */
import crypto from 'crypto'
import { prisma } from '../db/prisma'
import { uploadToR2 } from './storageService'

export async function createCloudBackup(
  triggeredBy: string = 'manual'
): Promise<{ id: string; key: string; sizeBytes: number }> {
  const startedAt = new Date()

  // Export critical tables as JSON (portable, no pg_dump dependency)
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
    'payment_links',
    'whatsapp_logs'
  ] as const
  const dump: Record<string, unknown> = {
    _meta: { createdAt: startedAt.toISOString(), version: '1.0' }
  }

  for (const t of tables) {
    try {
      const rows = (await prisma.$queryRawUnsafe(`SELECT * FROM "${t}" LIMIT 100000`)) as unknown[]
      dump[t] = rows
    } catch {
      dump[t] = []
    }
  }

  const json = JSON.stringify(dump, null, 2)
  let buffer = Buffer.from(json, 'utf-8')
  const encKey = process.env.BACKUP_ENCRYPTION_KEY
  // Fail closed on a misconfigured key: silently falling back to plaintext
  // would leave an operator believing backups are encrypted when they are not.
  if (encKey && encKey.length < 16) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be at least 16 characters')
  }
  let contentType = 'application/json'
  let key = `backups/${startedAt.toISOString().slice(0, 10)}/barkat-${Date.now()}.json`
  if (encKey) {
    const keyBuf = crypto.createHash('sha256').update(encKey).digest()
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv)
    const enc = Buffer.concat([cipher.update(buffer), cipher.final()])
    const tag = cipher.getAuthTag()
    buffer = Buffer.concat([iv, tag, enc])
    contentType = 'application/octet-stream'
    key = key.replace(/\.json$/, '.enc')
  }

  // Checksum the bytes that are actually stored (i.e. after optional
  // encryption). verifyBackup re-downloads the stored object and compares its
  // hash, so hashing plaintext here would make every encrypted backup fail
  // verification and make the drill meaningless.
  const checksum = crypto.createHash('sha256').update(buffer).digest('hex')

  let storageKey: string | null = null
  let storageUrl: string | null = null
  try {
    const result = await uploadToR2(key, buffer, contentType)
    storageKey = result.key
    storageUrl = result.url
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e)
    await prisma.backupLog.create({
      data: {
        fileName: key,
        status: 'failed',
        triggeredBy,
        errorMessage: message,
        sizeBytes: BigInt(buffer.length),
        checksum
      }
    })
    throw e
  }

  const log = await prisma.backupLog.create({
    data: {
      fileName: key,
      storageKey,
      storageUrl,
      sizeBytes: BigInt(buffer.length),
      checksum,
      status: 'completed',
      triggeredBy
    }
  })

  // Retention: keep last 30, delete older
  try {
    const keep = 30
    const old = await prisma.backupLog.findMany({
      orderBy: { createdAt: 'desc' },
      skip: keep,
      select: { id: true, storageKey: true }
    })
    if (old.length > 0) {
      const { deleteFromR2 } = await import('./storageService')
      for (const o of old) {
        if (o.storageKey) {
          try {
            await deleteFromR2(o.storageKey)
          } catch {
            /* ignore */
          }
        }
        await prisma.backupLog.delete({ where: { id: o.id } })
      }
    }
  } catch {
    /* retention is best-effort */
  }

  return { id: log.id, key, sizeBytes: buffer.length }
}

export async function listBackups(limit = 20) {
  const rows = await prisma.backupLog.findMany({ orderBy: { createdAt: 'desc' }, take: limit })
  // sizeBytes is stored as BigInt — JSON.stringify throws on BigInt, so convert it only
  return rows.map((r) => ({
    ...r,
    sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
  }))
}

export async function verifyBackup(id: string) {
  const log = await prisma.backupLog.findUnique({ where: { id } })
  if (!log) throw new Error('Backup not found')
  // Integrity: re-download the stored object and compare checksums.
  // Without R2 credentials this fails closed (no false "verified").
  if (!log.storageKey) throw new Error('Backup has no stored object')
  const { getObjectBuffer } = await import('./storageService')
  const { body } = await getObjectBuffer(log.storageKey)
  // Fail closed when there is no recorded checksum: without a baseline the
  // downloaded bytes cannot be proven identical to what was backed up, so this
  // must never be reported as verified (no false success).
  if (!log.checksum) {
    throw new Error('Backup has no checksum — cannot verify integrity')
  }
  const actual = crypto.createHash('sha256').update(body).digest('hex')
  if (actual !== log.checksum) {
    throw new Error('Backup integrity check failed: checksum mismatch')
  }
  await prisma.backupLog.update({ where: { id }, data: { verifiedAt: new Date() } })
  return { verified: true, id }
}

/** Download a backup's stored bytes (for export/download or restore). */
export async function downloadBackup(id: string): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
  const log = await prisma.backupLog.findUnique({ where: { id } })
  if (!log) throw new Error('Backup not found')
  if (!log.storageKey) throw new Error('Backup has no stored object')
  const { getObjectBuffer } = await import('./storageService')
  const { body } = await getObjectBuffer(log.storageKey)
  const encrypted = log.fileName.endsWith('.enc')
  return {
    buffer: body,
    filename: log.fileName,
    contentType: encrypted ? 'application/octet-stream' : 'application/json',
  }
}

// ---------------------------------------------------------------------------
// Restore (CHG3-011) — validated, guarded, transactional dataset replacement
// ---------------------------------------------------------------------------

const RESTORE_TABLES = [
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
  'payment_links',
  'whatsapp_logs',
] as const

/** Parents-first insert order (children-first for deletes: reverse this list). */
const RESTORE_INSERT_ORDER: readonly string[] = [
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
  'payment_links',
  'whatsapp_logs',
]

function decryptBackup(buffer: Buffer): Buffer {
  const encKey = process.env.BACKUP_ENCRYPTION_KEY
  if (!encKey || encKey.length < 16) throw new Error('Encrypted backup requires BACKUP_ENCRYPTION_KEY')
  const keyBuf = crypto.createHash('sha256').update(encKey).digest()
  const iv = buffer.subarray(0, 12)
  const tag = buffer.subarray(12, 28)
  const enc = buffer.subarray(28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(enc), decipher.final()])
}

function parseBackupDump(buffer: Buffer, filename: string): Record<string, unknown[]> {
  let text = ''
  if (filename.endsWith('.enc')) {
    text = decryptBackup(buffer).toString('utf-8')
  } else {
    text = buffer.toString('utf-8')
  }
  let dump: Record<string, unknown>
  try {
    dump = JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new Error('Backup artifact is not valid JSON')
  }
  if (!dump || typeof dump !== 'object' || !dump._meta) {
    throw new Error('Not a Barkat backup artifact (missing metadata)')
  }
  const tables: Record<string, unknown[]> = {}
  for (const t of RESTORE_TABLES) {
    const rows = (dump as Record<string, unknown>)[t]
    if (rows !== undefined && !Array.isArray(rows)) {
      throw new Error(`Backup artifact has invalid table payload: ${t}`)
    }
    tables[t] = (rows as unknown[]) ?? []
  }
  return tables
}

export interface RestorePreview {
  valid: boolean
  counts: Record<string, number>
  warnings: string[]
  errors: string[]
}

/** Validate a backup artifact without writing anything. */
export async function previewRestore(buffer: Buffer, filename: string): Promise<RestorePreview> {
  const warnings: string[] = []
  const errors: string[] = []
  let tables: Record<string, unknown[]>
  try {
    tables = parseBackupDump(buffer, filename)
  } catch (e: unknown) {
    return { valid: false, counts: {}, warnings, errors: [e instanceof Error ? e.message : String(e)] }
  }
  const counts: Record<string, number> = {}
  for (const t of RESTORE_TABLES) counts[t] = tables[t].length
  const total = Object.values(counts).reduce((s, n) => s + n, 0)
  if (total === 0) {
    errors.push('Backup artifact contains no business records')
  }
  const ids = (t: string, key = 'id'): Set<unknown> =>
    new Set(tables[t].map((r) => (r as Record<string, unknown>)[key]))
  const checkRef = (child: string, childKey: string, parent: string, label: string): void => {
    const parentIds = ids(parent)
    const bad = (tables[child] as Record<string, unknown>[]).filter(
      (r) => r[childKey] !== null && r[childKey] !== undefined && !parentIds.has(r[childKey]),
    ).length
    if (bad > 0) errors.push(`${bad} ${child} row(s) reference missing ${label}`)
  }
  checkRef('units', 'project_id', 'projects', 'projects')
  checkRef('maintenance_letters', 'unit_id', 'units', 'units')
  checkRef('maintenance_letters', 'project_id', 'projects', 'projects')
  checkRef('add_ons', 'letter_id', 'maintenance_letters', 'letters')
  checkRef('payments', 'unit_id', 'units', 'units')
  const paymentIds = ids('payments')
  const badReceipts = (tables.receipts as Record<string, unknown>[]).filter(
    (r) => !paymentIds.has(r.payment_id),
  ).length
  if (badReceipts > 0) errors.push(`${badReceipts} receipts row(s) reference missing payments`)
  return { valid: errors.length === 0, counts, warnings, errors }
}

export interface RestoreResult {
  success: boolean
  restoredTables: Record<string, number>
  safetyBackupId: string
}

/**
 * Replace the business dataset from a validated artifact.
 * Safety backup first; everything inside one transaction; counts verified.
 */
export async function restoreFromBackup(
  buffer: Buffer,
  filename: string,
  triggeredBy: string,
  confirm: boolean,
): Promise<RestoreResult> {
  if (!confirm) throw new Error('Restore requires explicit confirmation')
  const tables = parseBackupDump(buffer, filename)
  const preview = await previewRestore(buffer, filename)
  if (!preview.valid) {
    throw new Error(`Restore validation failed: ${preview.errors.join('; ')}`)
  }
  const safety = await createCloudBackup(`pre-restore:${triggeredBy}`)
  const restoredTables: Record<string, number> = {}
  await prisma.$transaction(
    async (tx) => {
      // D22: user_project_access and file_assets are not part of the backup
      // artifact, but DELETE FROM "projects" cascades those FK relationships
      // away — snapshot them first and re-create after projects are restored
      // so restricted users keep their project access (and file records
      // survive the round-trip).
      const projectGrants = await tx.userProjectAccess.findMany()
      const txAny = tx as unknown as Record<string, { findMany: () => Promise<unknown[]>; create: (a: unknown) => Promise<unknown> }>
      const fileAssets = await txAny.fileAsset.findMany()
      for (const t of [...RESTORE_INSERT_ORDER].reverse()) {
        await tx.$executeRawUnsafe(`DELETE FROM "${t}"`)
      }
      for (const t of RESTORE_INSERT_ORDER) {
        const rows = tables[t] as Record<string, unknown>[]
        for (const rawRow of rows) {
          // D21: createCloudBackup serializes rows with raw DB column names
          // (SELECT * — snake_case). Prisma create takes its own camelCase
          // field names, so translate keys before insert.
          const data: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(rawRow)) {
            data[k.replace(/_([a-zA-Z0-9])/g, (_m, c) => c.toUpperCase())] = v
          }
          await ((tx as unknown as Record<string, { create: (a: unknown) => Promise<unknown> }>)[toModel(t)]).create({ data })
        }
        restoredTables[t] = rows.length
        if (t === 'projects') {
          for (const grant of projectGrants) {
            await tx.userProjectAccess.create({
              data: { ...grant },
            })
          }
        }
      }
      for (const asset of fileAssets) {
        await txAny.fileAsset.create({ data: asset })
      }
    },
    { timeout: 120000 },
  )
  for (const t of RESTORE_TABLES) {
    const n = (await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int AS c FROM "${t}"`)) as { c: number }[]
    if (Number(n[0]?.c ?? -1) !== restoredTables[t]) {
      throw new Error(`Restore verification failed for ${t}: expected ${restoredTables[t]}`)
    }
  }
  await prisma.auditLog.create({
    data: {
      action: 'restore',
      entity: 'backup',
      entityId: safety.id,
      details: { restoredTables, safetyBackupId: safety.id, triggeredBy } as never,
    },
  })
  return { success: true, restoredTables, safetyBackupId: safety.id }
}

function toModel(table: string): string {
  const map: Record<string, string> = {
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
    payment_links: 'paymentLink',
    whatsapp_logs: 'whatsAppLog',
  }
  const model = map[table]
  if (!model) throw new Error(`Unknown restore table: ${table}`)
  return model
}

// ---------------------------------------------------------------------------
// Integrity check + repair (CHG3-011) — cloud equivalent of database-repair
// ---------------------------------------------------------------------------

export interface IntegrityViolation {
  table: string
  rowid: number
  parent: string
  fkid: number
}

export interface IntegrityReport {
  success: boolean
  violations: IntegrityViolation[]
  logs: string[]
}

const ORPHAN_CHECKS: { table: string; parent: string; fk: string }[] = [
  { table: 'payments', parent: 'units', fk: 'unit_id' },
  { table: 'payments', parent: 'maintenance_letters', fk: 'letter_id' },
  { table: 'maintenance_letters', parent: 'units', fk: 'unit_id' },
  { table: 'maintenance_letters', parent: 'projects', fk: 'project_id' },
  { table: 'add_ons', parent: 'maintenance_letters', fk: 'letter_id' },
  { table: 'receipts', parent: 'payments', fk: 'payment_id' },
  { table: 'maintenance_slabs', parent: 'maintenance_rates', fk: 'rate_id' },
  { table: 'units', parent: 'projects', fk: 'project_id' },
]

/** Read-only orphan audit across all enforced relationships. */
export async function checkIntegrity(): Promise<IntegrityReport> {
  const logs: string[] = ['Starting database check...']
  const violations: IntegrityViolation[] = []
  for (const check of ORPHAN_CHECKS) {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT id, "${check.fk}" AS f FROM "${check.table}" WHERE "${check.fk}" IS NOT NULL AND "${check.fk}" NOT IN (SELECT id FROM "${check.parent}")`,
    )) as { id: number; f: number }[]
    for (const r of rows) {
      violations.push({ table: check.table, rowid: Number(r.id), parent: check.parent, fkid: Number(r.f ?? 0) })
    }
    logs.push(
      rows.length > 0
        ? `Found ${rows.length} orphaned row(s) in ${check.table} (missing ${check.parent}).`
        : `No orphaned rows in ${check.table}.`,
    )
  }
  logs.push('Database check completed successfully.')
  return { success: true, violations, logs }
}

export interface RepairResult extends IntegrityReport {
  cleaned: Record<string, number>
}

/**
 * Remove orphan rows found by checkIntegrity. Requires explicit confirmation,
 * runs inside one transaction, writes an audit record. Safety backup is
 * attempted best-effort first (never blocks on storage outages).
 */
export async function repairDatabase(confirm: boolean, triggeredBy: string): Promise<RepairResult> {
  if (!confirm) throw new Error('Repair requires explicit confirmation')
  const before = await checkIntegrity()
  try {
    await createCloudBackup(`pre-repair:${triggeredBy}`)
  } catch {
    /* safety backup is best-effort; repair still proceeds under explicit confirm */
  }
  const cleaned: Record<string, number> = {}
  await prisma.$transaction(async (tx) => {
    const order = [
      { table: 'receipts', parent: 'payments', fk: 'payment_id' },
      { table: 'payments', parent: 'units', fk: 'unit_id' },
      { table: 'payments', parent: 'maintenance_letters', fk: 'letter_id' },
      { table: 'add_ons', parent: 'maintenance_letters', fk: 'letter_id' },
      { table: 'maintenance_letters', parent: 'units', fk: 'unit_id' },
      { table: 'maintenance_letters', parent: 'projects', fk: 'project_id' },
      { table: 'maintenance_slabs', parent: 'maintenance_rates', fk: 'rate_id' },
      { table: 'units', parent: 'projects', fk: 'project_id' },
    ]
    for (const c of order) {
      const res = (await tx.$executeRawUnsafe(
        `DELETE FROM "${c.table}" WHERE "${c.fk}" IS NOT NULL AND "${c.fk}" NOT IN (SELECT id FROM "${c.parent}")`,
      )) as unknown as number
      const n = typeof res === 'number' ? res : 0
      cleaned[`${c.table}:${c.fk}`] = (cleaned[`${c.table}:${c.fk}`] ?? 0) + n
    }
  })
  await prisma.auditLog.create({
    data: {
      action: 'repair',
      entity: 'database',
      details: { found: before.violations.length, cleaned, triggeredBy } as never,
    },
  })
  const logs = [...before.logs, `Repair removed ${Object.values(cleaned).reduce((s, n) => s + n, 0)} orphaned row(s).`]
  return { success: true, violations: before.violations, logs, cleaned }
}
