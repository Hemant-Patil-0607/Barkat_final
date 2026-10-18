/** UI-004 / C-3: streaming ZIP export — unit + route-level tests. */
import { PassThrough } from 'node:stream'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

jest.mock('../db/prisma', () => ({
  prisma: {
    project: { findUnique: jest.fn(), findMany: jest.fn() },
    unit: { findUnique: jest.fn(), findMany: jest.fn() },
    user: { findUnique: jest.fn(), findMany: jest.fn() },
    maintenanceLetter: { findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn() },
    maintenanceRate: { findFirst: jest.fn() },
    maintenanceSlab: { deleteMany: jest.fn(), create: jest.fn() },
    addOn: { deleteMany: jest.fn(), create: jest.fn(), findMany: jest.fn() },
    payment: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    receipt: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    projectChargesConfig: { findUnique: jest.fn() },
    projectSectorPaymentConfig: { findMany: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
  },
}))

// Auth is exercised in depth elsewhere; here it is stubbed so tests can drive
// the route's own authorization and isolation logic with explicit users.
jest.mock('../middleware/auth', () => ({
  authenticate: (req: {
    headers: Record<string, string | string[] | undefined>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    user: any
  }, _res: unknown, next: () => void) => {
    const perms = String(req.headers['x-test-perms'] ?? 'letters:read,payments:read').split(',')
    req.user = {
      id: 'u1',
      email: 'u1@test.local',
      name: 'Test User',
      roles: req.headers['x-test-super'] ? ['super_admin'] : ['manager'],
      permissions: perms,
      projectIds: req.headers['x-test-projects'] === undefined
        ? [1]
        : req.headers['x-test-projects'] === 'null'
          ? null
          : String(req.headers['x-test-projects']).split(',').map(Number),
    }
    next()
  },
}))

jest.mock('../services/pdfService', () => ({
  buildLetterPdfData: jest.fn(),
  renderMaintenanceLetterPdf: jest.fn(),
  buildReceiptPdfData: jest.fn(),
  renderReceiptPdf: jest.fn(),
}))

import { prisma } from '../db/prisma'
import * as pdfService from '../services/pdfService'
import { MAX_ZIP_ENTRIES, safeZipEntryName, streamZip } from '../services/zipExportService'
import letterRoutes from '../routes/letters'
import paymentRoutes from '../routes/payments'
import express from 'express'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>>
const PdfMocks = pdfService as unknown as Record<string, jest.Mock>

function resetMockGroup(group: Record<string, unknown>): void {
  for (const fn of Object.values(group)) {
    if (typeof (fn as { mockReset?: unknown }).mockReset === 'function') {
      ;(fn as jest.Mock).mockReset()
    }
  }
}

// ---------------------------------------------------------------------------
// Unit: entry-name safety
// ---------------------------------------------------------------------------

describe('safeZipEntryName', () => {
  it('strips path traversal and separators', () => {
    for (const evil of ['../../etc/passwd', '..\\..\\windows\\system32', '/absolute/path.pdf', 'a/b\\c']) {
      const name = safeZipEntryName(evil)
      expect(name).not.toMatch(/[\\/]/)
      expect(name.startsWith('.')).toBe(false)
    }
    expect(safeZipEntryName('../../etc/passwd')).toBe('-..-etc-passwd')
    expect(safeZipEntryName('..\\..\\windows\\system32')).toBe('-..-windows-system32')
    expect(safeZipEntryName('/absolute/path.pdf')).toBe('-absolute-path.pdf')
    expect(safeZipEntryName('.hidden')).toBe('hidden')
    expect(safeZipEntryName('')).toBe('entry')
    expect(safeZipEntryName('a\u0000b')).toBe('a-b')
  })

  it('keeps safe names intact and clamps length', () => {
    expect(safeZipEntryName('MaintenanceLetter_A-001_2025-26.pdf')).toBe('MaintenanceLetter_A-001_2025-26.pdf')
    expect(safeZipEntryName('x'.repeat(300)).length).toBe(120)
  })
})

// ---------------------------------------------------------------------------
// Unit: streamZip behavior
// ---------------------------------------------------------------------------

function fakeResponse() {
  const sink = new PassThrough()
  const chunks: Buffer[] = []
  sink.on('data', (c: Buffer) => chunks.push(Buffer.from(c)))
  const headers: Record<string, string> = {}
  const res = sink as unknown as Parameters<typeof streamZip>[0]
  ;(res as unknown as { setHeader: (k: string, v: string) => void }).setHeader = (k, v) => { headers[k] = v }
  ;(res as unknown as { headers: Record<string, string> }).headers = headers
  ;(res as unknown as { chunks: Buffer[] }).chunks = chunks
  return res as unknown as Parameters<typeof streamZip>[0] & {
    headers: Record<string, string>
    chunks: Buffer[]
  }
}

describe('streamZip', () => {
  it('appends entries, dedupes names, and reports failures in the archive', async () => {
    const res = fakeResponse()
    const result = await streamZip(res, { zipName: 'test.zip' }, async (sink) => {
      sink.add('a.pdf', new Uint8Array([1, 2, 3]))
      sink.add('a.pdf', new Uint8Array([4, 5, 6]))
      sink.add('../evil.pdf', new Uint8Array([7, 8, 9]))
      sink.fail('c.pdf', 'render failed')
    })

    expect(result.archived).toBe(3)
    expect(result.failures).toEqual([{ name: 'c.pdf', message: 'render failed' }])
    expect(res.headers['Content-Type']).toBe('application/zip')
    expect(res.headers['Content-Disposition']).toContain('test.zip')

    // Every ZIP entry begins with the local-file-header signature "PK\x03\x04"
    const buf = Buffer.concat(res.chunks)
    const signatures = buf.reduce(
      (n, _b, i) => (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x03 && buf[i + 3] === 0x04 ? n + 1 : n),
      0
    )
    expect(signatures).toBe(4) // 3 entries + the failure report
  })

  it('enforces the entry cap instead of growing unbounded', async () => {
    const res = fakeResponse()
    const result = await streamZip(res, { zipName: 'big.zip' }, async (sink) => {
      for (let i = 0; i < MAX_ZIP_ENTRIES + 3; i++) sink.add(`f${i}.pdf`, new Uint8Array([1]))
    })
    expect(result.archived).toBe(MAX_ZIP_ENTRIES)
    expect(result.failures.some((f) => /limit/.test(f.message))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Route level: authz + validation before streaming
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express()
  app.use(express.json())
  app.use('/api/letters', letterRoutes)
  app.use('/api/payments', paymentRoutes)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.statusCode ?? 500).json({ error: err.message })
  })
  return app
}

async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
  const server = createServer(buildApp())
  await new Promise<void>((r) => server.listen(0, r))
  const { port } = server.address() as AddressInfo
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise<void>((r) => server.close(() => r()))
  }
}

function get(base: string, path: string, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, { headers })
}

beforeEach(() => {
  for (const model of Object.values(P)) resetMockGroup(model)
  resetMockGroup(PdfMocks)
  PdfMocks.buildLetterPdfData.mockResolvedValue({
    id: 1, projectId: 1, unitId: 1, financialYear: '2025-26', baseAmount: 100,
    arrears: 0, discountAmount: 0, finalAmount: 100, dueDate: null, generatedDate: new Date(),
    status: 'Generated', snapshotDiscountPercentage: 0, snapshotAccountName: 'A', snapshotBankName: 'B',
    snapshotAccountNo: 'C', snapshotIfscCode: 'D', snapshotBranch: null, snapshotBranchAddress: null,
    snapshotUsesSectorConfig: false, snapshotRatePerSqft: 1, unitNumber: 'A-001', ownerName: 'Owner',
    sectorCode: 'S1', unitType: 'Plot', areaSqft: 100, projectName: 'Proj', projectAddress: null,
    projectCity: null, projectState: null, registrationNo: null, addOns: [],
  })
  PdfMocks.renderMaintenanceLetterPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70, 1, 2, 3]))
  PdfMocks.buildReceiptPdfData.mockResolvedValue({
    paymentId: 1, projectId: 1, receiptNumber: 'REC-1', paymentDate: '2025-06-01',
    financialYear: '2025-26', ownerName: 'Owner', unitNumber: 'A-001', paymentMode: 'Cash',
    remarks: null, paymentAmount: 500, projectName: 'Proj', projectCity: null, projectState: null,
  })
  PdfMocks.renderReceiptPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70, 9, 9, 9]))
})

describe('letters export-zip route', () => {
  it('400 on empty selection', async () => {
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/export-zip?ids=')
      expect(res.status).toBe(400)
      expect(P.maintenanceLetter.findMany).not.toHaveBeenCalled()
    })
  })

  it('400 on invalid ids', async () => {
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/export-zip?ids=abc,-1,0')
      expect(res.status).toBe(400)
    })
  })

  it('404 for unknown letters', async () => {
    P.maintenanceLetter.findMany.mockResolvedValue([{ id: 1, projectId: 1 }])
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/export-zip?ids=1,99')
      expect(res.status).toBe(404)
      expect(PdfMocks.renderMaintenanceLetterPdf).not.toHaveBeenCalled()
    })
  })

  it('403 for cross-project letters', async () => {
    P.maintenanceLetter.findMany.mockResolvedValue([
      { id: 1, projectId: 1 },
      { id: 2, projectId: 2 },
    ])
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/export-zip?ids=1,2', { 'x-test-projects': '1' })
      expect(res.status).toBe(403)
      expect(PdfMocks.renderMaintenanceLetterPdf).not.toHaveBeenCalled()
    })
  })

  it('403 without letters:read permission', async () => {
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/export-zip?ids=1', { 'x-test-perms': 'units:read' })
      expect(res.status).toBe(403)
    })
  })

  it('413 above the entry cap', async () => {
    await withServer(async (base) => {
      const many = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => i + 1).join(',')
      const res = await get(base, `/api/letters/export-zip?ids=${many}`)
      expect(res.status).toBe(413)
    })
  })

  it('streams a ZIP for authorized own-project letters', async () => {
    P.maintenanceLetter.findMany.mockResolvedValue([
      { id: 1, projectId: 1 },
      { id: 2, projectId: 1 },
    ])
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/export-zip?ids=1,2')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/zip')
      expect(res.headers.get('content-disposition')).toMatch(/maintenance_letters_\d{4}-\d{2}-\d{2}\.zip/)
      const buf = Buffer.from(await res.arrayBuffer())
      // ZIP local-file-header signature appears once per entry
      const signatures = buf.reduce((n, _b, i) => (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x03 && buf[i + 3] === 0x04 ? n + 1 : n), 0)
      expect(signatures).toBe(2)
      expect(PdfMocks.renderMaintenanceLetterPdf).toHaveBeenCalledTimes(2)
    })
  })
})

describe('letter static routes are not shadowed by /:id', () => {
  it('detailed-pdf resolves to the PDF route (regression: it was shadowed by /:id)', async () => {
    P.maintenanceLetter.findUnique.mockResolvedValue({
      id: 4, projectId: 1, unitId: 1, financialYear: '2025-26',
    })
    PdfMocks.buildLetterPdfData.mockResolvedValue({
      id: 4, projectId: 1, unitId: 1, financialYear: '2025-26', baseAmount: 100,
      arrears: 0, discountAmount: 0, finalAmount: 100, dueDate: null, generatedDate: new Date(),
      status: 'Generated', snapshotDiscountPercentage: 0, snapshotAccountName: 'A', snapshotBankName: 'B',
      snapshotAccountNo: 'C', snapshotIfscCode: 'D', snapshotBranch: null, snapshotBranchAddress: null,
      snapshotUsesSectorConfig: false, snapshotRatePerSqft: 1, unitNumber: 'A-001', ownerName: 'Owner',
      sectorCode: 'S1', unitType: 'Plot', areaSqft: 100, projectName: 'Proj', projectAddress: null,
      projectCity: null, projectState: null, registrationNo: null, addOns: [],
    })
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/detailed-pdf?projectId=1&unitId=1&financialYear=2025-26')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/pdf')
    })
  })

  it('detailed-pdf 404s (not 401/500) when no letter matches', async () => {
    P.maintenanceLetter.findUnique.mockResolvedValue(null)
    await withServer(async (base) => {
      const res = await get(base, '/api/letters/detailed-pdf?projectId=1&unitId=9&financialYear=2025-26')
      expect(res.status).toBe(404)
    })
  })
})

describe('payments export-receipts-zip route', () => {
  it('403 for cross-project payments', async () => {
    P.payment.findMany.mockResolvedValue([{ id: 5, projectId: 9 }])
    await withServer(async (base) => {
      const res = await get(base, '/api/payments/export-receipts-zip?ids=5', { 'x-test-projects': '1' })
      expect(res.status).toBe(403)
      expect(PdfMocks.renderReceiptPdf).not.toHaveBeenCalled()
    })
  })

  it('streams a ZIP for authorized own-project payments', async () => {
    P.payment.findMany.mockResolvedValue([{ id: 5, projectId: 1 }])
    await withServer(async (base) => {
      const res = await get(base, '/api/payments/export-receipts-zip?ids=5')
      expect(res.status).toBe(200)
      const buf = Buffer.from(await res.arrayBuffer())
      const signatures = buf.reduce((n, _b, i) => (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x03 && buf[i + 3] === 0x04 ? n + 1 : n), 0)
      expect(signatures).toBe(1)
      expect(PdfMocks.renderReceiptPdf).toHaveBeenCalledTimes(1)
    })
  })
})
