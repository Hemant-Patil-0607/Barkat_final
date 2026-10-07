/**
 * Excel import service (CHG3-009) — server-side, transactional, read-before-write.
 *
 * Mirrors Electron's import semantics (UnitService.importUnits / importLedger,
 * worker importUnits, standardWorkbook ledger shaping):
 * - file parsing (.xlsx via exceljs, .xls/.csv via SheetJS — same split as desktop)
 * - header normalization (trimmed, empty→ColumnN, case-insensitive dupe suffix)
 * - cell normalization (richText/formula/Date/hyperlink handling)
 * - strict per-row validation with COMPLETE error lists (dry-run preview)
 * - commit inside a single Prisma transaction: any failure rolls back everything
 *
 * Standard-workbook full project import (project/rates/payments orchestration)
 * is explicitly deferred (recorded in CHG3-009 report); the primitives it needs
 * (units upsert + ledger upsert) are delivered here.
 */
import ExcelJS from 'exceljs'
import * as XLSX from 'xlsx'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { normalizeMoney } from '../utils/money'

const MAX_IMPORT_ROWS = 5000
const IMPORTABLE_EXTENSIONS = ['.xlsx', '.xls', '.csv'] as const

export interface ImportRowError {
  index: number
  unitNumber: string
  message: string
}

export interface ImportPreviewRow {
  index: number
  unitNumber: string
  action: 'create' | 'update' | 'skip'
  errors: string[]
  warnings: string[]
}

export interface ImportPreview {
  mode: 'units' | 'ledger'
  projectId: number
  totalRows: number
  validRows: number
  errorRows: number
  skippedRows: number
  rows: ImportPreviewRow[]
  errors: ImportRowError[]
}

export interface ImportCommitResult {
  mode: 'units' | 'ledger'
  projectId: number
  created: number
  updated: number
  skipped: number
  lettersUpserted?: number
}

// ---------------------------------------------------------------------------
// Normalizers (mirror UnitService exactly)
// ---------------------------------------------------------------------------

function sanitizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim()
}

function normalizeUnitStatus(status: unknown): string {
  const n = sanitizeText(status).toLowerCase()
  if (!n || n === 'sold' || n === 'active' || n === 'occupied') return 'Sold'
  if (n === 'unsold' || n === 'inactive') return 'Unsold'
  if (n === 'vacant') return 'Vacant'
  return sanitizeText(status) || 'Sold'
}

function normalizeUnitType(unitType: unknown): string {
  const n = sanitizeText(unitType).toLowerCase()
  if (!n || n === 'flat' || n === 'bungalow') return 'Bungalow'
  if (n === 'plot') return 'Plot'
  if (n === 'garden') return 'Garden'
  return sanitizeText(unitType) || 'Bungalow'
}

function normalizeIsoDate(value: unknown): string | null {
  const raw = sanitizeText(value)
  if (!raw) return null
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const slash = raw.match(/^(\d{4})\/(\d{2})\/(\d{2})$/)
  if (slash) return `${slash[1]}-${slash[2]}-${slash[3]}`
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10)
}

function normalizeSectorCode(sectorCode: unknown, unitNumber: string): string | null {
  const explicit = String(sectorCode ?? '').trim()
  if (explicit) return explicit.toUpperCase()
  const num = String(unitNumber || '').trim()
  const hy = num.indexOf('-')
  if (hy > 0) return num.slice(0, hy).trim().toUpperCase()
  const sl = num.indexOf('/')
  if (sl > 0) return num.slice(0, sl).trim().toUpperCase()
  return null
}

function isValidFinancialYear(fy: unknown): boolean {
  return /^\d{4}-\d{2}$/.test(sanitizeText(fy))
}

// ---------------------------------------------------------------------------
// File parsing (mirror excelReader split: exceljs for .xlsx, SheetJS for .xls/.csv)
// ---------------------------------------------------------------------------

function normalizeHeaderCell(text: string, colNumber: number, seen: Map<string, number>): string {
  const base = text.trim() || `Column${colNumber}`
  const key = base.toLowerCase()
  const count = seen.get(key) || 0
  seen.set(key, count + 1)
  return count === 0 ? base : `${base}_${count}`
}

function excelJsCellValue(value: ExcelJS.CellValue): unknown {
  let v: unknown = value
  if (v && typeof v === 'object' && 'richText' in (v as Record<string, unknown>)) {
    v = ((v as unknown as { richText: { text: string }[] }).richText.map((rt) => rt.text).join(''))
  }
  if (v && typeof v === 'object' && 'result' in (v as Record<string, unknown>)) {
    v = ((v as unknown as { result: unknown }).result ?? null)
  }
  if (v instanceof Date) v = v.toISOString()
  if (v && typeof v === 'object' && 'hyperlink' in (v as Record<string, unknown>)) {
    const h = v as unknown as { text?: string; hyperlink?: string }
    v = h.text || h.hyperlink
  }
  return v ?? ''
}

function readExcelJsSheet(ws: ExcelJS.Worksheet): Record<string, unknown>[] {
  const headers: Record<number, string> = {}
  const seen = new Map<string, number>()
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber] = normalizeHeaderCell(cell.text ? String(cell.text) : '', colNumber, seen)
  })
  const rows: Record<string, unknown>[] = []
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return
    const obj: Record<string, unknown> = {}
    for (const col of Object.keys(headers).map(Number)) {
      obj[headers[col]] = excelJsCellValue(row.getCell(col).value)
    }
    rows.push(obj)
  })
  return rows
}

async function parseXlsx(buffer: Buffer): Promise<{ sheetName: string; rows: Record<string, unknown>[] }> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
  if (workbook.worksheets.length === 0) throw new AppError(400, 'The file is empty or has no worksheets.', 'VALIDATION_ERROR')
  const ws = workbook.worksheets[0]
  return { sheetName: ws.name, rows: readExcelJsSheet(ws) }
}

/** Multi-sheet parse for standard-workbook imports (all sheets, same normalization). */
export async function parseWorkbookSheets(buffer: Buffer, filename: string): Promise<Record<string, Record<string, unknown>[]>> {
  if (!buffer || buffer.length === 0) throw new AppError(400, 'Uploaded file is empty.', 'VALIDATION_ERROR')
  const lower = String(filename || '').toLowerCase()
  const ext = IMPORTABLE_EXTENSIONS.find((e) => lower.endsWith(e))
  if (!ext) {
    throw new AppError(400, `Unsupported file type. Use one of: ${IMPORTABLE_EXTENSIONS.join(', ')}.`, 'VALIDATION_ERROR')
  }
  if (ext === '.xlsx') {
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
    if (workbook.worksheets.length === 0) throw new AppError(400, 'The file is empty or has no worksheets.', 'VALIDATION_ERROR')
    return Object.fromEntries(workbook.worksheets.map((ws) => [ws.name, readExcelJsSheet(ws)]))
  }
  const workbook = XLSX.read(buffer, { type: 'buffer' })
  if (workbook.SheetNames.length === 0) throw new AppError(400, 'The file is empty or has no worksheets.', 'VALIDATION_ERROR')
  if (ext === '.csv') {
    const first = workbook.SheetNames[0]
    return { [first]: XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[first], { defval: '' }) }
  }
  return Object.fromEntries(workbook.SheetNames.map((name) => [name, XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[name], { defval: '' })]))
}

function parseLegacy(buffer: Buffer): { sheetName: string; rows: Record<string, unknown>[] } {
  const workbook = XLSX.read(buffer, { type: 'buffer' })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) throw new AppError(400, 'The file is empty or has no worksheets.', 'VALIDATION_ERROR')
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: '' })
  return { sheetName, rows }
}

/** Header lookup: exact, then case/space/underscore-insensitive, then aliases. */
function field(row: Record<string, unknown>, aliases: string[]): unknown {
  for (const a of aliases) {
    if (row[a] !== undefined) return row[a]
  }
  const norm = (s: string): string => s.toLowerCase().replace(/[\s_]+/g, '')
  const keys = Object.keys(row)
  for (const a of aliases) {
    const hit = keys.find((k) => norm(k) === norm(a))
    if (hit) return row[hit]
  }
  return undefined
}

const UNIT_ALIASES: Record<string, string[]> = {
  unit_number: ['unit_number', 'unit number', 'plot_code', 'plot code', 'plot_number', 'plot number'],
  owner_name: ['owner_name', 'owner name', 'owner'],
  area_sqft: ['area_sqft', 'area', 'area sqft', 'sqft'],
  unit_type: ['unit_type', 'unit type', 'type'],
  sector_code: ['sector_code', 'sector code', 'sector'],
  contact_number: ['contact_number', 'contact number', 'contact', 'phone', 'mobile'],
  email: ['email', 'e-mail'],
  status: ['status'],
  penalty: ['penalty', 'penalty_amount'],
  billing_address: ['billing_address', 'billing address'],
  resident_address: ['resident_address', 'resident address'],
}

export async function parseImportFile(buffer: Buffer, filename: string): Promise<{ sheetName: string; rows: Record<string, unknown>[] }> {
  if (!buffer || buffer.length === 0) throw new AppError(400, 'Uploaded file is empty.', 'VALIDATION_ERROR')
  const lower = String(filename || '').toLowerCase()
  const ext = IMPORTABLE_EXTENSIONS.find((e) => lower.endsWith(e))
  if (!ext) {
    throw new AppError(400, `Unsupported file type. Use one of: ${IMPORTABLE_EXTENSIONS.join(', ')}.`, 'VALIDATION_ERROR')
  }
  if (ext === '.xlsx') return parseXlsx(buffer)
  return parseLegacy(buffer)
}

// ---------------------------------------------------------------------------
// Units validation + commit (mirror importUnits strict rules)
// ---------------------------------------------------------------------------

export interface ValidatedUnit {
  index: number
  unitNumber: string
  ownerName: string
  areaSqft: number
  unitType: string
  sectorCode: string | null
  contactNumber: string
  email: string
  status: string
  penalty: number
  billingAddress: string
  residentAddress: string
}

export function validateUnitRows(rows: Record<string, unknown>[]): { valid: ValidatedUnit[]; errors: ImportRowError[] } {
  const valid: ValidatedUnit[] = []
  const errors: ImportRowError[] = []
  rows.forEach((row, i) => {
    const n = i + 1
    const unitNumber = sanitizeText(field(row, UNIT_ALIASES.unit_number))
    const ownerName = sanitizeText(field(row, UNIT_ALIASES.owner_name))
    const areaSqft = Number(field(row, UNIT_ALIASES.area_sqft))
    const rowErrors: string[] = []
    if (!unitNumber) rowErrors.push(`Row ${n}: unit number is required`)
    if (!ownerName) rowErrors.push(`Row ${n}: owner name is required`)
    if (!Number.isFinite(areaSqft) || areaSqft <= 0) rowErrors.push(`Row ${n}: area must be greater than 0`)
    if (rowErrors.length > 0) {
      for (const m of rowErrors) errors.push({ index: n, unitNumber, message: m })
      return
    }
    valid.push({
      index: n,
      unitNumber,
      ownerName,
      areaSqft,
      unitType: normalizeUnitType(field(row, UNIT_ALIASES.unit_type)),
      sectorCode: normalizeSectorCode(field(row, UNIT_ALIASES.sector_code), unitNumber),
      contactNumber: sanitizeText(field(row, UNIT_ALIASES.contact_number)),
      email: sanitizeText(field(row, UNIT_ALIASES.email)),
      status: normalizeUnitStatus(field(row, UNIT_ALIASES.status)),
      penalty: Number(field(row, UNIT_ALIASES.penalty)) || 0,
      billingAddress: sanitizeText(field(row, UNIT_ALIASES.billing_address)),
      residentAddress: sanitizeText(field(row, UNIT_ALIASES.resident_address)),
    })
  })
  return { valid, errors }
}

type TxClient = Pick<typeof prisma, 'unit'>

async function commitUnits(tx: TxClient, projectId: number, units: ValidatedUnit[]): Promise<{ created: number; updated: number }> {
  let created = 0
  let updated = 0
  for (const u of units) {
    const existing = await tx.unit.findUnique({ where: { projectId_unitNumber: { projectId, unitNumber: u.unitNumber } } })
    const data = {
      sectorCode: u.sectorCode,
      unitType: u.unitType,
      areaSqft: u.areaSqft,
      ownerName: u.ownerName,
      contactNumber: u.contactNumber,
      email: u.email,
      status: u.status,
      penalty: u.penalty,
      billingAddress: u.billingAddress,
      residentAddress: u.residentAddress,
    }
    if (existing) {
      await tx.unit.update({ where: { id: existing.id }, data })
      updated++
    } else {
      await tx.unit.create({ data: { projectId, unitNumber: u.unitNumber, ...data } })
      created++
    }
  }
  return { created, updated }
}

// ---------------------------------------------------------------------------
// Ledger shaping + validation + commit (mirror importLedger)
// ---------------------------------------------------------------------------

const KNOWN_ADDON_LABELS: Record<string, string> = {
  natax: 'NA Tax', roadna: 'Road & NA Charges', rdna: 'Road & NA Charges',
  roadnacharges: 'Road & NA Charges', cable: 'Cable', gst: 'GST',
  pipereplacement: 'Pipe Replacement', latepaymentcharge: 'Late Payment Charge',
  latepaymentcharges: 'Late Payment Charge', solarcontributionasperagm: 'Solar Contribution as per AGM',
}
const LEDGER_CORE = new Set([
  'projectname', 'projectname2', 'project', 'name', 'sectorcode', 'sector', 'unitnumber',
  'unitnumber2', 'plotcode', 'plotcode2', 'plotnumber', 'plotnumber2', 'financialyear',
  'financialyear2', 'maintenanceamount', 'baseamount', 'arrears', 'discountamount',
  'finalamount', 'duedate', 'remarks', 'remark', 'notes', 'note', 'otherchargename',
  'otherchargeamount', 'penalty', 'penaltyamount', 'ownername', 'owner', 'are asqft',
  'areasqft', 'area', 'unittype', 'type', 'contactnumber', 'contact', 'phone', 'mobile',
  'email', 'status', 'billingaddress', 'residentaddress',
])

export interface ShapedLedgerYear {
  financial_year: string
  base_amount: number
  arrears: number
  discount_amount: number
  final_amount: number
  due_date: string | null
  penalty: number
  add_ons: { name: string; amount: number }[]
}

export interface ShapedLedgerRow {
  index: number
  unit_number: string
  owner_name: string
  area_sqft: number
  unit_type: string
  sector_code: string | null
  contact_number: string
  email: string
  status: string
  penalty: number
  billing_address: string
  resident_address: string
  years: ShapedLedgerYear[]
}

function shapeFlatLedgerRow(row: Record<string, unknown>, index: number): { shaped: ShapedLedgerRow | null; errors: string[] } {
  const n = index + 1
  const errors: string[] = []
  const unitNumber = sanitizeText(field(row, UNIT_ALIASES.unit_number))
  if (!unitNumber) {
    errors.push(`Row ${n}: Missing Unit Number - Please check your Excel file and ensure this column is filled`)
    return { shaped: null, errors }
  }
  const fyRaw = field(row, ['financial_year', 'financial year'])
  const fy = sanitizeText(fyRaw)
  let years: ShapedLedgerYear[] = []
  if (fy) {
    if (!isValidFinancialYear(fy)) {
      errors.push(`Row ${n}: invalid financial year "${fy}" (expected YYYY-YY)`)
      return { shaped: null, errors }
    }
    const addOns: { name: string; amount: number }[] = []
    for (const key of Object.keys(row)) {
      const loose = key.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (LEDGER_CORE.has(loose)) continue
      const label = KNOWN_ADDON_LABELS[loose]
      const amount = normalizeMoney(Number(field(row, [key])))
      if (!label) continue
      if (amount > 0) addOns.push({ name: label, amount })
    }
    const otherName = sanitizeText(field(row, ['other_charge_name', 'other charge name']))
    const otherAmount = normalizeMoney(Number(field(row, ['other_charge_amount', 'other charge amount'])))
    if (otherName && otherAmount > 0) addOns.push({ name: otherName, amount: otherAmount })
    const yearPenalty = normalizeMoney(Number(field(row, ['penalty', 'penalty_amount'])))
    if (yearPenalty > 0) addOns.push({ name: 'Penalty', amount: yearPenalty })
    years = [{
      financial_year: fy,
      base_amount: normalizeMoney(Number(field(row, ['maintenance_amount', 'maintenance amount', 'base_amount', 'base amount']))),
      arrears: normalizeMoney(Number(field(row, ['arrears']))),
      discount_amount: normalizeMoney(Number(field(row, ['discount_amount', 'discount amount']))),
      final_amount: Number(field(row, ['final_amount', 'final amount'])) || 0,
      due_date: normalizeIsoDate(field(row, ['due_date', 'due date'])),
      penalty: yearPenalty,
      add_ons: addOns,
    }]
  }
  return {
    shaped: {
      index: n,
      unit_number: unitNumber,
      owner_name: sanitizeText(field(row, UNIT_ALIASES.owner_name)) || 'Unknown',
      area_sqft: Number(field(row, UNIT_ALIASES.area_sqft)) || 1000,
      unit_type: normalizeUnitType(field(row, UNIT_ALIASES.unit_type)),
      sector_code: normalizeSectorCode(field(row, UNIT_ALIASES.sector_code), unitNumber),
      contact_number: sanitizeText(field(row, UNIT_ALIASES.contact_number)),
      email: sanitizeText(field(row, UNIT_ALIASES.email)),
      status: normalizeUnitStatus(field(row, UNIT_ALIASES.status)),
      penalty: normalizeMoney(Number(field(row, UNIT_ALIASES.penalty))),
      billing_address: sanitizeText(field(row, UNIT_ALIASES.billing_address)),
      resident_address: sanitizeText(field(row, UNIT_ALIASES.resident_address)),
      years,
    },
    errors,
  }
}

export function validateLedgerRows(rows: Record<string, unknown>[]): { shaped: ShapedLedgerRow[]; errors: ImportRowError[] } {
  const shaped: ShapedLedgerRow[] = []
  const errors: ImportRowError[] = []
  rows.forEach((row, i) => {
    const { shaped: s, errors: e } = shapeFlatLedgerRow(row, i)
    for (const m of e) errors.push({ index: i + 1, unitNumber: sanitizeText(field(row, UNIT_ALIASES.unit_number)), message: m })
    if (s) shaped.push(s)
  })
  return { shaped, errors }
}

export async function commitLedger(
  tx: Pick<typeof prisma, 'unit' | 'maintenanceLetter' | 'addOn'>,
  projectId: number,
  rows: ShapedLedgerRow[],
): Promise<{ created: number; updated: number; lettersUpserted: number }> {
  let created = 0
  let updated = 0
  let lettersUpserted = 0
  for (const row of rows) {
    const existing = await tx.unit.findUnique({ where: { projectId_unitNumber: { projectId, unitNumber: row.unit_number } } })
    let unitId: number
    if (existing) {
      await tx.unit.update({
        where: { id: existing.id },
        data: {
          ...(row.owner_name !== 'Unknown' ? { ownerName: row.owner_name } : {}),
          ...(row.penalty ? { penalty: row.penalty } : {}),
          ...(row.contact_number ? { contactNumber: row.contact_number } : {}),
          ...(row.email ? { email: row.email } : {}),
          unitType: row.unit_type,
          ...(row.area_sqft && row.area_sqft > 0 ? { areaSqft: row.area_sqft } : {}),
          ...(row.status ? { status: row.status } : {}),
          sectorCode: row.sector_code,
          ...(row.billing_address ? { billingAddress: row.billing_address } : {}),
          ...(row.resident_address ? { residentAddress: row.resident_address } : {}),
        },
      })
      unitId = existing.id
      updated++
    } else {
      const createdUnit = await tx.unit.create({
        data: {
          projectId,
          unitNumber: row.unit_number,
          sectorCode: row.sector_code,
          ownerName: row.owner_name,
          unitType: row.unit_type,
          areaSqft: row.area_sqft > 0 ? row.area_sqft : 1000,
          contactNumber: row.contact_number,
          email: row.email,
          status: row.status,
          penalty: row.penalty,
          billingAddress: row.billing_address,
          residentAddress: row.resident_address,
        },
      })
      unitId = createdUnit.id
      created++
    }

    for (const y of row.years) {
      const base = y.base_amount
      const arrears = y.arrears
      const addOnsTotal = y.add_ons.reduce((s, a) => s + a.amount, 0)
      if (base <= 0 && arrears === 0 && addOnsTotal === 0 && y.add_ons.length === 0 && y.discount_amount === 0 && !(y.final_amount > 0)) {
        continue
      }
      const calculated = base + arrears + addOnsTotal - y.discount_amount
      const finalAmount = y.final_amount > 0 ? y.final_amount : Math.max(calculated, 0)
      const letter = await tx.maintenanceLetter.upsert({
        where: { unitId_financialYear: { unitId, financialYear: y.financial_year } },
        update: {
          projectId, baseAmount: base, arrears, discountAmount: y.discount_amount,
          finalAmount, dueDate: y.due_date ? new Date(y.due_date) : null,
          status: 'Pending', isPaid: false, isSent: false,
        },
        create: {
          projectId, unitId, financialYear: y.financial_year,
          baseAmount: base, arrears, discountAmount: y.discount_amount,
          finalAmount, dueDate: y.due_date ? new Date(y.due_date) : null,
          status: 'Pending', isPaid: false, isSent: false,
        },
      })
      lettersUpserted++
      await tx.addOn.deleteMany({ where: { letterId: letter.id } })
      for (const a of y.add_ons) {
        await tx.addOn.create({ data: { letterId: letter.id, addonName: a.name, addonAmount: a.amount } })
      }
    }
  }
  return { created, updated, lettersUpserted }
}

// ---------------------------------------------------------------------------
// Top-level flows (project isolation + validate-gate + transaction)
// ---------------------------------------------------------------------------

async function ensureProject(projectId: number, projectIds?: number[] | null): Promise<void> {
  if (!Number.isFinite(projectId) || projectId <= 0) throw new AppError(400, 'Valid projectId is required', 'VALIDATION_ERROR')
  if (projectIds && !projectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
  if (!project) throw new AppError(404, `Project ID ${projectId} does not exist`, 'NOT_FOUND')
}

function toPreview(mode: 'units' | 'ledger', projectId: number, rows: { index: number; unitNumber: string }[], errors: ImportRowError[], perRowValid: Set<number>): ImportPreview {
  const errorIdx = new Set(errors.map((e) => e.index))
  return {
    mode,
    projectId,
    totalRows: rows.length,
    validRows: rows.filter((r) => !errorIdx.has(r.index)).length,
    errorRows: errorIdx.size,
    skippedRows: 0,
    rows: rows.map((r) => ({
      index: r.index,
      unitNumber: r.unitNumber,
      action: errorIdx.has(r.index) ? 'skip' : (perRowValid.has(r.index) ? 'update' : 'create'),
      errors: errors.filter((e) => e.index === r.index).map((e) => e.message),
      warnings: [],
    })),
    errors,
  }
}

export async function previewUnitsImport(projectId: number, rows: Record<string, unknown>[], projectIds?: number[] | null): Promise<ImportPreview> {
  await ensureProject(projectId, projectIds)
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError(413, `Import limited to ${MAX_IMPORT_ROWS} rows per file.`, 'VALIDATION_ERROR')
  const { valid, errors } = validateUnitRows(rows)
  const existing = await prisma.unit.findMany({ where: { projectId }, select: { unitNumber: true } })
  const existingSet = new Set(existing.map((u) => u.unitNumber))
  const validSet = new Set(valid.filter((v) => existingSet.has(v.unitNumber)).map((v) => v.index))
  const allRows = rows.map((r, i) => ({ index: i + 1, unitNumber: sanitizeText(field(r, UNIT_ALIASES.unit_number)) }))
  return toPreview('units', projectId, allRows, errors, validSet)
}

export async function commitUnitsImport(projectId: number, rows: Record<string, unknown>[], projectIds?: number[] | null): Promise<ImportCommitResult> {
  await ensureProject(projectId, projectIds)
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError(413, `Import limited to ${MAX_IMPORT_ROWS} rows per file.`, 'VALIDATION_ERROR')
  const { valid, errors } = validateUnitRows(rows)
  if (errors.length > 0) {
    throw new AppError(422, `Import validation failed:\n${errors.map((e) => e.message).join('\n')}`, 'VALIDATION_ERROR')
  }
  const result = await prisma.$transaction(async (tx) => commitUnits(tx as TxClient, projectId, valid))
  return { mode: 'units', projectId, created: result.created, updated: result.updated, skipped: 0 }
}

export async function previewLedgerImport(projectId: number, rows: Record<string, unknown>[], projectIds?: number[] | null): Promise<ImportPreview> {
  await ensureProject(projectId, projectIds)
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError(413, `Import limited to ${MAX_IMPORT_ROWS} rows per file.`, 'VALIDATION_ERROR')
  const { shaped, errors } = validateLedgerRows(rows)
  const existing = await prisma.unit.findMany({ where: { projectId }, select: { unitNumber: true } })
  const existingSet = new Set(existing.map((u) => u.unitNumber))
  const validSet = new Set(shaped.filter((s) => existingSet.has(s.unit_number)).map((s) => s.index))
  const allRows = rows.map((r, i) => ({ index: i + 1, unitNumber: sanitizeText(field(r, UNIT_ALIASES.unit_number)) }))
  return toPreview('ledger', projectId, allRows, errors, validSet)
}

export async function commitLedgerImport(projectId: number, rows: Record<string, unknown>[], projectIds?: number[] | null): Promise<ImportCommitResult> {
  await ensureProject(projectId, projectIds)
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError(413, `Import limited to ${MAX_IMPORT_ROWS} rows per file.`, 'VALIDATION_ERROR')
  const { shaped, errors } = validateLedgerRows(rows)
  if (errors.length > 0) {
    throw new AppError(422, `Import validation failed:\n${errors.map((e) => e.message).join('\n')}`, 'VALIDATION_ERROR')
  }
  const result = await prisma.$transaction(async (tx) => commitLedger(tx, projectId, shaped))
  return { mode: 'ledger', projectId, created: result.created, updated: result.updated, skipped: 0, lettersUpserted: result.lettersUpserted }
}

export async function importUnitsFile(buffer: Buffer, filename: string, projectId: number, dryRun: boolean, projectIds?: number[] | null): Promise<ImportPreview | ImportCommitResult> {
  const { rows } = await parseImportFile(buffer, filename)
  if (rows.length === 0) throw new AppError(400, 'The file contains no data rows.', 'VALIDATION_ERROR')
  return dryRun ? previewUnitsImport(projectId, rows, projectIds) : commitUnitsImport(projectId, rows, projectIds)
}

export async function importLedgerFile(buffer: Buffer, filename: string, projectId: number, dryRun: boolean, projectIds?: number[] | null): Promise<ImportPreview | ImportCommitResult> {
  const { rows } = await parseImportFile(buffer, filename)
  if (rows.length === 0) throw new AppError(400, 'The file contains no data rows.', 'VALIDATION_ERROR')
  return dryRun ? previewLedgerImport(projectId, rows, projectIds) : commitLedgerImport(projectId, rows, projectIds)
}
