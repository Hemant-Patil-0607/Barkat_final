/** CHG3-009: Excel import parse/validate/commit unit tests. */
import ExcelJS from 'exceljs'

jest.mock('../db/prisma', () => ({
  prisma: {
    project: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    unit: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    maintenanceLetter: { findUnique: jest.fn(), upsert: jest.fn() },
    maintenanceRate: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    maintenanceSlab: { deleteMany: jest.fn(), create: jest.fn() },
    projectSectorPaymentConfig: { findMany: jest.fn(), deleteMany: jest.fn(), create: jest.fn() },
    addOn: { deleteMany: jest.fn(), create: jest.fn() },
    payment: { create: jest.fn() },
    receipt: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
  },
}))

import { prisma } from '../db/prisma'
import {
  parseImportFile,
  parseWorkbookSheets,
  validateUnitRows,
  validateLedgerRows,
  previewUnitsImport,
  commitUnitsImport,
  previewLedgerImport,
  commitLedgerImport,
} from '../services/importService'
import {
  parseStandardWorkbook,
  commitWorkbookProject,
} from '../services/workbookImportService'

const P = prisma as unknown as Record<string, jest.Mock & Record<string, jest.Mock>>

async function xlsxBuffer(rows: Record<string, unknown>[], sheet = 'Sheet1'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sheet)
  const keys = Object.keys(rows[0] || { a: 1 })
  ws.addRow(keys)
  for (const r of rows) ws.addRow(keys.map((k) => r[k] ?? ''))
  return Buffer.from(await ws.workbook.xlsx.writeBuffer())
}

describe('CHG3-009 file parsing', () => {
  it('parses xlsx with header normalization + dupes', async () => {
    const buf = await xlsxBuffer([{ 'Unit Number': 'A-1', 'UNIT NUMBER': 'DUP', Owner: 'X' }])
    const { rows } = await parseImportFile(buf, 'u.xlsx')
    expect(rows).toHaveLength(1)
    expect(rows[0]['Unit Number']).toBe('A-1')
    expect(rows[0]['UNIT NUMBER_1']).toBe('DUP')
  })

  it('rejects unsupported types and empty files', async () => {
    await expect(parseImportFile(Buffer.from('x'), 'u.pdf')).rejects.toMatchObject({ statusCode: 400 })
    await expect(parseImportFile(Buffer.alloc(0), 'u.xlsx')).rejects.toMatchObject({ statusCode: 400 })
  })

  it('parses all workbook sheets', async () => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('Project').addRow(['project_name'])
    wb.addWorksheet('Units').addRow(['unit_number'])
    const buf = Buffer.from(await wb.xlsx.writeBuffer())
    const sheets = await parseWorkbookSheets(buf, 'w.xlsx')
    expect(Object.keys(sheets).sort()).toEqual(['Project', 'Units'])
  })
})

describe('CHG3-009 units validation', () => {
  it('accepts valid rows, collects all errors', () => {
    const { valid, errors } = validateUnitRows([
      { unit_number: 'A-1', owner_name: 'O', area_sqft: 1000 },
      { owner_name: 'NoUnit', area_sqft: 100 },
      { unit_number: 'A-3', area_sqft: 0 },
    ])
    expect(valid).toHaveLength(1)
    expect(errors).toHaveLength(3)
    expect(errors.map((e) => e.message).join('|')).toContain('unit number is required')
  })

  it('commit gates on validation (zero writes on any error)', async () => {
    P.project.findUnique.mockResolvedValue({ id: 1 })
    await expect(commitUnitsImport(1, [{ owner_name: 'X' }], null)).rejects.toMatchObject({ statusCode: 422 })
    expect(P.$transaction).not.toHaveBeenCalled()
  })

  it('403 on cross-project access before any work', async () => {
    await expect(previewUnitsImport(2, [], [1])).rejects.toMatchObject({ statusCode: 403 })
  })

  it('commits creates+updates transactionally', async () => {
    P.project.findUnique.mockResolvedValue({ id: 1 })
    const tx = {
      unit: {
        findUnique: jest.fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 9 }),
        create: jest.fn().mockResolvedValue({ id: 10 }),
        update: jest.fn().mockResolvedValue({}),
      },
    }
    P.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) => fn(tx))
    const r = await commitUnitsImport(1, [
      { unit_number: 'N-1', owner_name: 'A', area_sqft: 500 },
      { unit_number: 'N-2', owner_name: 'B', area_sqft: 600 },
    ], null)
    expect(r).toMatchObject({ created: 1, updated: 1 })
    expect(tx.unit.create).toHaveBeenCalledTimes(1)
  })
})

describe('CHG3-009 ledger validation', () => {
  it('requires unit_number, validates FY format, skips empty years silently', () => {
    const { shaped, errors } = validateLedgerRows([
      { unit_number: 'A-1', financial_year: '2026-27', base_amount: 1000 },
      { financial_year: '2026-27', base_amount: 5 },
      { unit_number: 'A-2', financial_year: '26-27', base_amount: 5 },
      { unit_number: 'A-3' },
    ])
    expect(errors).toHaveLength(2)
    // A-3 has no FY: shaped with empty years (skipped at commit like desktop)
    expect(shaped.find((s) => s.unit_number === 'A-3')?.years).toHaveLength(0)
    expect(shaped.find((s) => s.unit_number === 'A-1')?.years).toHaveLength(1)
  })

  it('shapes known addon labels + other charge + penalty', () => {
    const { shaped, errors } = validateLedgerRows([
      { unit_number: 'A-1', financial_year: '2026-27', base_amount: 1000, GST: 180, other_charge_name: 'X', other_charge_amount: 50, penalty_amount: 10 },
    ])
    expect(errors).toHaveLength(0)
    const names = shaped[0].years[0].add_ons.map((a) => a.name)
    expect(names).toContain('GST')
    expect(names).toContain('X')
    expect(names).toContain('Penalty')
  })

  it('normalizes numeric sector codes to strings', () => {
    const { shaped, errors } = validateLedgerRows([
      { unit_number: '4-001', sector_code: 4, financial_year: '2026-27', base_amount: 1000 },
    ])
    expect(errors).toHaveLength(0)
    expect(shaped[0].sector_code).toBe('4')
  })

  it('normalizes numeric contact numbers to strings', () => {
    const { shaped, errors } = validateLedgerRows([
      { unit_number: '4-018', contact_number: 9819686539, financial_year: '2026-27', base_amount: 1000 },
    ])
    expect(errors).toHaveLength(0)
    expect(shaped[0].contact_number).toBe('9819686539')
  })
})

describe('CHG3-009 workbook parser', () => {
  it('requires Project/Units/Ledger sheets', () => {
    const r = parseStandardWorkbook({ Foo: [{ a: 1 }] })
    expect(r.workbook_blockers.join('|')).toContain('Missing required sheet: Project')
  })

  it('parses project + units + ledger with counts', () => {
    const r = parseStandardWorkbook({
      Project: [{ project_name: 'P', city: 'C' }],
      Units: [{ project_name: 'P', unit_number: 'A-1', owner_name: 'O', area_sqft: 100 }],
      Ledger: [{ project_name: 'P', unit_number: 'A-1', financial_year: '2026-27', maintenance_amount: 1000 }],
      Rates: [],
      Payments: [],
    })
    expect(r.workbook_blockers).toHaveLength(0)
    expect(r.projects).toHaveLength(1)
    expect(r.projects[0].unit_count).toBe(1)
    expect(r.projects[0].letter_count).toBe(1)
  })

  it('commit validates project name + rates strictly', async () => {
    await expect(commitWorkbookProject({ project: {}, rows: [] }, null)).rejects.toMatchObject({ statusCode: 400 })
    await expect(commitWorkbookProject(
      { project: { name: 'P' }, rows: [], rates: [{ financial_year: 'bad', unit_type: 'X', rate_per_sqft: 1 }] },
      null,
    )).rejects.toMatchObject({ statusCode: 422 })
  })
})
