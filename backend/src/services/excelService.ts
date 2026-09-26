/**
 * Server-side Excel export (CHG3-008) — exceljs, same library as the Electron
 * reference (ReportExportService). Workbook structure, sheets, columns,
 * headers, totals, filter rows, and styling mirror the desktop exporter.
 * Data is computed server-side from authoritative records (getFinancialReport);
 * no client-provided amounts are trusted. Strictly read-only.
 */
import ExcelJS from 'exceljs'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { getFinancialReport } from './reportService'

export interface FinancialExportFilters {
  searchText?: string
  selectedUnitType?: string | null
  selectedStatus?: string | null
  outstandingMin?: number | null
  outstandingMax?: number | null
}

export interface YearlyTotal {
  year: string
  billed: number
  paid: number
  balance: number
  unitCount: number
}

export interface ExportPayload {
  rows: Record<string, string | number>[]
  years: string[]
  yearlyTotals: YearlyTotal[]
  stats: { totalBilled: number; totalCollected: number; outstanding: number }
  selectedProjectName?: string
  hasActiveFilters: boolean
  selectedUnitType?: string | null
  selectedStatus?: string | null
  searchText?: string
  outstandingRange?: [number | null, number | null]
  generatedAt: string
}

/**
 * Build the Electron-equivalent export payload from the authoritative
 * financial summary. Enforces single-project isolation when projectId is set.
 */
export async function buildFinancialExportData(
  projectIds: number[] | null | undefined,
  projectId: number | undefined,
  filters: FinancialExportFilters,
): Promise<ExportPayload> {
  if (projectId && projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied', 'FORBIDDEN')
  }

  const summary = (await getFinancialReport(projectIds, projectId, {
    searchText: filters.searchText || undefined,
    unitType: filters.selectedUnitType || undefined,
    status: filters.selectedStatus || undefined,
    outstandingMin: filters.outstandingMin,
    outstandingMax: filters.outstandingMax,
  })) as {
    rows: Record<string, unknown>[]
    years: string[]
    stats: { totalBilled: number; totalCollected: number; outstanding: number }
    yearlyTotals: { financialYear: string; totalBilled: number; totalCollected: number; outstanding: number }[]
  }

  const rows = summary.rows.map((r) => {
    const row: Record<string, string | number> = {
      project_name: String(r.projectName ?? ''),
      unit_number: String(r.unitNumber ?? ''),
      owner_name: String(r.ownerName ?? ''),
      unit_type: String(r.unitType ?? ''),
      unit_status: String(r.status ?? ''),
      total_billed: Number(r.totalBilled ?? 0),
      total_paid: Number(r.totalPaid ?? 0),
      outstanding: Number(r.totalOutstanding ?? 0),
    }
    for (const y of summary.years) {
      row[y] = {
        billed: Number(r[`${y}_billed`] ?? 0),
        paid: Number(r[`${y}_paid`] ?? 0),
        balance: Number(r[`${y}_balance`] ?? 0),
      } as unknown as string | number
    }
    return row
  })

  const yearlyTotals: YearlyTotal[] = summary.yearlyTotals.map((t) => ({
    year: t.financialYear,
    billed: Number(t.totalBilled ?? 0),
    paid: Number(t.totalCollected ?? 0),
    balance: Number(t.outstanding ?? 0),
    unitCount: rows.filter((r) => Number((r[t.financialYear] as unknown as { billed: number }).billed ?? 0) > 0).length,
  }))

  let selectedProjectName: string | undefined
  if (projectId) {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { name: true } })
    selectedProjectName = project?.name
  }

  const hasActiveFilters = Boolean(
    projectId || filters.searchText || filters.selectedUnitType || filters.selectedStatus ||
    filters.outstandingMin != null || filters.outstandingMax != null,
  )
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const generatedAt = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`

  return {
    rows,
    years: summary.years,
    yearlyTotals,
    stats: {
      totalBilled: Number(summary.stats.totalBilled ?? 0),
      totalCollected: Number(summary.stats.totalCollected ?? 0),
      outstanding: Number(summary.stats.outstanding ?? 0),
    },
    selectedProjectName,
    hasActiveFilters,
    selectedUnitType: filters.selectedUnitType ?? null,
    selectedStatus: filters.selectedStatus ?? null,
    searchText: filters.searchText || undefined,
    outstandingRange: [filters.outstandingMin ?? null, filters.outstandingMax ?? null],
    generatedAt,
  }
}

function sanitizeFilenamePart(name: string): string {
  return name.split('').filter((c) => !/[<>:"/\\|?*]/.test(c) && c.charCodeAt(0) >= 32).join('').trim().replace(/\s+/g, '_')
}

export function financialExportFilename(selectedProjectName: string | undefined, hasActiveFilters: boolean, now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  if (hasActiveFilters) {
    const clean = selectedProjectName ? sanitizeFilenamePart(selectedProjectName) : ''
    if (clean) return `${clean}_Report_${date}.xlsx`
    return `Filtered_Report_${date}.xlsx`
  }
  return `Financial_Report_${date}.xlsx`
}

/** Faithful port of Electron's exportFinancialReportToExcel (buffer instead of save dialog). */
export async function renderFinancialReportExcel(payload: {
  rows: Record<string, string | number>[]
  years: string[]
  yearlyTotals: YearlyTotal[]
  stats: { totalBilled: number; totalCollected: number; outstanding: number }
  selectedProjectName?: string
  hasActiveFilters: boolean
  selectedUnitType?: string | null
  selectedStatus?: string | null
  searchText?: string
  outstandingRange?: [number | null, number | null]
  generatedAt: string
}): Promise<Buffer> {
  const { rows, years, yearlyTotals, stats, selectedProjectName, hasActiveFilters, selectedUnitType, selectedStatus, searchText, outstandingRange, generatedAt } = payload

  const workbook = new ExcelJS.Workbook()
  const worksheetName = hasActiveFilters ? 'Filtered Financial Report' : 'Financial Report'
  const worksheet = workbook.addWorksheet(worksheetName)
  const summarySheet = workbook.addWorksheet('Yearly Summary')

  summarySheet.columns = [
    { header: 'Financial Year', key: 'year', width: 20 },
    { header: 'Units Billed', key: 'unitCount', width: 15 },
    { header: 'Total Billed', key: 'billed', width: 15 },
    { header: 'Total Collected', key: 'paid', width: 15 },
    { header: 'Outstanding', key: 'balance', width: 15 },
    { header: 'Collection %', key: 'collectionRate', width: 15 },
  ]

  for (const total of yearlyTotals) {
    const collectionRate = total.billed > 0 ? (total.paid / total.billed) * 100 : 0
    summarySheet.addRow({
      year: total.year,
      unitCount: total.unitCount,
      billed: total.billed,
      paid: total.paid,
      balance: total.balance,
      collectionRate: `${collectionRate.toFixed(1)}%`,
    })
  }

  summarySheet.addRow({})
  const totalRow = summarySheet.addRow({
    year: 'GRAND TOTAL',
    unitCount: yearlyTotals.reduce((sum, item) => sum + item.unitCount, 0),
    billed: yearlyTotals.reduce((sum, item) => sum + item.billed, 0),
    paid: yearlyTotals.reduce((sum, item) => sum + item.paid, 0),
    balance: yearlyTotals.reduce((sum, item) => sum + item.balance, 0),
    collectionRate: `${stats.totalBilled > 0 ? ((stats.totalCollected / stats.totalBilled) * 100).toFixed(1) : '0.0'}%`,
  })
  totalRow.font = { bold: true }
  totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } }

  const columns: Array<{ header: string; key: string; width: number }> = [
    { header: 'Project', key: 'Project', width: 20 },
    { header: 'Unit', key: 'Unit', width: 15 },
    { header: 'Owner', key: 'Owner', width: 25 },
    { header: 'Type', key: 'Type', width: 10 },
    { header: 'Status', key: 'Status', width: 10 },
  ]
  for (const year of years) {
    columns.push({ header: `${year} - Billed`, key: `${year}_Billed`, width: 15 })
    columns.push({ header: `${year} - Paid`, key: `${year}_Paid`, width: 15 })
    columns.push({ header: `${year} - Balance`, key: `${year}_Balance`, width: 15 })
  }
  columns.push({ header: 'Total Billed', key: 'Total_Billed', width: 15 })
  columns.push({ header: 'Total Paid', key: 'Total_Paid', width: 15 })
  columns.push({ header: 'Total Outstanding', key: 'Total_Outstanding', width: 15 })
  worksheet.columns = columns

  const filterSummaryRows: string[][] = []
  if (hasActiveFilters) {
    filterSummaryRows.push(['FILTERED FINANCIAL REPORT'])
    filterSummaryRows.push([`Generated: ${generatedAt}`])
    if (selectedProjectName) filterSummaryRows.push([`Project: ${selectedProjectName}`])
    if (selectedUnitType) filterSummaryRows.push([`Unit Type: ${selectedUnitType}`])
    if (selectedStatus) filterSummaryRows.push([`Status: ${selectedStatus}`])
    if (searchText) filterSummaryRows.push([`Search: "${searchText}"`])
    if (outstandingRange?.[0] !== null || outstandingRange?.[1] !== null) {
      filterSummaryRows.push([
        `Outstanding Range: ${outstandingRange?.[0] !== null ? `Rs. ${outstandingRange?.[0]}` : 'Any'} - ${outstandingRange?.[1] !== null ? `Rs. ${outstandingRange?.[1]}` : 'Any'}`,
      ])
    }
    filterSummaryRows.push([''])
  }
  if (filterSummaryRows.length > 0) {
    worksheet.insertRows(1, filterSummaryRows)
  }

  rows.forEach((row) => {
    const exportRow: Record<string, string | number> = {
      Project: row.project_name,
      Unit: row.unit_number,
      Owner: row.owner_name,
      Type: row.unit_type,
      Status: row.unit_status,
      Total_Billed: row.total_billed,
      Total_Paid: row.total_paid,
      Total_Outstanding: row.outstanding,
    }
    for (const year of years) {
      const yearData = row[year] as unknown as { billed?: number; paid?: number; balance?: number } | undefined
      exportRow[`${year}_Billed`] = yearData?.billed || 0
      exportRow[`${year}_Paid`] = yearData?.paid || 0
      exportRow[`${year}_Balance`] = yearData?.balance || 0
    }
    worksheet.addRow(exportRow)
  })

  const summaryRow = worksheet.addRow({})
  summaryRow.getCell('Project').value = 'GRAND TOTAL'
  summaryRow.getCell('Project').font = { bold: true }
  for (const year of years) {
    const total = yearlyTotals.find((item) => item.year === year)
    summaryRow.getCell(`${year}_Billed`).value = total?.billed || 0
    summaryRow.getCell(`${year}_Paid`).value = total?.paid || 0
    summaryRow.getCell(`${year}_Balance`).value = total?.balance || 0
    summaryRow.getCell(`${year}_Billed`).font = { bold: true }
    summaryRow.getCell(`${year}_Paid`).font = { bold: true }
    summaryRow.getCell(`${year}_Balance`).font = { bold: true }
  }
  summaryRow.getCell('Total_Billed').value = stats.totalBilled
  summaryRow.getCell('Total_Paid').value = stats.totalCollected
  summaryRow.getCell('Total_Outstanding').value = stats.outstanding
  summaryRow.getCell('Total_Billed').font = { bold: true }
  summaryRow.getCell('Total_Paid').font = { bold: true }
  summaryRow.getCell('Total_Outstanding').font = { bold: true }

  const headerRowNumber = filterSummaryRows.length + 1
  worksheet.getRow(headerRowNumber).font = { bold: true }
  worksheet.getRow(headerRowNumber).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } }
  summarySheet.getRow(1).font = { bold: true }
  summarySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } }

  const buffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(buffer)
}
