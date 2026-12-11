/**
 * Standard-workbook import (CHG3-009) — server-side port of the desktop
 * standardWorkbook parser + importStandardWorkbookProject orchestration.
 *
 * Flow: multipart file → parse sheets (Project/Units/Ledger/Rates/Payments/
 * Sector_Payment_Config) → preview (warnings/blockers/counts, no writes) →
 * commit inside ONE Prisma transaction (project upsert + sectors + rates +
 * ledger + payments). Any validation failure aborts with zero writes.
 *
 * Pure-parser logic mirrors src/renderer/src/utils/standardWorkbook.ts exactly;
 * only the type imports changed (local interfaces instead of preload types).
 */
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import type { ShapedLedgerRow } from './importService'
import { provisionSocietyForProject } from './tenancyService'

// ---------------------------------------------------------------------------
// Types (mirror preload/types shapes, snake_case)
// ---------------------------------------------------------------------------

export interface WorkbookRateRow {
  financial_year: string
  unit_type: string
  rate_per_sqft: number
  na_tax_per_sqft?: number
  road_na_flat?: number
  cable_flat?: number
  gst_percent?: number
  penalty_percent?: number
  penalty_percentage?: number
  discount_percent?: number
  discount_percentage?: number
  due_date?: string
}

export interface WorkbookPaymentRow {
  unit_number: string
  sector_code?: string
  payment_date: string
  financial_year: string
  amount_paid: number
  payment_mode: string
  cheque_number?: string
  receipt_number?: string
  remarks?: string
}

export interface WorkbookImportYear {
  financial_year: string
  base_amount: number
  arrears?: number
  discount_amount?: number
  final_amount?: number
  due_date?: string
  penalty?: number
  add_ons?: { name: string; amount: number }[]
}

export interface WorkbookImportRow {
  unit_number: string
  sector_code?: string
  owner_name: string
  unit_type: string
  area_sqft: number
  contact_number?: string
  email?: string
  status?: string
  penalty?: number
  billing_address?: string
  resident_address?: string
  years?: WorkbookImportYear[]
}

export interface WorkbookSectorConfig {
  sector_code?: string
  account_name?: string
  bank_name?: string
  account_no?: string
  ifsc_code?: string
  branch?: string
  qr_code_path?: string
  letterhead_path?: string
}

export interface WorkbookProjectPayload {
  project: Record<string, unknown>
  sector_configs?: WorkbookSectorConfig[]
  rates?: WorkbookRateRow[]
  payments?: WorkbookPaymentRow[]
  rows: WorkbookImportRow[]
}

export interface WorkbookProjectPreview extends WorkbookProjectPayload {
  workbook_project_name: string
  sector_configs: WorkbookSectorConfig[]
  rows: WorkbookImportRow[]
  rates: WorkbookRateRow[]
  payments: WorkbookPaymentRow[]
  unit_count: number
  ledger_row_count: number
  letter_count: number
  rate_count: number
  payment_count: number
  sector_codes: string[]
  unit_types: string[]
  missing_contact_count: number
  missing_email_count: number
  warnings: string[]
  blockers: string[]
}

export interface WorkbookParseResult {
  projects: WorkbookProjectPreview[]
  workbook_warnings: string[]
  workbook_blockers: string[]
}

export interface WorkbookImportResult {
  project_id: number
  project_code: string
  project_name: string
  created: boolean
  imported_units: number
  imported_letters: number
  imported_rates: number
  imported_payments: number
  sector_configs_merged: boolean
}

// ---------------------------------------------------------------------------
// Parser helpers (mirror standardWorkbook.ts)
// ---------------------------------------------------------------------------

type SheetRows = Record<string, Record<string, unknown>[]>

const REQUIRED_SHEETS = ['Project', 'Units', 'Ledger']

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : String(v ?? '').trim())
const normalizeProjectKey = (v: unknown): string => text(v).toLowerCase()
const normalizeLooseKey = (v: unknown): string => text(v).toLowerCase().replace(/[^a-z0-9]/g, '')

const KNOWN_LEDGER_ADDON_FIELDS = [
  { label: 'NA Tax', keys: ['na_tax'] },
  { label: 'Road & NA Charges', keys: ['road_na', 'rd & na'] },
  { label: 'Cable', keys: ['cable'] },
  { label: 'GST', keys: ['gst'] },
  { label: 'Pipe Replacement', keys: ['pipe_replacement'] },
  { label: 'Late Payment Charge', keys: ['late_payment_charge', 'late payment charge', 'late payment charges'] },
] as const

const LEDGER_CANONICAL_ADDON_LABELS = new Map<string, string>([
  ['natax', 'NA Tax'], ['roadna', 'Road & NA Charges'], ['rdna', 'Road & NA Charges'],
  ['roadnacharges', 'Road & NA Charges'], ['cable', 'Cable'], ['gst', 'GST'],
  ['pipereplacement', 'Pipe Replacement'], ['latepaymentcharge', 'Late Payment Charge'],
  ['latepaymentcharges', 'Late Payment Charge'], ['solarcontributionasperagm', 'Solar Contribution as per AGM'],
])

const LEDGER_CORE_FIELD_KEYS = new Set(
  ['project_name', 'project name', 'project', 'name', 'sector_code', 'sector', 'unit_number',
    'unit number', 'plot_code', 'plot code', 'plot_number', 'plot number', 'financial_year',
    'financial year', 'maintenance_amount', 'base_amount', 'arrears', 'discount_amount',
    'final_amount', 'due_date', 'remarks', 'remark', 'notes', 'note', 'other_charge_name',
    'other charge name', 'other_charge_amount', 'other charge amount', 'penalty', 'penalty_amount']
    .map((k) => normalizeLooseKey(k)),
)
for (const f of KNOWN_LEDGER_ADDON_FIELDS) for (const k of f.keys) LEDGER_CORE_FIELD_KEYS.add(normalizeLooseKey(k))

const SMALL_LABEL_WORDS = new Set(['and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'per', 'the', 'to'])
const LABEL_ACRONYMS: Record<string, string> = { agm: 'AGM', gst: 'GST', na: 'NA' }

function formatLedgerAddOnLabel(header: unknown): string {
  const collapsed = text(header).replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  if (!collapsed) return 'Add-on'
  const canonical = LEDGER_CANONICAL_ADDON_LABELS.get(normalizeLooseKey(collapsed))
  if (canonical) return canonical
  return collapsed.toLowerCase().split(' ').map((word, i) => {
    if (!word) return ''
    if (LABEL_ACRONYMS[word]) return LABEL_ACRONYMS[word]
    if (i > 0 && SMALL_LABEL_WORDS.has(word)) return word
    return word.charAt(0).toUpperCase() + word.slice(1)
  }).join(' ')
}

function findSheet(wb: SheetRows, target: string): Record<string, unknown>[] | undefined {
  const key = Object.keys(wb).find((s) => s.trim().toLowerCase() === target.trim().toLowerCase())
  return key ? wb[key] : undefined
}

function isFinancialYear(v: string): boolean {
  return /^\d{4}-\d{2}$/.test(v)
}

function normalizeProjectStatus(v: unknown): string {
  const n = text(v).toLowerCase()
  if (!n || n === 'active') return 'Active'
  if (n === 'inactive') return 'Inactive'
  return text(v) || 'Active'
}

function normalizeUnitStatus(v: unknown): string {
  const n = text(v).toLowerCase()
  if (!n || n === 'active' || n === 'sold' || n === 'occupied') return 'Active'
  if (n === 'inactive' || n === 'unsold') return 'Inactive'
  if (n === 'vacant') return 'Vacant'
  return text(v) || 'Active'
}

function normalizeUnitType(v: unknown): string {
  const n = text(v).toLowerCase()
  if (!n || n === 'flat' || n === 'bungalow' || n === 'bmf') return 'Bungalow'
  if (n === 'plot') return 'Plot'
  if (n === 'garden') return 'Garden'
  return text(v) || 'Bungalow'
}

function normalizeTemplateType(v: unknown): string {
  const n = text(v).toLowerCase()
  if (!n || n === 'maintenance' || n === 'standard') return 'standard'
  if (n === 'sector_legacy' || n === 'sector legacy') return 'sector_legacy'
  if (n === 'reminder_legacy' || n === 'reminder legacy' || n === 'reminder') return 'reminder_legacy'
  return text(v) || 'standard'
}

function normalizeImportProfile(v: unknown): string {
  const n = text(v).toLowerCase()
  if (!n || n === 'standard' || n === 'maintenance') return 'standard_normalized'
  return n
}

function normalizeSectorCode(v: unknown): string {
  return text(v).toUpperCase()
}

function normalizeIsoDate(v: unknown): string {
  const raw = text(v)
  if (!raw) return ''
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const slash = raw.match(/^(\d{4})\/(\d{2})\/(\d{2})$/)
  if (slash) return `${slash[1]}-${slash[2]}-${slash[3]}`
  const dmy = raw.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/)
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

function rowHasAnyValue(row: Record<string, unknown>): boolean {
  return Object.values(row).some((v) => text(v).length > 0)
}

function getProjectName(row: Record<string, unknown>): string {
  return text(getValue(row, ['project_name', 'project name', 'name', 'project']))
}

function normalizeRow(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === 'string') out[k.toLowerCase().trim()] = v
  }
  return out
}

function getValue(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') return row[key]
  }
  for (const key of keys) {
    const clean = key.replace(/[^a-z0-9]/g, '')
    const hit = Object.keys(row).find((k) => k.replace(/[^a-z0-9]/g, '').includes(clean))
    if (hit && row[hit] !== undefined && String(row[hit]).trim() !== '') return row[hit]
  }
  return undefined
}

function cleanNumber(val: unknown): number {
  if (typeof val === 'number') return val
  const str = String(val ?? '0').trim()
  if (str === '-' || str === '') return 0
  const num = Number(str.replace(/,/g, '').replace(/[^0-9.-]/g, ''))
  return isNaN(num) ? 0 : num
}

function buildUnitNumber(row: Record<string, unknown>): string {
  const direct = text(getValue(row, ['unit_number', 'unit number', 'plot_code', 'plot code']))
  if (direct) return direct
  const sector = normalizeSectorCode(getValue(row, ['sector_code', 'sector']))
  const plot = text(getValue(row, ['plot_number', 'plot number']))
  if (sector && plot) return `${sector}-${plot.padStart(3, '0')}`
  return ''
}

function addWarning(list: string[], w: string): void {
  if (!list.includes(w)) list.push(w)
}

function addBlocker(list: string[], b: string): void {
  if (!list.includes(b)) list.push(b)
}

// ---------------------------------------------------------------------------
// File parsing lives in importService.parseWorkbookSheets (shared, same
// normalization). This module consumes its SheetRows output.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Workbook parser (faithful port of parseStandardWorkbook)
// ---------------------------------------------------------------------------

export function parseStandardWorkbook(workbook: SheetRows): WorkbookParseResult {
  const workbookWarnings: string[] = []
  const workbookBlockers: string[] = []

  for (const required of REQUIRED_SHEETS) {
    if (!findSheet(workbook, required)) workbookBlockers.push(`Missing required sheet: ${required}`)
  }

  const projectSheet = findSheet(workbook, 'Project') || []
  const sectorSheet = findSheet(workbook, 'Sector_Payment_Config') || []
  const ratesSheet = findSheet(workbook, 'Rates') || []
  const unitsSheet = findSheet(workbook, 'Units') || []
  const ledgerSheet = findSheet(workbook, 'Ledger') || []
  const paymentsSheet = findSheet(workbook, 'Payments') || []

  if (projectSheet.length === 0) workbookBlockers.push('Project sheet is empty.')

  const projects = new Map<string, WorkbookProjectPreview>()
  const unitRowMaps = new Map<string, Map<string, WorkbookImportRow>>()
  const ledgerKeys = new Set<string>()

  for (const [index, rawRow] of projectSheet.entries()) {
    if (!rowHasAnyValue(rawRow)) continue
    const row = normalizeRow(rawRow)
    const projectName = getProjectName(row)
    if (!projectName) {
      workbookBlockers.push(`Project sheet row ${index + 2}: project_name is required.`)
      continue
    }
    const projectKey = normalizeProjectKey(projectName)
    if (projects.has(projectKey)) {
      workbookBlockers.push(`Project sheet row ${index + 2}: duplicate project "${projectName}".`)
      continue
    }
    projects.set(projectKey, {
      workbook_project_name: projectName,
      project: {
        name: projectName,
        address: text(getValue(row, ['address'])),
        city: text(getValue(row, ['city'])),
        state: text(getValue(row, ['state'])),
        pincode: text(getValue(row, ['pincode'])),
        status: normalizeProjectStatus(getValue(row, ['status'])),
        letterhead_path: text(getValue(row, ['default_letterhead_path', 'default_letterhead_file', 'letterhead_path', 'letterhead_file'])),
        account_name: text(getValue(row, ['default_account_name', 'account_name'])),
        bank_name: text(getValue(row, ['default_bank_name', 'bank_name'])),
        account_no: text(getValue(row, ['default_account_no', 'account_no'])),
        ifsc_code: text(getValue(row, ['default_ifsc_code', 'ifsc_code'])).toUpperCase(),
        branch: text(getValue(row, ['default_branch', 'branch'])),
        branch_address: text(getValue(row, ['default_branch_address', 'branch_address'])),
        qr_code_path: text(getValue(row, ['default_qr_file', 'default_qr_path', 'qr_code_path'])),
        template_type: normalizeTemplateType(getValue(row, ['template_type', 'template type'])),
        import_profile_key: normalizeImportProfile(getValue(row, ['import_profile_key', 'import profile', 'import_profile'])),
      },
      sector_configs: [],
      rows: [],
      rates: [],
      payments: [],
      unit_count: 0,
      ledger_row_count: 0,
      letter_count: 0,
      rate_count: 0,
      payment_count: 0,
      sector_codes: [],
      unit_types: [],
      missing_contact_count: 0,
      missing_email_count: 0,
      warnings: [],
      blockers: [],
    })
    unitRowMaps.set(projectKey, new Map())
  }

  if (projects.size > 1) {
    workbookWarnings.push('Workbook contains multiple projects. Use one project per workbook.')
  }
  if (!findSheet(workbook, 'Sector_Payment_Config')) {
    workbookWarnings.push('Sector_Payment_Config sheet is missing. Project default bank details will be used where available.')
  }

  for (const [index, rawRow] of sectorSheet.entries()) {
    if (!rowHasAnyValue(rawRow)) continue
    const row = normalizeRow(rawRow)
    const projectName = getProjectName(row)
    const sectorCode = normalizeSectorCode(getValue(row, ['sector_code', 'sector']))
    if (!projectName) {
      workbookBlockers.push(`Sector_Payment_Config row ${index + 2}: project_name is required.`)
      continue
    }
    const preview = projects.get(normalizeProjectKey(projectName))
    if (!preview) {
      workbookBlockers.push(`Sector_Payment_Config row ${index + 2}: unknown project "${projectName}". Add it to the Project sheet first.`)
      continue
    }
    if (!sectorCode) {
      addBlocker(preview.blockers, `Sector_Payment_Config row ${index + 2}: sector_code is required.`)
      continue
    }
    if (preview.sector_configs.some((c) => normalizeSectorCode(c.sector_code) === sectorCode)) {
      addBlocker(preview.blockers, `Duplicate sector config "${sectorCode}" in Sector_Payment_Config.`)
      continue
    }
    preview.sector_configs.push({
      sector_code: sectorCode,
      account_name: text(getValue(row, ['account_name'])) || undefined,
      bank_name: text(getValue(row, ['bank_name'])) || undefined,
      account_no: text(getValue(row, ['account_no'])) || undefined,
      ifsc_code: text(getValue(row, ['ifsc_code'])).toUpperCase() || undefined,
      branch: text(getValue(row, ['branch'])) || undefined,
      qr_code_path: text(getValue(row, ['qr_file', 'qr_code_path'])) || undefined,
      letterhead_path: text(getValue(row, ['letterhead_path', 'letterhead_file'])) || undefined,
    })
    const hasPaymentDetails = [
      preview.sector_configs[preview.sector_configs.length - 1].account_name,
      preview.sector_configs[preview.sector_configs.length - 1].bank_name,
      preview.sector_configs[preview.sector_configs.length - 1].account_no,
      preview.sector_configs[preview.sector_configs.length - 1].ifsc_code,
      preview.sector_configs[preview.sector_configs.length - 1].qr_code_path,
    ].some((v) => text(v).length > 0)
    if (!hasPaymentDetails) {
      addWarning(preview.warnings, `Sector ${sectorCode} has no bank or QR details in the workbook and will rely on project defaults.`)
    }
  }

  const rateKeys = new Set<string>()
  for (const [index, rawRow] of ratesSheet.entries()) {
    if (!rowHasAnyValue(rawRow)) continue
    const row = normalizeRow(rawRow)
    const projectName = getProjectName(row)
    if (!projectName) continue
    const preview = projects.get(normalizeProjectKey(projectName))
    if (!preview) {
      workbookWarnings.push(`Rates row ${index + 2}: unknown project "${projectName}" — row skipped.`)
      continue
    }
    const financialYear = text(getValue(row, ['financial_year', 'financial year']))
    if (!isFinancialYear(financialYear)) {
      addWarning(preview.warnings, `Rates row ${index + 2}: invalid financial_year "${financialYear}" — skipped.`)
      continue
    }
    const unitType = normalizeUnitType(getValue(row, ['unit_type', 'type'])) || 'All'
    const rateKey = `${normalizeProjectKey(projectName)}::${financialYear}::${unitType}`
    if (rateKeys.has(rateKey)) continue
    rateKeys.add(rateKey)
    const ratePsf = cleanNumber(getValue(row, ['rate_per_sqft', 'rate per sqft', 'rate']))
    if (ratePsf <= 0) continue
    preview.rates.push({
      financial_year: financialYear,
      unit_type: unitType,
      rate_per_sqft: ratePsf,
      na_tax_per_sqft: cleanNumber(getValue(row, ['na_tax_per_sqft', 'na_tax', 'na tax per sqft'])) || undefined,
      road_na_flat: cleanNumber(getValue(row, ['road_na_flat', 'road_na', 'road & na flat'])) || undefined,
      cable_flat: cleanNumber(getValue(row, ['cable_flat', 'cable flat', 'cable'])) || undefined,
      gst_percent: cleanNumber(getValue(row, ['gst_percent', 'gst percent', 'gst %'])) || undefined,
      penalty_percent: cleanNumber(getValue(row, ['penalty_percent', 'penalty percent', 'penalty %'])) || undefined,
      discount_percent: cleanNumber(getValue(row, ['discount_percent', 'discount percent', 'discount %'])) || undefined,
      due_date: normalizeIsoDate(getValue(row, ['due_date', 'due date'])) || undefined,
    })
    preview.rate_count += 1
  }

  for (const [index, rawRow] of paymentsSheet.entries()) {
    if (!rowHasAnyValue(rawRow)) continue
    const row = normalizeRow(rawRow)
    const projectName = getProjectName(row)
    if (!projectName) continue
    const preview = projects.get(normalizeProjectKey(projectName))
    if (!preview) continue
    const amountPaid = cleanNumber(getValue(row, ['amount_paid', 'amount paid', 'amount']))
    if (amountPaid <= 0) continue
    const unitNumber = text(getValue(row, ['unit_number', 'unit number', 'plot_code', 'plot code']))
    if (!unitNumber) {
      addWarning(preview.warnings, `Payments row ${index + 2}: unit_number missing — skipped.`)
      continue
    }
    const paymentDate = normalizeIsoDate(getValue(row, ['payment_date', 'payment date', 'date']))
    if (!paymentDate) {
      addWarning(preview.warnings, `Payments row ${index + 2}: invalid payment_date — skipped.`)
      continue
    }
    const financialYear = text(getValue(row, ['financial_year', 'financial year']))
    if (!isFinancialYear(financialYear)) {
      addWarning(preview.warnings, `Payments row ${index + 2}: invalid financial_year "${financialYear}" — skipped.`)
      continue
    }
    const rawMode = text(getValue(row, ['payment_mode', 'mode', 'payment mode'])).toLowerCase()
    const paymentMode =
      rawMode.includes('cheque') || rawMode.includes('check') ? 'Cheque'
      : rawMode.includes('cash') ? 'Cash'
      : rawMode.includes('upi') || rawMode.includes('online') || rawMode.includes('transfer') ? 'Transfer'
      : 'Transfer'
    preview.payments.push({
      unit_number: unitNumber,
      sector_code: normalizeSectorCode(getValue(row, ['sector_code', 'sector'])) || undefined,
      payment_date: paymentDate,
      financial_year: financialYear,
      amount_paid: amountPaid,
      payment_mode: paymentMode,
      cheque_number: text(getValue(row, ['cheque_number', 'cheque no', 'cheque number'])) || undefined,
      receipt_number: text(getValue(row, ['receipt_number', 'receipt no'])) || undefined,
      remarks: text(getValue(row, ['remarks', 'notes'])) || undefined,
    })
    preview.payment_count += 1
  }

  for (const [index, rawRow] of unitsSheet.entries()) {
    if (!rowHasAnyValue(rawRow)) continue
    const row = normalizeRow(rawRow)
    const projectName = getProjectName(row)
    if (!projectName) {
      workbookBlockers.push(`Units row ${index + 2}: project_name is required.`)
      continue
    }
    const preview = projects.get(normalizeProjectKey(projectName))
    const unitMap = unitRowMaps.get(normalizeProjectKey(projectName))
    if (!preview || !unitMap) {
      workbookBlockers.push(`Units row ${index + 2}: unknown project "${projectName}".`)
      continue
    }
    const unitNumber = buildUnitNumber(row)
    if (!unitNumber) {
      addBlocker(preview.blockers, `Units row ${index + 2}: unit_number is required.`)
      continue
    }
    const duplicateKey = unitNumber.toUpperCase()
    if (unitMap.has(duplicateKey)) {
      addBlocker(preview.blockers, `Duplicate unit "${unitNumber}" found in Units sheet.`)
      continue
    }
    const sectorCode = normalizeSectorCode(getValue(row, ['sector_code', 'sector']))
    const unitType = normalizeUnitType(getValue(row, ['unit_type', 'type']))
    const contactNumber = text(getValue(row, ['contact_number', 'contact', 'mobile', 'phone']))
    const email = text(getValue(row, ['email', 'email_id']))
    const areaSqft = cleanNumber(getValue(row, ['area_sqft', 'area', 'sqft', 'sq.ft']))
    const importRow: WorkbookImportRow = {
      unit_number: unitNumber,
      sector_code: sectorCode,
      owner_name: text(getValue(row, ['owner_name', 'owner', 'name'])) || 'Unknown',
      unit_type: unitType,
      area_sqft: areaSqft > 0 ? areaSqft : 1000,
      contact_number: contactNumber,
      email,
      status: normalizeUnitStatus(getValue(row, ['status'])),
      penalty: cleanNumber(getValue(row, ['opening_penalty', 'penalty'])),
      billing_address: text(getValue(row, ['billing_address', 'address', 'owner_address'])),
      resident_address: text(getValue(row, ['resident_address', 'current_address'])),
      years: [],
    }
    if (areaSqft <= 0) {
      addWarning(preview.warnings, `Unit ${unitNumber} has no area. Default area 1000 sqft will be used.`)
    }
    if (!contactNumber) preview.missing_contact_count += 1
    if (!email) preview.missing_email_count += 1
    unitMap.set(duplicateKey, importRow)
    preview.rows.push(importRow)
    preview.unit_count += 1
  }

  for (const [index, rawRow] of ledgerSheet.entries()) {
    if (!rowHasAnyValue(rawRow)) continue
    const row = normalizeRow(rawRow)
    const projectName = getProjectName(row)
    if (!projectName) {
      workbookBlockers.push(`Ledger row ${index + 2}: project_name is required.`)
      continue
    }
    const projectKey = normalizeProjectKey(projectName)
    const preview = projects.get(projectKey)
    const unitMap = unitRowMaps.get(projectKey)
    if (!preview || !unitMap) {
      workbookBlockers.push(`Ledger row ${index + 2}: unknown project "${projectName}".`)
      continue
    }
    const unitNumber = buildUnitNumber(row)
    if (!unitNumber) {
      addBlocker(preview.blockers, `Ledger row ${index + 2}: unit_number is required.`)
      continue
    }
    const unitRow = unitMap.get(unitNumber.toUpperCase())
    if (!unitRow) {
      addBlocker(preview.blockers, `Ledger row ${index + 2}: unit "${unitNumber}" is missing from the Units sheet.`)
      continue
    }
    const financialYear = text(getValue(row, ['financial_year', 'financial year']))
    if (!isFinancialYear(financialYear)) {
      addBlocker(preview.blockers, `Ledger row ${index + 2}: invalid financial_year "${financialYear}". Use YYYY-YY format.`)
      continue
    }
    const ledgerKey = `${projectKey}::${unitNumber.toUpperCase()}::${financialYear}`
    if (ledgerKeys.has(ledgerKey)) {
      addBlocker(preview.blockers, `Duplicate ledger entry found for unit ${unitNumber} in FY ${financialYear}.`)
      continue
    }
    ledgerKeys.add(ledgerKey)
    const addOns: { name: string; amount: number }[] = []
    const appendAddOn = (name: string, amount: number): void => {
      if (amount <= 0) return
      const existing = addOns.find((a) => a.name === name)
      if (existing) existing.amount += amount
      else addOns.push({ name, amount })
    }
    for (const f of KNOWN_LEDGER_ADDON_FIELDS) appendAddOn(f.label, cleanNumber(getValue(row, [...f.keys])))
    const otherAmount = cleanNumber(getValue(row, ['other_charge_amount']))
    if (otherAmount > 0) appendAddOn(text(getValue(row, ['other_charge_name'])) || 'Other Charge', otherAmount)
    for (const [header, value] of Object.entries(rawRow)) {
      const k = normalizeLooseKey(header)
      if (!k || LEDGER_CORE_FIELD_KEYS.has(k)) continue
      const amount = cleanNumber(value)
      if (amount <= 0) continue
      appendAddOn(formatLedgerAddOnLabel(header), amount)
    }
    const yearRow = {
      financial_year: financialYear,
      base_amount: cleanNumber(getValue(row, ['maintenance_amount', 'base_amount'])),
      arrears: cleanNumber(getValue(row, ['arrears'])),
      discount_amount: cleanNumber(getValue(row, ['discount_amount'])),
      final_amount: cleanNumber(getValue(row, ['final_amount'])),
      due_date: normalizeIsoDate(getValue(row, ['due_date'])),
      penalty: cleanNumber(getValue(row, ['penalty', 'penalty_amount'])),
      add_ons: addOns,
    }
    const gross = yearRow.base_amount + (yearRow.arrears || 0) + addOns.reduce((s, a) => s + a.amount, 0) - (yearRow.discount_amount || 0)
    if (!(gross > 0 || (yearRow.final_amount || 0) > 0)) continue
    unitRow.years = Array.isArray(unitRow.years) ? unitRow.years : []
    unitRow.years.push(yearRow)
    preview.ledger_row_count += 1
    preview.letter_count += 1
  }

  const parsedProjects = Array.from(projects.values()).map((preview) => {
    const unitTypes = new Set<string>()
    const sectors = new Set<string>()
    for (const r of preview.rows) {
      if (text(r.unit_type)) unitTypes.add(String(r.unit_type))
      if (text(r.sector_code)) sectors.add(String(r.sector_code))
    }
    for (const c of preview.sector_configs) {
      if (text(c.sector_code)) sectors.add(String(c.sector_code))
    }
    preview.unit_types = Array.from(unitTypes).sort((a, b) => a.localeCompare(b))
    preview.sector_codes = Array.from(sectors).sort((a, b) => a.localeCompare(b))
    const hasDefault = [preview.project.account_name, preview.project.bank_name, preview.project.account_no, preview.project.ifsc_code, preview.project.branch, preview.project.qr_code_path].some((v) => text(v).length > 0)
    const hasSector = preview.sector_configs.some((c) => text(c.qr_code_path).length > 0 || text(c.account_name).length > 0 || text(c.account_no).length > 0)
    if (!hasDefault && !hasSector) {
      addWarning(preview.warnings, 'No bank or QR details were provided in the workbook. Project setup will still import, but letters will not be ready until payment routing is configured.')
    }
    if (preview.missing_contact_count > 0) addWarning(preview.warnings, `${preview.missing_contact_count} units do not have a contact number in the workbook.`)
    if (preview.missing_email_count > 0) addWarning(preview.warnings, `${preview.missing_email_count} units do not have an email in the workbook.`)
    if (preview.ledger_row_count === 0) addWarning(preview.warnings, 'No payable ledger rows were found for this project. Units will import without maintenance history.')
    if (preview.rate_count > 0) addWarning(preview.warnings, `${preview.rate_count} rate rows found — maintenance rates will be imported automatically.`)
    else addWarning(preview.warnings, 'No Rates sheet data found. Maintenance rates must be configured manually after import.')
    if (preview.payment_count > 0) addWarning(preview.warnings, `${preview.payment_count} payment records found and will be imported.`)
    preview.warnings = [...preview.warnings]
    preview.blockers = [...preview.blockers]
    return preview
  })

  const prefixed = parsedProjects.flatMap((p) => p.blockers.map((b) => `${p.project.name}: ${b}`))
  return { projects: parsedProjects, workbook_warnings: workbookWarnings, workbook_blockers: [...workbookBlockers, ...prefixed] }
}

// ---------------------------------------------------------------------------
// Commit (mirror importStandardWorkbookProject, Prisma transaction)
// ---------------------------------------------------------------------------

function sanitizeText(v: unknown): string {
  return typeof v === 'string' ? v.trim() : String(v ?? '').trim()
}

function toFiniteNumber(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function formatProjectCode(seq: number): string {
  return `PRJ-${String(seq).padStart(3, '0')}`
}

export interface WorkbookCommitResult {
  project_id: number
  project_code: string
  project_name: string
  created: boolean
  imported_units: number
  imported_letters: number
  imported_rates: number
  imported_payments: number
  sector_configs_merged: boolean
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

const SNAKE_TO_CAMEL: Record<string, string> = {
  name: 'name', address: 'address', city: 'city', state: 'state', pincode: 'pincode',
  letterhead_path: 'letterheadPath', account_name: 'accountName', bank_name: 'bankName',
  account_no: 'accountNo', ifsc_code: 'ifscCode', branch: 'branch',
  branch_address: 'branchAddress', qr_code_path: 'qrCodePath',
  contact_email: 'contactEmail', contact_phone: 'contactPhone', payment_modes: 'paymentModes',
}

function mergeProject(existing: Record<string, unknown> | null, incoming: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = existing ? { ...existing } : { name: incoming.name }
  for (const [snake, camel] of Object.entries(SNAKE_TO_CAMEL)) {
    const v = sanitizeText(incoming[snake])
    if (v) merged[camel] = camel === 'ifscCode' ? v.toUpperCase() : v
  }
  merged.status = normalizeProjectStatus(incoming.status ?? (existing as Record<string, unknown> | null)?.status)
  merged.templateType = normalizeTemplateType(incoming.template_type ?? (existing as Record<string, unknown> | null)?.template_type)
  merged.importProfileKey = normalizeImportProfile(incoming.import_profile_key ?? (existing as Record<string, unknown> | null)?.import_profile_key)
  return merged
}

const PROJECT_TEXT_FIELDS = ['address', 'city', 'state', 'pincode', 'letterheadPath', 'accountName', 'bankName', 'accountNo', 'ifscCode', 'branch', 'branchAddress', 'qrCodePath', 'contactEmail', 'contactPhone', 'paymentModes'] as const

function toPrismaProjectCreate(m: Record<string, unknown>, name: string): Record<string, unknown> {
  const data: Record<string, unknown> = { name }
  for (const f of PROJECT_TEXT_FIELDS) {
    const v = m[f]
    if (typeof v === 'string' && v) data[f] = f === 'ifscCode' ? v.toUpperCase() : v
  }
  data.status = m.status ?? 'Active'
  data.templateType = m.templateType ?? 'standard'
  data.importProfileKey = m.importProfileKey ?? 'standard_normalized'
  return data
}

export function validateWorkbookRates(rates: WorkbookRateRow[] | undefined): string[] {
  const errors: string[] = []
  if (!Array.isArray(rates)) return errors
  for (const rate of rates) {
    if (!/^\d{4}-\d{2}$/.test(String(rate?.financial_year || ''))) {
      errors.push('Each imported rate requires a valid financial year (YYYY-YY)')
      break
    }
    if (!sanitizeText(rate?.unit_type)) {
      errors.push('Each imported rate requires a unit type')
      break
    }
    if (!(Number(rate?.rate_per_sqft) > 0)) {
      errors.push('Each imported rate requires a rate per sqft greater than 0')
      break
    }
    const gst = rate?.gst_percent !== undefined ? rate.gst_percent : undefined
    if (gst !== undefined && (!(Number(gst) >= 0) || Number(gst) > 100)) {
      errors.push('Imported GST percentage must be between 0 and 100')
      break
    }
    const pen = rate?.penalty_percentage !== undefined ? rate.penalty_percentage : rate?.penalty_percent
    if (pen !== undefined && pen !== null && (!(Number(pen) >= 0) || Number(pen) > 100)) {
      errors.push('Imported penalty percentage must be between 0 and 100')
      break
    }
    const dis = rate?.discount_percentage !== undefined ? rate.discount_percentage : rate?.discount_percent
    if (dis !== undefined && dis !== null && (!(Number(dis) >= 0) || Number(dis) > 100)) {
      errors.push('Imported discount percentage must be between 0 and 100')
      break
    }
    if (rate?.due_date !== undefined && sanitizeText(rate.due_date) && !/^\d{4}-\d{2}-\d{2}$/.test(sanitizeText(rate.due_date))) {
      errors.push('Imported rate due date must be in YYYY-MM-DD format')
      break
    }
  }
  return errors
}

async function ensureProjectCode(tx: Tx, projectId: number): Promise<string> {
  const existing = (await tx.project.findUnique({ where: { id: projectId }, select: { projectCode: true } })) as unknown as { projectCode: string | null }
  if (existing?.projectCode) return existing.projectCode
  const all = (await tx.project.findMany({ select: { projectCode: true } })) as unknown as { projectCode: string | null }[]
  let next = 1
  for (const p of all) {
    const m = p.projectCode ? p.projectCode.match(/^PRJ-(\d+)$/) : null
    if (m) next = Math.max(next, Number(m[1]) + 1)
  }
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidate = formatProjectCode(next + attempt)
    const clash = await tx.project.findUnique({ where: { projectCode: candidate } })
    if (!clash) {
      await tx.project.update({ where: { id: projectId }, data: { projectCode: candidate } })
      return candidate
    }
  }
  throw new AppError(500, 'Could not generate a unique project code', 'INTERNAL_ERROR')
}

function normalizeMoneyLocal(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.round(n)
}

async function recalcLetterStateTx(tx: Tx, letterId: number): Promise<void> {
  const letter = (await tx.maintenanceLetter.findUnique({ where: { id: letterId } })) as unknown as { finalAmount: unknown; generatedDate: unknown } | null
  if (!letter) return
  const agg = (await tx.payment.aggregate({ where: { letterId, paymentStatus: 'Received' }, _sum: { paymentAmount: true } })) as unknown as { _sum: { paymentAmount: unknown } }
  const totalPaid = Number(agg._sum.paymentAmount ?? 0)
  const isPaid = totalPaid + 0.01 >= normalizeMoneyLocal(Number(letter.finalAmount))
  await tx.maintenanceLetter.update({
    where: { id: letterId },
    data: { isPaid, status: (isPaid ? 'Paid' : letter.generatedDate ? 'Generated' : 'Pending') as never },
  })
}

async function ensureReceiptTx(tx: Tx, paymentId: number, receiptDate: string, receiptNumber: string | undefined, snapshot: Record<string, unknown>): Promise<string> {
  const existing = (await tx.receipt.findUnique({ where: { paymentId } })) as unknown as { id: number; receiptNumber: string | null } | null
  if (existing) return existing.receiptNumber || receiptNumber || `REC-${paymentId}`
  const last = (await tx.receipt.findFirst({ orderBy: { id: 'desc' }, select: { receiptNumber: true } })) as unknown as { receiptNumber: string } | null
  let seq = 1
  if (last?.receiptNumber) {
    const m = last.receiptNumber.match(/^REC-(\d+)$/)
    if (m) seq = Number(m[1]) + 1
  }
  const number = receiptNumber?.trim() || `REC-${String(seq).padStart(4, '0')}`
  await tx.receipt.create({
    data: {
      paymentId,
      receiptNumber: number,
      receiptDate: new Date(receiptDate),
      snapshotLetterId: (snapshot.snapshot_letter_id as number) ?? null,
      snapshotFinancialYear: (snapshot.snapshot_financial_year as string) ?? null,
      snapshotBaseAmount: (snapshot.snapshot_base_amount as number) ?? 0,
      snapshotArrears: (snapshot.snapshot_arrears as number) ?? 0,
      snapshotDiscountAmount: (snapshot.snapshot_discount_amount as number) ?? 0,
      snapshotLetterTotal: (snapshot.snapshot_letter_total as number) ?? 0,
      snapshotAddonsJson: (snapshot.snapshot_addons_json as string) ?? '[]',
    },
  })
  return number
}

/**
 * Transactional workbook-project commit. Mirrors importStandardWorkbookProject:
 * find-by-name → update/create → sector merge → ledger rows → rates/slabs →
 * payments (+receipts + recalc) → project code. All-or-nothing.
 */
export async function commitWorkbookProject(
  payload: WorkbookProjectPayload,
  creatorProjectIds?: number[] | null,
): Promise<WorkbookCommitResult> {
  const projectName = sanitizeText((payload.project as Record<string, unknown>)?.name)
  if (!projectName) throw new AppError(400, 'Project name is required for workbook import', 'VALIDATION_ERROR')
  if (!Array.isArray(payload.rows)) throw new AppError(400, 'Invalid workbook import rows payload', 'VALIDATION_ERROR')
  if (payload.sector_configs !== undefined && !Array.isArray(payload.sector_configs)) {
    throw new AppError(400, 'Invalid workbook sector config payload', 'VALIDATION_ERROR')
  }
  const rateErrors = validateWorkbookRates(payload.rates)
  if (rateErrors.length > 0) throw new AppError(422, rateErrors[0], 'VALIDATION_ERROR')

  return prisma.$transaction(async (tx) => {
    const allProjects = (await tx.project.findMany({})) as unknown as Record<string, unknown>[]
    const existing = allProjects.find((p) => String(p.name || '').trim().toLowerCase() === projectName.toLowerCase()) as unknown as Record<string, unknown> | undefined

    const merged = mergeProject(
      existing ? Object.fromEntries(Object.entries(existing).map(([k, v]) => [k, v])) : null,
      payload.project as Record<string, unknown>,
    )
    let projectId: number
    let created = false
    if (existing?.id) {
      projectId = existing.id as number
      if (creatorProjectIds && !creatorProjectIds.includes(projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')
      const updateData = toPrismaProjectCreate(merged as Record<string, unknown>, projectName)
      delete (updateData as Record<string, unknown>).name
      await tx.project.update({ where: { id: projectId }, data: updateData as never })
    } else {
      const createdProject = (await tx.project.create({ data: toPrismaProjectCreate(merged as Record<string, unknown>, projectName) as never })) as unknown as { id: number }
      projectId = createdProject.id
      created = true
      // An imported society is a society: give it its tenancy row in the same
      // transaction so no project can exist outside an organisation.
      await provisionSocietyForProject(tx as never, projectId, {})
    }

    // Sector configs: merge incoming + existing + project defaults, replace-all save
    interface SectorDraft {
      sector_code: string
      account_name?: string
      bank_name?: string
      account_no?: string
      ifsc_code?: string
      branch?: string
      qr_code_path?: string
      letterhead_path?: string
    }
    const incoming: SectorDraft[] = []
    for (const c of payload.sector_configs ?? []) {
      const code = sanitizeText(c.sector_code).toUpperCase()
      if (!code) continue
      incoming.push({
        sector_code: code,
        account_name: sanitizeText(c.account_name) || undefined,
        bank_name: sanitizeText(c.bank_name) || undefined,
        account_no: sanitizeText(c.account_no) || undefined,
        ifsc_code: sanitizeText(c.ifsc_code).toUpperCase() || undefined,
        branch: sanitizeText(c.branch) || undefined,
        qr_code_path: sanitizeText(c.qr_code_path) || undefined,
        letterhead_path: sanitizeText(c.letterhead_path) || undefined,
      })
    }
    const existingConfigs = (await tx.projectSectorPaymentConfig.findMany({ where: { projectId } })) as unknown as Record<string, unknown>[]
    const detected = new Set<string>()
    for (const r of payload.rows) {
      const code = sanitizeText(r.sector_code).toUpperCase()
      if (code) detected.add(code)
    }
    for (const c of incoming) detected.add(String(c.sector_code).toUpperCase())
    for (const c of existingConfigs) {
      const code = sanitizeText(c.sectorCode).toUpperCase()
      if (code) detected.add(code)
    }
    const incomingMap = new Map(incoming.map((c) => [String(c.sector_code).toUpperCase(), c]))
    const existingMap = new Map(existingConfigs.map((c) => [sanitizeText((c as Record<string, unknown>).sectorCode).toUpperCase(), c]))
    const defaults = {
      account_name: sanitizeText((merged as Record<string, unknown>).accountName) || undefined,
      bank_name: sanitizeText((merged as Record<string, unknown>).bankName) || undefined,
      account_no: sanitizeText((merged as Record<string, unknown>).accountNo) || undefined,
      ifsc_code: sanitizeText((merged as Record<string, unknown>).ifscCode).toUpperCase() || undefined,
      branch: sanitizeText((merged as Record<string, unknown>).branch) || undefined,
      qr_code_path: sanitizeText((merged as Record<string, unknown>).qrCodePath) || undefined,
      letterhead_path: sanitizeText((merged as Record<string, unknown>).letterheadPath) || undefined,
    }
    const resolved = [...detected].sort((a, b) => a.localeCompare(b)).map((code) => ({
      sector_code: code,
      account_name: incomingMap.get(code)?.account_name || (existingMap.get(code)?.accountName as string) || defaults.account_name,
      bank_name: incomingMap.get(code)?.bank_name || (existingMap.get(code)?.bankName as string) || defaults.bank_name,
      account_no: incomingMap.get(code)?.account_no || (existingMap.get(code)?.accountNo as string) || defaults.account_no,
      ifsc_code: incomingMap.get(code)?.ifsc_code || (existingMap.get(code)?.ifscCode as string) || defaults.ifsc_code,
      branch: incomingMap.get(code)?.branch || (existingMap.get(code)?.branch as string) || defaults.branch,
      qr_code_path: incomingMap.get(code)?.qr_code_path || (existingMap.get(code)?.qrCodePath as string) || defaults.qr_code_path,
      letterhead_path: incomingMap.get(code)?.letterhead_path || (existingMap.get(code)?.letterheadPath as string) || defaults.letterhead_path,
    })).filter((c) => [c.account_name, c.bank_name, c.account_no, c.ifsc_code, c.branch, c.qr_code_path, c.letterhead_path].some((v) => sanitizeText(v).length > 0))
    let sectorConfigsMerged = false
    if (resolved.length > 0) {
      await tx.projectSectorPaymentConfig.deleteMany({ where: { projectId } })
      for (const c of resolved) {
        await tx.projectSectorPaymentConfig.create({
          data: {
            projectId,
            sectorCode: c.sector_code,
            accountName: c.account_name, bankName: c.bank_name, accountNo: c.account_no,
            ifscCode: c.ifsc_code, branch: c.branch, qrCodePath: c.qr_code_path,
            letterheadPath: c.letterhead_path,
          },
        })
      }
      sectorConfigsMerged = true
    }

    // Ledger rows via shared commit logic (units upsert + letters + add-ons)
    const ledgerRows: ShapedLedgerRow[] = payload.rows.map((r, i) => ({
      index: i + 1,
      unit_number: r.unit_number || '',
      owner_name: r.owner_name == null ? 'Unknown' : String(r.owner_name),
      area_sqft: r.area_sqft || 1000,
      unit_type: r.unit_type == null ? 'Bungalow' : String(r.unit_type),
      // Excel commonly parses numeric sector codes as numbers, while Prisma
      // stores sectorCode as text. Normalize at the persistence boundary.
      sector_code: r.sector_code == null ? null : String(r.sector_code).trim(),
      contact_number: r.contact_number == null ? '' : String(r.contact_number),
      email: r.email == null ? '' : String(r.email),
      status: r.status == null ? 'Sold' : String(r.status),
      penalty: r.penalty || 0,
      billing_address: r.billing_address == null ? '' : String(r.billing_address),
      resident_address: r.resident_address == null ? '' : String(r.resident_address),
      years: (r.years ?? []).map((y) => ({
        financial_year: y.financial_year,
        base_amount: y.base_amount,
        arrears: y.arrears ?? 0,
        discount_amount: y.discount_amount ?? 0,
        final_amount: y.final_amount ?? 0,
        due_date: y.due_date ?? null,
        penalty: y.penalty ?? 0,
        add_ons: (y.add_ons ?? []).map((a) => ({ name: a.name, amount: a.amount })),
      })),
    }))
    const { commitLedger } = await import('./importService')
    await commitLedger(tx as never, projectId, ledgerRows)

    // Rates (+ slabs replace)
    let importedRateCount = 0
    for (const rateRow of payload.rates ?? []) {
      const fy = String(rateRow.financial_year || '').trim()
      if (!fy) continue
      const unitType = String(rateRow.unit_type || '').trim() || 'Bungalow'
      const ratePerSqft = toFiniteNumber(rateRow.rate_per_sqft, 0)
      const gstPercent = toFiniteNumber(rateRow.gst_percent, 0)
      const penaltyPercentage = rateRow.penalty_percentage !== undefined ? rateRow.penalty_percentage : rateRow.penalty_percent
      const dueDate = String(rateRow.due_date || '').trim()
      const discountPercentage = rateRow.discount_percentage !== undefined ? rateRow.discount_percentage : rateRow.discount_percent
      const existingRate = (await tx.maintenanceRate.findFirst({ where: { projectId, financialYear: fy, unitType } })) as unknown as { id: number } | null
      let rateId: number
      if (existingRate) {
        await tx.maintenanceRate.update({
          where: { id: existingRate.id },
          data: { ratePerSqft, gstPercent, penaltyPercentage: penaltyPercentage ?? null, billingFrequency: 'YEARLY' },
        })
        rateId = existingRate.id
      } else {
        const createdRate = (await tx.maintenanceRate.create({
          data: { projectId, financialYear: fy, unitType, ratePerSqft, gstPercent, penaltyPercentage: penaltyPercentage ?? null, billingFrequency: 'YEARLY' },
        })) as unknown as { id: number }
        rateId = createdRate.id
      }
      if (rateId) {
        if (dueDate && Number(discountPercentage ?? 0) > 0) {
          await tx.maintenanceSlab.deleteMany({ where: { rateId } })
          await tx.maintenanceSlab.create({ data: { rateId, dueDate: new Date(dueDate), discountPercentage: Number(discountPercentage ?? 0), isEarlyPayment: true } })
        } else if (existingRate) {
          await tx.maintenanceSlab.deleteMany({ where: { rateId } })
        }
      }
      importedRateCount += 1
    }

    // Payments (skip invalid rows silently within the transaction, as desktop does)
    let importedPaymentCount = 0
    for (const payRow of payload.payments ?? []) {
      try {
        const fy = String(payRow.financial_year || '').trim()
        const unitNumber = String(payRow.unit_number || '').trim()
        const paymentDate = String(payRow.payment_date || '').trim()
        const amountPaid = Number(payRow.amount_paid || 0)
        if (!fy || !unitNumber || !paymentDate || amountPaid <= 0) continue
        const unit = (await tx.unit.findUnique({ where: { projectId_unitNumber: { projectId, unitNumber } } })) as unknown as { id: number } | null
        if (!unit) continue
        const letter = (await tx.maintenanceLetter.findUnique({ where: { unitId_financialYear: { unitId: unit.id, financialYear: fy } } })) as unknown as { id: number; finalAmount: unknown } | null
        const mode = String(payRow.payment_mode || '').trim()
        const safeMode = ['cash', 'cheque', 'dd', 'neft', 'rtgs', 'upi'].includes(mode.toLowerCase()) ? mode : 'Other'
        const createdPayment = (await tx.payment.create({
          data: {
            projectId, unitId: unit.id, letterId: letter?.id ?? null,
            paymentDate: new Date(paymentDate), paymentAmount: amountPaid, financialYear: fy,
            paymentMode: safeMode, chequeNumber: payRow.cheque_number || null,
            remarks: payRow.remarks || null, paymentStatus: 'Received', gateway: 'manual',
          },
        })) as unknown as { id: number }
        try {
          await ensureReceiptTx(tx, createdPayment.id, paymentDate, payRow.receipt_number, {
            snapshot_letter_id: letter?.id ?? null,
            snapshot_financial_year: fy,
            snapshot_base_amount: 0, snapshot_arrears: 0, snapshot_discount_amount: 0,
            snapshot_letter_total: letter ? Number((letter as unknown as { finalAmount: unknown }).finalAmount) : amountPaid,
            snapshot_addons_json: '[]',
          })
        } catch { /* receipt already exists — skip */ }
        if (letter?.id) await recalcLetterStateTx(tx, letter.id)
        importedPaymentCount += 1
      } catch { /* skip bad payment rows — desktop parity */ }
    }

    const importedLetterCount = payload.rows.reduce((count, r) => count + (r.years || []).length, 0)
    const projectCode = await ensureProjectCode(tx, projectId)
    return {
      project_id: projectId,
      project_code: projectCode,
      project_name: projectName,
      created,
      imported_units: payload.rows.length,
      imported_letters: importedLetterCount,
      imported_rates: importedRateCount,
      imported_payments: importedPaymentCount,
      sector_configs_merged: sectorConfigsMerged,
    }
  })
}

export async function previewWorkbookFile(buffer: Buffer, filename: string): Promise<WorkbookParseResult> {
  const { parseWorkbookSheets } = await import('./importService')
  const sheets = await parseWorkbookSheets(buffer, filename)
  return parseStandardWorkbook(sheets)
}
