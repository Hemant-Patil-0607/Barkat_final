/** CHG3-011: backup verify/download/preview/restore + integrity/repair unit tests. */
import crypto from 'crypto'

jest.mock('../db/prisma', () => ({
  prisma: {
    backupLog: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), delete: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
    $queryRawUnsafe: jest.fn(),
    $executeRawUnsafe: jest.fn(),
  },
}))

const storageMocks = {
  uploadToR2: jest.fn(),
  deleteFromR2: jest.fn(),
  getObjectBuffer: jest.fn(),
}
jest.mock('../services/storageService', () => storageMocks)

import { prisma } from '../db/prisma'
import {
  createCloudBackup,
  verifyBackup,
  downloadBackup,
  previewRestore,
  restoreFromBackup,
  checkIntegrity,
  repairDatabase,
} from '../services/backupService'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>>

function dump(tables: Record<string, unknown[]>): { buf: Buffer; name: string } {
  return {
    buf: Buffer.from(JSON.stringify({ _meta: { createdAt: '2026-01-01', version: '1.0' }, ...tables })),
    name: 'barkat-2026-01-01.json',
  }
}

const GOOD_TABLES = {
  projects: [{ id: 1, name: 'P' }],
  units: [{ id: 10, project_id: 1 }],
  project_sector_payment_configs: [],
  project_addon_templates: [],
  project_charges_config: [],
  maintenance_rates: [],
  maintenance_slabs: [],
  maintenance_letters: [{ id: 100, unit_id: 10, project_id: 1 }],
  add_ons: [{ id: 1000, letter_id: 100 }],
  payments: [{ id: 5000, unit_id: 10 }],
  receipts: [{ id: 9000, payment_id: 5000 }],
  excel_import_log: [],
  settings: [],
  payment_links: [],
  whatsapp_logs: [],
}

describe('CHG3-011 verify (checksum)', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('verifies matching checksum and stamps verifiedAt', async () => {
    const body = Buffer.from('{"_meta":{}}')
    const sum = crypto.createHash('sha256').update(body).digest('hex')
    P.backupLog.findUnique.mockResolvedValue({ id: 'b1', storageKey: 'k', checksum: sum, fileName: 'b.json' })
    storageMocks.getObjectBuffer.mockResolvedValue({ body, contentType: 'application/json' })
    await expect(verifyBackup('b1')).resolves.toEqual({ verified: true, id: 'b1' })
    expect(P.backupLog.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { verifiedAt: expect.any(Date) } })
  })

  it('fails closed on checksum mismatch', async () => {
    P.backupLog.findUnique.mockResolvedValue({ id: 'b1', storageKey: 'k', checksum: 'deadbeef', fileName: 'b.json' })
    storageMocks.getObjectBuffer.mockResolvedValue({ body: Buffer.from('tampered'), contentType: 'application/json' })
    await expect(verifyBackup('b1')).rejects.toThrow('checksum mismatch')
    expect(P.backupLog.update).not.toHaveBeenCalled()
  })

  it('404 unknown backup, error when no stored object', async () => {
    P.backupLog.findUnique.mockResolvedValue(null)
    await expect(verifyBackup('nope')).rejects.toThrow('Backup not found')
    P.backupLog.findUnique.mockResolvedValue({ id: 'b1', storageKey: null })
    await expect(downloadBackup('b1')).rejects.toThrow('no stored object')
  })
})

describe('CHG3-011 preview (no writes)', () => {
  it('accepts a valid artifact with counts', async () => {
    const { buf, name } = dump(GOOD_TABLES)
    const p = await previewRestore(buf, name)
    expect(p.valid).toBe(true)
    expect(p.counts.projects).toBe(1)
    expect(p.counts.units).toBe(1)
    expect(p.errors).toHaveLength(0)
  })

  it('rejects non-JSON, missing metadata, and empty artifacts', async () => {
    let p = await previewRestore(Buffer.from('not json'), 'b.json')
    expect(p.valid).toBe(false)
    p = await previewRestore(Buffer.from(JSON.stringify({ foo: 1 })), 'b.json')
    expect(p.valid).toBe(false)
    expect(p.errors.join()).toMatch('metadata')
    const { buf, name } = dump({ projects: [], units: [] })
    void name
    p = await previewRestore(buf, 'empty.json')
    expect(p.valid).toBe(false)
    expect(p.errors.join()).toMatch('no business records')
  })

  it('rejects dangling references without touching the DB', async () => {
    const { buf, name } = dump({ ...GOOD_TABLES, units: [{ id: 10, project_id: 999 }] })
    const p = await previewRestore(buf, name)
    expect(p.valid).toBe(false)
    expect(p.errors.join()).toMatch('missing projects')
    expect(P.$transaction).not.toHaveBeenCalled()
  })

  it('performs zero DB writes during preview', async () => {
    const { buf, name } = dump(GOOD_TABLES)
    await previewRestore(buf, name)
    expect(P.$transaction).not.toHaveBeenCalled()
    expect(P.auditLog.create).not.toHaveBeenCalled()
  })
})

describe('CHG3-011 encrypted backup checksum', () => {
  beforeEach(() => { jest.clearAllMocks() })
  afterEach(() => { delete process.env.BACKUP_ENCRYPTION_KEY })

  it('checksums the stored encrypted bytes so verification can succeed', async () => {
    process.env.BACKUP_ENCRYPTION_KEY = 'k'.repeat(32)
    P.$queryRawUnsafe.mockResolvedValue([])
    P.backupLog.findMany.mockResolvedValue([])
    P.backupLog.create.mockResolvedValue({ id: 'b1' })
    storageMocks.uploadToR2.mockResolvedValue({ key: 'k.enc', url: 'https://cdn.example/k.enc' })

    await createCloudBackup('test')

    const uploaded = storageMocks.uploadToR2.mock.calls[0][1] as Buffer
    const created = P.backupLog.create.mock.calls[0][0].data as Record<string, unknown>
    const expected = crypto.createHash('sha256').update(uploaded).digest('hex')
    expect(String(created.fileName).endsWith('.enc')).toBe(true)
    expect(created.checksum).toBe(expected)
  })

  it('refuses a short encryption key instead of silently storing plaintext', async () => {
    process.env.BACKUP_ENCRYPTION_KEY = 'short'
    await expect(createCloudBackup('test')).rejects.toThrow(/at least 16 characters/i)
    expect(storageMocks.uploadToR2).not.toHaveBeenCalled()
  })
})

describe('CHG3-011 restore guards', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('requires explicit confirmation', async () => {
    const { buf, name } = dump(GOOD_TABLES)
    await expect(restoreFromBackup(buf, name, 'u1', false)).rejects.toThrow('explicit confirmation')
    expect(P.$transaction).not.toHaveBeenCalled()
  })

  it('refuses invalid artifacts without writes or safety backup', async () => {
    const { buf, name } = dump({ ...GOOD_TABLES, units: [{ id: 10, project_id: 999 }] })
    await expect(restoreFromBackup(buf, name, 'u1', true)).rejects.toThrow('Restore validation failed')
    expect(P.$transaction).not.toHaveBeenCalled()
    expect(P.backupLog.create).not.toHaveBeenCalled()
  })
})

describe('CHG3-011 integrity + repair', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('checkIntegrity reports orphans in Electron-compatible shape, no writes', async () => {
    P.$queryRawUnsafe
      .mockResolvedValueOnce([{ id: 5, f: 77 }])
      .mockResolvedValue([])
      .mockResolvedValue([])
      .mockResolvedValue([])
      .mockResolvedValue([])
      .mockResolvedValue([])
      .mockResolvedValue([])
      .mockResolvedValue([])
    const r = await checkIntegrity()
    expect(r.success).toBe(true)
    expect(r.violations).toEqual([{ table: 'payments', rowid: 5, parent: 'units', fkid: 77 }])
    expect(r.logs[0]).toMatch('Starting database check')
    expect(P.$executeRawUnsafe).not.toHaveBeenCalled()
  })

  it('repair requires confirmation and audits the operation', async () => {
    await expect(repairDatabase(false, 'u1')).rejects.toThrow('explicit confirmation')
    P.$queryRawUnsafe.mockResolvedValue([])
    P.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $executeRawUnsafe: jest.fn().mockResolvedValue(0) }),
    )
    P.backupLog.create.mockResolvedValue({ id: 'safety-1' })
    storageMocks.uploadToR2.mockResolvedValue({ key: 'safety-key', url: 'mock-url' })
    const r = await repairDatabase(true, 'u1')
    expect(r.success).toBe(true)
    expect(r.cleaned).toBeDefined()
    expect(P.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'repair' }) }),
    )
  })
})
