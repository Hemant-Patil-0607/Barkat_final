/** CHG3-008: Excel financial-report export unit tests. */
import ExcelJS from 'exceljs'

jest.mock('../db/prisma', () => ({
  prisma: {
    unit: { findMany: jest.fn() },
    maintenanceLetter: { findMany: jest.fn() },
    payment: { findMany: jest.fn() },
    project: { findUnique: jest.fn() },
  },
}))
jest.mock('../services/reportService', () => ({
  getFinancialReport: jest.fn(),
}))

import { prisma } from '../db/prisma'
import { getFinancialReport } from '../services/reportService'
import {
  buildFinancialExportData,
  renderFinancialReportExcel,
  financialExportFilename,
} from '../services/excelService'

const mockedSummary = getFinancialReport as unknown as jest.Mock

const SUMMARY = {
  rows: [
    { projectName: 'Beverly', unitNumber: 'A-101', ownerName: 'Owner', unitType: 'Bungalow', status: 'Sold', totalBilled: 6000, totalPaid: 2000, totalOutstanding: 4000, '2026-27_billed': 6000, '2026-27_paid': 2000, '2026-27_balance': 4000 },
    { projectName: 'Beverly', unitNumber: 'A-102', ownerName: 'Owner2', unitType: 'Plot', status: 'Unsold', totalBilled: 3000, totalPaid: 3000, totalOutstanding: 0, '2026-27_billed': 3000, '2026-27_paid': 3000, '2026-27_balance': 0 },
  ],
  years: ['2026-27'],
  stats: { totalBilled: 9000, totalCollected: 5000, outstanding: 4000 },
  yearlyTotals: [{ financialYear: '2026-27', totalBilled: 9000, totalCollected: 5000, outstanding: 4000 }],
}

async function parse(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf as unknown as ArrayBuffer)
  return wb
}

describe('CHG3-008 payload builder', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('maps summary to Electron payload shape with per-year unit counts', async () => {
    mockedSummary.mockResolvedValue(SUMMARY)
    ;(prisma.project.findUnique as unknown as jest.Mock).mockResolvedValue({ name: 'Beverly' })
    const p = await buildFinancialExportData([1012], 1012, {})
    expect(p.rows).toHaveLength(2)
    expect(p.rows[0].project_name).toBe('Beverly')
    expect(p.rows[0].total_billed).toBe(6000)
    expect(p.yearlyTotals).toEqual([{ year: '2026-27', billed: 9000, paid: 5000, balance: 4000, unitCount: 2 }])
    expect(p.selectedProjectName).toBe('Beverly')
    expect(p.hasActiveFilters).toBe(true)
  })

  it('403 on cross-project projectId', async () => {
    await expect(buildFinancialExportData([1011], 1012, {})).rejects.toMatchObject({ statusCode: 403 })
    expect(mockedSummary).not.toHaveBeenCalled()
  })

  it('filename conventions mirror desktop intent', () => {
    expect(financialExportFilename(undefined, false, new Date('2026-09-24T10:00:00'))).toBe('Financial_Report_2026-09-24.xlsx')
    expect(financialExportFilename(undefined, true, new Date('2026-09-24T10:00:00'))).toBe('Filtered_Report_2026-09-24.xlsx')
    expect(financialExportFilename('Beverly', true, new Date('2026-09-24T10:00:00'))).toBe('Beverly_Report_2026-09-24.xlsx')
  })
})

describe('CHG3-008 workbook renderer', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('renders Electron-equivalent workbook (sheets, headers, totals)', async () => {
    mockedSummary.mockResolvedValue(SUMMARY)
    ;(prisma.project.findUnique as unknown as jest.Mock).mockResolvedValue({ name: 'Beverly' })
    const payload = await buildFinancialExportData([1012], 1012, {})
    const buf = await renderFinancialReportExcel(payload)
    expect(buf.length).toBeGreaterThan(3000)
    const wb = await parse(buf)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Filtered Financial Report', 'Yearly Summary'])
    const ws = wb.getWorksheet('Filtered Financial Report')!
    let headerValues: unknown[] = []
    ws.eachRow((row) => {
      const vals = row.values as unknown[]
      if (vals.includes('Project')) headerValues = vals
    })
    expect(headerValues).toContain('Project')
    expect(headerValues).toContain('Total Outstanding')
    expect(headerValues).toContain('2026-27 - Billed')
    const texts = ws.getColumn(1).values as unknown[]
    expect(texts).toContain('FILTERED FINANCIAL REPORT')
    expect(texts).toContain('GRAND TOTAL')
    const sum = wb.getWorksheet('Yearly Summary')!
    const years = sum.getColumn(1).values as unknown[]
    expect(years).toContain('2026-27')
    expect(years).toContain('GRAND TOTAL')
  })

  it('renders valid empty workbook (headers + zero totals, no crash)', async () => {
    mockedSummary.mockResolvedValue({ rows: [], years: ['2026-27'], stats: { totalBilled: 0, totalCollected: 0, outstanding: 0 }, yearlyTotals: [{ financialYear: '2026-27', totalBilled: 0, totalCollected: 0, outstanding: 0 }] })
    ;(prisma.project.findUnique as unknown as jest.Mock).mockResolvedValue(null)
    const payload = await buildFinancialExportData(null, undefined, { searchText: 'zzz-no-match' })
    const buf = await renderFinancialReportExcel(payload)
    const wb = await parse(buf)
    expect(wb.getWorksheet('Filtered Financial Report')).toBeDefined()
    expect(payload.rows).toHaveLength(0)
  })
})
