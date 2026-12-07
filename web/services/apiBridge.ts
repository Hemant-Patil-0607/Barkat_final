/**
 * API Bridge — HTTP-only data layer for Next.js / Cloud mode.
 *
 * Next.js/browser:  UI → apiBridge → apiClient → HTTP → Backend → PostgreSQL
 *
 * Pages import this module instead of calling apiClient directly.
 * The exact method interface matches the Electron apiBridge so existing
 * consumers require only an import-path change.
 */

import { apiClient, buildQuery } from './apiClient'
import type { LetterRecalculationContext } from '@/types'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Trigger a browser download for a fetched file blob; returns the object URL. */
function downloadFileBlob(blob: Blob, filename: string, mime: string): string {
  const url = URL.createObjectURL(new Blob([blob], { type: mime }))
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  } catch { /* non-browser environment: URL still returned */ }
  return url
}

/** Trigger a browser download for a fetched PDF blob; returns the object URL. */
function downloadPdfBlob(blob: Blob, filename: string): string {
  return downloadFileBlob(blob, filename, 'application/pdf')
}

// ---------------------------------------------------------------------------
// Types — mirror preload/types.ts shapes (snake_case)
// ---------------------------------------------------------------------------

interface Project {
  id?: number
  project_code?: string
  name: string
  address?: string
  city?: string
  state?: string
  pincode?: string
  status?: string
  letterhead_path?: string
  account_name?: string
  bank_name?: string
  account_no?: string
  ifsc_code?: string
  branch?: string
  branch_address?: string
  qr_code_path?: string
  template_type?: string
  import_profile_key?: string
  payment_modes?: string
  contact_email?: string
  contact_phone?: string
  unit_count?: number
  created_at?: string
  total_units?: number
  location?: string
  registration_no?: string
}

interface Unit {
  id?: number
  project_id: number
  unit_number: string
  sector_code?: string
  owner_name: string
  area_sqft: number
  unit_type?: string
  floor?: number
  project_name?: string
  status?: string
  contact_number?: string
  email?: string
  penalty?: number
  penalty_percentage?: number
  billing_address?: string
  resident_address?: string
}

interface MaintenanceLetter {
  id?: number
  project_id: number
  unit_id: number
  financial_year: string
  base_amount: number
  arrears?: number
  snapshot_rate_per_sqft?: number
  snapshot_gst_percent?: number
  snapshot_penalty_percentage?: number
  snapshot_discount_percentage?: number
  discount_amount: number
  final_amount: number
  due_date: string
  status: string
  generated_date: string
  unit_number?: string
  owner_name?: string
  project_name?: string
  sector_code?: string
  unit_type?: string
  is_paid?: boolean
  is_sent?: boolean
  add_ons_total?: number
  letterhead_path?: string
  sector_letterhead_path?: string
  pdf_path?: string
  pdf_storage_key?: string
  pdf_storage_url?: string
  // D10: cloud API nests the joined unit/project (Prisma include)
  unit?: { unit_number?: string; owner_name?: string; sector_code?: string; unit_type?: string } | null
  project?: { name?: string } | null
  contact_number?: string
  add_ons?: LetterAddOn[]
}

interface LetterAddOn {
  id: number
  letter_id: number
  addon_name: string
  addon_amount: number
  remarks?: string
}

interface BatchLetterResult {
  created: number
  skipped: number
  ids: number[]
}

// D11: ALL apiClient responses are normalized camelCase → snake_case. That is
// correct for the Electron-preload flat types, but LetterRecalculationContext
// is defined (and consumed) in camelCase, so the UI read every field as
// undefined and always showed "Recalculation blocked". Reverse the key
// normalization for this payload only.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function snakeToCamelKeys(obj: any): any {
  if (obj === null || obj === undefined || typeof obj !== 'object') return obj
  if (Array.isArray(obj)) return obj.map(snakeToCamelKeys)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const camel = k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
    out[camel] = snakeToCamelKeys(v)
  }
  return out
}

// D10: the cloud letters API returns Prisma includes as NESTED objects
// (`unit: { unitNumber, ... }`, `project: { name }`), while the web UI and the
// Electron preload types expect FLAT fields on each letter (unit_number,
// owner_name, sector_code, project_name). The apiClient snake_case normalizer
// converts the nested keys but never flattens them. Flatten unit/project into
// the letter record, mirroring the desktop join shape.
function flattenLetterUnit(letter: MaintenanceLetter): MaintenanceLetter {
  const out: MaintenanceLetter = { ...letter }
  if (out.unit && typeof out.unit === 'object') {
    const nestedUnit = out.unit as { unit_number?: string; owner_name?: string; sector_code?: string; unit_type?: string; contact_number?: string }
    out.unit_number = out.unit_number ?? nestedUnit.unit_number ?? undefined
    out.owner_name = out.owner_name ?? nestedUnit.owner_name ?? undefined
    out.sector_code = out.sector_code ?? nestedUnit.sector_code ?? undefined
    out.unit_type = out.unit_type ?? nestedUnit.unit_type ?? undefined
    out.contact_number = out.contact_number ?? nestedUnit.contact_number ?? undefined
  }
  if (out.project && typeof out.project === 'object') {
    const nestedProject = out.project as { name?: string }
    out.project_name = out.project_name ?? nestedProject.name ?? undefined
  }
  return out
}

// D13: same nested-include shape as D10 but for PAYMENTS — the cloud API
// returns `unit: { unitNumber, ... }` and `receipt: { receiptNumber, ... }`
// while the UI (and Electron preload types) read flat unit_number / owner_name
// / receipt_number. Flatten both into the payment record.
function flattenPaymentUnit(payment: Payment): Payment {
  const out: Payment = { ...payment }
  if (out.unit && typeof out.unit === 'object') {
    const nestedUnit = out.unit as { unit_number?: string; owner_name?: string; contact_number?: string }
    out.unit_number = out.unit_number ?? nestedUnit.unit_number ?? undefined
    out.owner_name = out.owner_name ?? nestedUnit.owner_name ?? undefined
    out.contact_number = out.contact_number ?? nestedUnit.contact_number ?? undefined
  }
  if (out.receipt && typeof out.receipt === 'object') {
    const nestedReceipt = out.receipt as { receipt_number?: string }
    out.receipt_number = out.receipt_number ?? nestedReceipt.receipt_number ?? undefined
  }
  return out
}


interface MaintenanceRate {
  id?: number
  project_id: number
  financial_year: string
  unit_type?: string
  rate_per_sqft: number
  gst_percent?: number
  penalty_percentage?: number | null
  billing_frequency?: string
  project_name?: string
  slabs?: MaintenanceSlab[]
}

interface MaintenanceSlab {
  id?: number
  rate_id: number
  due_date: string
  discount_percentage: number
  is_early_payment: boolean
}

interface Payment {
  id?: number
  project_id: number
  unit_id: number
  letter_id?: number
  payment_date: string
  payment_amount: number
  payment_mode: string
  cheque_number?: string
  remarks?: string
  payment_status?: string
  unit_number?: string
  owner_name?: string
  project_name?: string
  receipt_number?: string
  financial_year?: string
  reference_number?: string
  // D13: cloud API nests the joined unit/receipt (Prisma include)
  unit?: { unit_number?: string; owner_name?: string } | null
  receipt?: { receipt_number?: string } | null
  contact_number?: string
}

interface ProjectSectorPaymentConfig {
  id?: number
  project_id: number
  sector_code: string
  account_name?: string
  bank_name?: string
  account_no?: string
  ifsc_code?: string
  branch?: string
  qr_code_path?: string
  letterhead_path?: string
  created_at?: string
  updated_at?: string
}

interface ProjectChargesConfig {
  project_id: number
  id?: number
  na_tax_rate_per_sqft: number
  solar_contribution: number
  cable_charges: number
  penalty_percentage: number
  penalty_label: 'Penalty' | 'Late Payment Charges'
  early_payment_discount_percentage: number
  created_at?: string
  updated_at?: string
}

interface FinancialReportFilters {
  searchText?: string
  selectedUnitType?: string | null
  selectedStatus?: string | null
  outstandingRange?: [number | null, number | null]
}

interface FinancialReportSummary {
  rows: Array<Record<string, unknown>>
  years: string[]
  stats: { totalBilled: number; totalCollected: number; outstanding: number }
  yearlyTotals: Array<Record<string, unknown>>
}

// ---------------------------------------------------------------------------
// Cloud API methods — call backend HTTP endpoints.
// Responses are normalized camelCase → snake_case by apiClient.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// PRA-W1 (readiness audit): cloud batch-task runner.
// The Electron bridge ran batch PDF/bulk-receipt jobs on a local worker
// process. The stub below previously returned taskId '' and a permanent
// 'not_supported' status, so the progress modal hung forever (P0).
// In the web product the equivalent capability is the server-side ZIP export
// (C-3): freshly rendered PDFs, project-scoped and money-state verified
// server-side, delivered as ONE browser download. This runner executes the
// task immediately and emits the same progress/complete/error/cancel event
// contract the modals already consume.
// ---------------------------------------------------------------------------

interface WorkerTaskEvent {
  taskId: string
  type: 'progress' | 'complete' | 'error' | 'cancel'
  current?: number
  total?: number
  error?: { message: string }
  data?: { currentItem?: { id: number; unit_number?: string; owner_name?: string }; result?: { generated: number; failed: number; files: string[]; errors?: string[] } }
}

const workerListeners = new Set<(event: WorkerTaskEvent) => void>()
const activeWorkerTasks = new Map<string, { cancelled: boolean; abort: AbortController }>()

function emitWorkerEvent(event: WorkerTaskEvent): void {
  for (const listener of [...workerListeners]) listener(event)
}

/** Server-side ZIP render for a batch job; returns (filename, blob). */
async function renderBatchZip(
  mode: 'letters' | 'receipts',
  ids: number[],
  signal: AbortSignal
): Promise<{ filename: string; blob: Blob }> {
  const stamp = new Date().toISOString().slice(0, 10)
  if (mode === 'letters') {
    const blob = await apiClient.fetchPdf(`/api/letters/export-zip?ids=${ids.join(',')}`, signal)
    return { filename: `maintenance_letters_${stamp}.zip`, blob }
  }
  const blob = await apiClient.fetchPdf(`/api/payments/export-receipts-zip?ids=${ids.join(',')}`, signal)
  return { filename: `receipts_${stamp}.zip`, blob }
}

async function runCloudBatchTask(taskId: string, data: Record<string, unknown>): Promise<void> {
  const task = activeWorkerTasks.get(taskId)
  if (!task) return
  const { abort, cancelled } = task

  const mode = (data.mode === 'receipts' || data.mode === 'letters') ? data.mode as 'letters' | 'receipts' : null
  const rawIds = mode === 'receipts' ? data.paymentIds : data.letterIds
  const ids = Array.isArray(rawIds) ? rawIds.map(Number).filter((n) => Number.isFinite(n)) : []
  const total = ids.length

  if (!mode || total === 0) {
    activeWorkerTasks.delete(taskId)
    emitWorkerEvent({
      taskId,
      type: 'error',
      error: { message: mode ? 'No items selected for the batch job' : 'This batch task is not available in the web app' },
    })
    return
  }

  emitWorkerEvent({ taskId, type: 'progress', current: 0, total })

  try {
    const { filename, blob } = await renderBatchZip(mode, ids, abort.signal)
    if (cancelled) return
    emitWorkerEvent({ taskId, type: 'progress', current: total, total })
    downloadFileBlob(blob, filename, 'application/zip')
    if (cancelled) return
    activeWorkerTasks.delete(taskId)
    // The server streams the whole ZIP or fails closed (HTTP error) — there is
    // no partial success surface, so report every requested item as rendered.
    emitWorkerEvent({
      taskId,
      type: 'complete',
      current: total,
      total,
      data: { result: { generated: total, failed: 0, files: [filename], errors: [] } },
    })
  } catch (err: unknown) {
    activeWorkerTasks.delete(taskId)
    if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
      emitWorkerEvent({ taskId, type: 'cancel' })
      return
    }
    emitWorkerEvent({
      taskId,
      type: 'error',
      error: { message: err instanceof Error ? err.message : 'Batch generation failed' },
    })
  }
}

const cloud = {
  projects: {
    getAll: () => apiClient.get<Project[]>('/api/projects/'),
    getById: (id: number) => apiClient.get<Project>(`/api/projects/${id}`),
    create: (data: Project) => apiClient.post<Project>('/api/projects/', data),
    update: (id: number, data: Partial<Project>) => apiClient.patch<Project>(`/api/projects/${id}`, data),
    delete: (id: number) => apiClient.del<{ success: boolean }>(`/api/projects/${id}`),
    getDashboardStats: (projectId?: number, financialYear?: string, unitType?: string, status?: string) =>
      apiClient.get<{ projects: number; units: number; pending_units: number; collected_this_year: number; total_billed: number; total_outstanding: number }>(
        `/api/projects/stats/dashboard${buildQuery({ projectId, financialYear, unitType, status })}`
      ),
    getSetupSummary: (projectId: number, financialYear?: string) =>
      apiClient.get<Record<string, unknown>>(`/api/projects/${projectId}/setup-summary${buildQuery({ financialYear })}`),
    getSetupSummaries: (financialYear?: string) =>
      apiClient.get<Array<Record<string, unknown>>>(`/api/projects/setup-summaries${buildQuery({ financialYear })}`),
    getSectorPaymentConfigs: (projectId: number) =>
      apiClient.get<ProjectSectorPaymentConfig[]>(`/api/projects/${projectId}/sector-configs`),
    saveSectorPaymentConfigs: (projectId: number, configs: Partial<ProjectSectorPaymentConfig>[]) =>
      apiClient.put<{ success: boolean }>(`/api/projects/${projectId}/sector-configs`, { configs }),
    getChargesConfig: (projectId: number) =>
      apiClient.get<ProjectChargesConfig>(`/api/projects/${projectId}/charges-config`),
    saveChargesConfig: (config: ProjectChargesConfig) =>
      apiClient.put<ProjectChargesConfig>(`/api/projects/${config.project_id}/charges-config`, config),
    importStandardWorkbookProject: (payload: unknown) =>
      apiClient.post<unknown>('/api/projects/import-workbook', payload),
    previewStandardWorkbook: (file: File) => {
      // CHG3-009: server-side parse + preview (no writes)
      const form = new FormData()
      form.append('file', file)
      return apiClient.uploadFile<unknown>('/api/projects/import-workbook/preview', form)
    },
    bulkDelete: (ids: number[]) =>
      Promise.all(ids.map((id) => apiClient.del<{ success: boolean }>(`/api/projects/${id}`))).then(() => ({ success: true })),
    getAddonTemplates: (projectId: number) =>
      apiClient.get<Array<Record<string, unknown>>>(`/api/addon-templates/project/${projectId}`),
    getEnabledAddonTemplates: (projectId: number) =>
      apiClient.get<Array<Record<string, unknown>>>(`/api/addon-templates/project/${projectId}/enabled`),
    createAddonTemplate: (template: unknown) =>
      apiClient.post<Record<string, unknown>>('/api/addon-templates/', template),
    updateAddonTemplate: (id: number, template: unknown) =>
      apiClient.patch<Record<string, unknown>>(`/api/addon-templates/${id}`, template),
    deleteAddonTemplate: (id: number) =>
      apiClient.del<{ success: boolean }>(`/api/addon-templates/${id}`),
    reorderAddonTemplates: (templates: unknown) =>
      apiClient.post<{ success: boolean }>('/api/addon-templates/reorder', { templates }),
    initializeDefaultAddonTemplates: (projectId: number) =>
      apiClient.post<{ success: boolean }>(`/api/addon-templates/initialize/${projectId}`),
    migrateAddonTemplates: (projectId: number) =>
      apiClient.post<{ success: boolean }>(`/api/addon-templates/migrate/${projectId}`),
  },

  units: {
    getAll: () => apiClient.get<Unit[]>('/api/units/'),
    getByProject: (projectId: number) =>
      apiClient.get<Unit[]>(`/api/units/${buildQuery({ projectId })}`),
    create: (unit: Unit) => apiClient.post<Unit>('/api/units/', unit),
    update: (id: number, unit: Partial<Unit>) => apiClient.patch<Unit>(`/api/units/${id}`, unit),
    delete: (id: number) => apiClient.del<{ success: boolean }>(`/api/units/${id}`),
    bulkDelete: (ids: number[]) =>
      apiClient.post<{ success: boolean }>('/api/units/bulk-delete', { ids }),
    bulkCreate: (_units: Unit[]) =>
      Promise.reject(new Error('Bulk create not available in cloud mode')),
    importUnits: (projectId: number, file: File, dryRun: boolean) => {
      // CHG3-009: server-side Excel parse + validate + transactional import
      const form = new FormData()
      form.append('file', file)
      form.append('projectId', String(projectId))
      const q = dryRun ? '?dryRun=true' : ''
      return apiClient.uploadFile<unknown>(`/api/units/import${q}`, form)
    },
    importLedger: (projectId: number, file: File, dryRun: boolean) => {
      // CHG3-009: server-side Excel parse + validate + transactional import
      const form = new FormData()
      form.append('file', file)
      form.append('projectId', String(projectId))
      const q = dryRun ? '?dryRun=true' : ''
      return apiClient.uploadFile<unknown>(`/api/units/import-ledger${q}`, form)
    },
  },

  letters: {
    getAll: async () => ((await apiClient.get<MaintenanceLetter[]>('/api/letters/')).map(flattenLetterUnit)),
    getByProject: async (projectId: number) =>
      ((await apiClient.get<MaintenanceLetter[]>(`/api/letters/${buildQuery({ projectId })}`)).map(flattenLetterUnit)),
    getById: async (id: number) => flattenLetterUnit(await apiClient.get<MaintenanceLetter>(`/api/letters/${id}`)),
    update: async (id: number, updates: Partial<MaintenanceLetter>) =>
      flattenLetterUnit(await apiClient.patch<MaintenanceLetter>(`/api/letters/${id}`, updates)),
    createBatch: (params: {
      projectId: number
      unitIds?: number[]
      financialYear: string
      letterDate: string
      dueDate: string
      addOns?: { addon_name: string; addon_amount: number }[]
    }) => apiClient.post<BatchLetterResult>('/api/letters/batch', {
      projectId: params.projectId,
      unitIds: params.unitIds,
      financialYear: params.financialYear,
      letterDate: params.letterDate,
      dueDate: params.dueDate,
      addOns: params.addOns,
    }),
    delete: (id: number) => apiClient.del<{ success: boolean }>(`/api/letters/${id}`),
    bulkDelete: (ids: number[]) =>
      apiClient.post<{ success: boolean }>('/api/letters/bulk-delete', { ids }),
    generatePdf: async (id: number) => {
      // CHG3-007: real server-rendered PDF bytes → browser download, blob URL returned
      const blob = await apiClient.fetchPdf(`/api/letters/${id}/pdf`)
      return downloadPdfBlob(blob, `MaintenanceLetter_${id}.pdf`)
    },
    getAddOns: (id: number) => apiClient.get<LetterAddOn[]>(`/api/letters/${id}/addons`),
    getAllAddOns: () =>
      apiClient.get<LetterAddOn[]>('/api/letters/addons/all'),
    // C-3 / UI-004: server streams a ZIP of freshly rendered PDFs for the
    // given letter ids (project isolation enforced server-side).
    exportZip: async (ids: number[]) => {
      const blob = await apiClient.fetchPdf(`/api/letters/export-zip?ids=${ids.join(',')}`)
      const stamp = new Date().toISOString().slice(0, 10)
      return downloadFileBlob(blob, `maintenance_letters_${stamp}.zip`, 'application/zip')
    },
    addAddOn: (params: {
      unit_id: number
      financial_year: string
      addon_name: string
      addon_amount: number
      remarks?: string
    }) => apiClient.post<LetterAddOn>('/api/letters/addons', params),
    deleteAddOn: (id: number) =>
      apiClient.del<{ success: boolean }>(`/api/letters/addons/${id}`),
    getRecalculationContext: async (id: number) =>
      (snakeToCamelKeys(await apiClient.get<LetterRecalculationContext>(`/api/letters/${id}/recalculation-context`))) as LetterRecalculationContext,
    recalculateFromCurrentRate: async (id: number) =>
      flattenLetterUnit(await apiClient.post<MaintenanceLetter>(`/api/letters/${id}/recalculate`, {})),
  },

  rates: {
    getAll: () => apiClient.get<MaintenanceRate[]>('/api/rates/'),
    getByProject: (projectId: number) =>
      apiClient.get<MaintenanceRate[]>(`/api/rates/${buildQuery({ projectId })}`),
    create: (rate: MaintenanceRate) => apiClient.post<MaintenanceRate>('/api/rates/', rate),
    update: (id: number, rate: Partial<MaintenanceRate>) =>
      apiClient.patch<MaintenanceRate>(`/api/rates/${id}`, rate),
    delete: (id: number) => apiClient.del<{ success: boolean }>(`/api/rates/${id}`),
    getSlabs: (rateId: number) => apiClient.get<MaintenanceSlab[]>(`/api/rates/${rateId}/slabs`),
    addSlab: (slab: MaintenanceSlab) =>
      apiClient.post<MaintenanceSlab>(`/api/rates/${slab.rate_id}/slabs`, slab),
    updateSlab: (id: number, slab: Partial<MaintenanceSlab>) =>
      apiClient.patch<MaintenanceSlab>(`/api/rates/slabs/${id}`, slab),
    deleteSlab: (id: number) =>
      apiClient.del<{ success: boolean }>(`/api/rates/slabs/${id}`),
  },

  payments: {
    getAll: async () => ((await apiClient.get<Payment[]>('/api/payments/')).map(flattenPaymentUnit)),
    getByProject: async (projectId: number) =>
      ((await apiClient.get<Payment[]>(`/api/payments/${buildQuery({ projectId })}`)).map(flattenPaymentUnit)),
    create: async (payment: Payment) => flattenPaymentUnit(await apiClient.post<Payment>('/api/payments/', payment)),
    update: async (id: number, payment: Partial<Payment>) =>
      flattenPaymentUnit(await apiClient.patch<Payment>(`/api/payments/${id}`, payment)),
    delete: (id: number) => apiClient.del<{ success: boolean }>(`/api/payments/${id}`),
    bulkDelete: (ids: number[]) =>
      apiClient.post<{ success: boolean }>('/api/payments/bulk-delete', { ids }),
    generateReceiptPdf: async (id: number) => {
      // CHG3-007: real server-rendered PDF bytes → browser download, blob URL returned
      const blob = await apiClient.fetchPdf(`/api/payments/${id}/receipt-pdf`)
      return downloadPdfBlob(blob, `Receipt_${id}.pdf`)
    },
    // C-3 / UI-004: server streams a ZIP of freshly rendered receipt PDFs for
    // the given payment ids (project isolation enforced server-side).
    exportReceiptsZip: async (ids: number[]) => {
      const blob = await apiClient.fetchPdf(`/api/payments/export-receipts-zip?ids=${ids.join(',')}`)
      const stamp = new Date().toISOString().slice(0, 10)
      return downloadFileBlob(blob, `receipts_${stamp}.zip`, 'application/zip')
    },
    // CHG3-016: accountant verification lifecycle for manual + direct-UPI payments.
    getPending: async (projectId?: number) =>
      ((await apiClient.get<Payment[]>(`/api/payments/pending${buildQuery({ projectId })}`)).map(flattenPaymentUnit)),
    verify: async (id: number) => flattenPaymentUnit(await apiClient.post<Payment>(`/api/payments/${id}/verify`, {})),
    reject: (id: number, reason: string) =>
      apiClient.post<Payment>(`/api/payments/${id}/reject`, { reason }),
    reverse: (id: number, reason: string) =>
      apiClient.post<Payment>(`/api/payments/${id}/reverse`, { reason }),
  },

  reports: {
    getFinancialSummary: async (projectId?: number, filters?: FinancialReportFilters): Promise<FinancialReportSummary> => {
      const params: Record<string, unknown> = {}
      if (projectId) params.projectId = projectId
      if (filters?.searchText) params.searchText = filters.searchText
      if (filters?.selectedUnitType) params.unitType = filters.selectedUnitType
      if (filters?.selectedStatus) params.status = filters.selectedStatus
      if (filters?.outstandingRange) {
        if (filters.outstandingRange[0] != null) params.outstandingMin = filters.outstandingRange[0]
        if (filters.outstandingRange[1] != null) params.outstandingMax = filters.outstandingRange[1]
      }
      const raw = await apiClient.get<Record<string, unknown>>(`/api/reports/financial${buildQuery(params)}`)
      // httpFetch normalizes keys camelCase→snake_case, so the raw payload arrives
      // as { rows, years, stats:{total_billed,...}, yearly_totals:[{financial_year,...}] }.
      // Shape it into the UI contract (mirroring the desktop adapter):
      // rows carry nested `row[year] = {billed,paid,balance}` pivots plus `outstanding`
      // and `unit_status`; stats/yearlyTotals keep their camelCase field names.
      const years = (raw.years ?? []) as string[]
      const rawRows = (raw.rows ?? []) as Array<Record<string, unknown>>
      const rawStats = (raw.stats ?? {}) as Record<string, unknown>
      const rawTotals = (raw.yearly_totals ?? raw.yearlyTotals ?? []) as Array<Record<string, unknown>>

      const rows = rawRows.map((r) => {
        const out: Record<string, unknown> = { ...r }
        out.unit_status = r.unit_status ?? r.status
        out.outstanding = r.outstanding ?? r.total_outstanding
        for (const fy of years) {
          out[fy] = {
            billed: Number(r[`${fy}_billed`] ?? 0),
            paid: Number(r[`${fy}_paid`] ?? 0),
            balance: Number(r[`${fy}_balance`] ?? 0),
          }
        }
        return out
      })

      const yearlyTotals = years.map((fy) => {
        const t = rawTotals.find((x) => x.financial_year === fy || x.financialYear === fy || x.year === fy) as
          | Record<string, unknown>
          | undefined
        const billed = Number(t?.total_billed ?? t?.totalBilled ?? t?.billed ?? 0)
        const paid = Number(t?.total_collected ?? t?.totalCollected ?? t?.paid ?? 0)
        return {
          year: fy,
          billed,
          paid,
          balance: Number(t?.outstanding ?? t?.balance ?? billed - paid),
          unitCount: rows.filter((r) => Number(r[`${fy}_billed`] ?? 0) > 0).length,
        }
      })

      return {
        rows,
        years,
        stats: {
          totalBilled: Number(rawStats.total_billed ?? rawStats.totalBilled ?? 0),
          totalCollected: Number(rawStats.total_collected ?? rawStats.totalCollected ?? 0),
          outstanding: Number(rawStats.outstanding ?? 0),
        },
        yearlyTotals,
      }
    },
    getAvailableFinancialYears: (projectId?: number) =>
      apiClient.get<string[]>(`/api/reports/financial-years${buildQuery({ projectId })}`),
    exportFinancialReportExcel: async (params: {
      projectId?: number
      searchText?: string
      selectedUnitType?: string | null
      selectedStatus?: string | null
      outstandingMin?: number | null
      outstandingMax?: number | null
    }) => {
      // CHG3-008: real server-rendered XLSX → browser download, blob URL returned
      const query = buildQuery({
        projectId: params.projectId,
        searchText: params.searchText || undefined,
        selectedUnitType: params.selectedUnitType || undefined,
        selectedStatus: params.selectedStatus || undefined,
        outstandingMin: params.outstandingMin ?? undefined,
        outstandingMax: params.outstandingMax ?? undefined,
      })
      const blob = await apiClient.fetchPdf(`/api/reports/financial-export${query}`)
      return downloadFileBlob(blob, 'Financial_Report.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    },
  },

  settings: {
    getAll: () => apiClient.get<Array<{ key: string; value: string | null }>>('/api/settings/'),
    update: (key: string, value: string) =>
      apiClient.put<{ key: string; value: string | null }>(`/api/settings/${key}`, { value }),
    delete: (key: string) =>
      apiClient.del<{ success: boolean }>(`/api/settings/${key}`),
  },

  whatsapp: {
    sendLetter: (payload: { projectId: number; unitId: number; letterId: number; recipientPhone: string; pdfUrl?: string }) =>
      apiClient.post<Record<string, unknown>>('/api/whatsapp/letter', payload),
    sendPaymentLink: (payload: { projectId: number; unitId: number; letterId?: number; recipientPhone: string; paymentUrl: string; amount: number; dueDate?: string }) =>
      apiClient.post<Record<string, unknown>>('/api/whatsapp/payment-link', payload),
    sendReceipt: (payload: { projectId: number; unitId: number; paymentId: number; recipientPhone: string; pdfUrl?: string; receiptNumber?: string }) =>
      apiClient.post<Record<string, unknown>>('/api/whatsapp/receipt', payload),
    listLogs: (params?: { projectId?: number; status?: string; recipient?: string; letterId?: number; paymentId?: number }) => {
      const query = new URLSearchParams()
      if (params?.projectId) query.set('projectId', String(params.projectId))
      if (params?.status) query.set('status', params.status)
      if (params?.recipient) query.set('recipient', params.recipient)
      if (params?.letterId) query.set('letterId', String(params.letterId))
      if (params?.paymentId) query.set('paymentId', String(params.paymentId))
      return apiClient.get<Array<Record<string, unknown>>>(`/api/whatsapp/logs${query.toString() ? `?${query}` : ''}`)
    },
    retry: (id: string) => apiClient.post<Record<string, unknown>>(`/api/whatsapp/logs/${id}/retry`, {}),
  },
  paymentLinks: {
    create: (payload: { projectId: number; unitId: number; letterId: number; expiresInDays?: number }) =>
      apiClient.post<{ paymentUrl: string; link: { token: string; amount: number } }>('/api/payment-links', payload),
    cancel: (id: string) =>
      apiClient.del<Record<string, unknown>>(`/api/payment-links/${id}`),
  },
  // CHG3-016: per-society direct UPI/VPA configuration (manual + direct UPI only).
  paymentConfig: {
    get: (projectId: number) =>
      apiClient.get<{
        config: {
          upiId?: string | null
          payeeName?: string | null
          bankDescription?: string | null
          instructions?: string | null
          isActive?: boolean
        } | null
        is_configured: boolean
        upi_uri: string | null
        qr_data_url: string | null
        instructions: string | null
        bank_description: string | null
      }>(`/api/payments/payment-config/${projectId}`),
    update: (projectId: number, data: {
      upiId?: string | null
      payeeName?: string | null
      bankDescription?: string | null
      instructions?: string | null
      isActive?: boolean
    }) => apiClient.put<Record<string, unknown>>(`/api/payments/payment-config/${projectId}`, data),
  },

  backup: {
    getConfig: () =>
      Promise.resolve({ enabled: false, intervalDays: 7 }),
    listBackups: async () => {
      const rows = await apiClient.get<Array<Record<string, unknown>>>('/api/backups/')
      // Cloud BackupLog rows → BackupListItem shape consumed by the Settings UI.
      return rows.map((r) => {
        const fileName = String(r.fileName ?? '')
        const sizeRaw = r.sizeBytes
        return {
          name: fileName.split('/').pop() || fileName,
          path: String(r.id ?? ''),
          timestamp: String(r.createdAt ?? ''),
          size: sizeRaw == null ? 0 : Number(sizeRaw),
          isVerifiedSnapshot: r.verifiedAt != null && r.status === 'completed',
        }
      })
    },
    getExportDefaultName: () => {
      const d = new Date().toISOString().slice(0, 10)
      return Promise.resolve(`barkat-backup-${d}.json`)
    },
    exportBackup: async (_path?: string) => {
      // CHG3-011: server creates the cloud backup, browser downloads the artifact.
      const created = await apiClient.post<{ id: string; key: string; sizeBytes: number }>('/api/backups/')
      const blob = await apiClient.fetchPdf(`/api/backups/${created.id}/download`)
      const name = created.key.split('/').pop() || 'barkat-backup.json'
      return { success: true, backupPath: downloadFileBlob(blob, name, 'application/json'), size: created.sizeBytes }
    },
    restoreBackup: async (file: File) => {
      // CHG3-011: server-side preview (no writes); caller confirms before commitRestore.
      const form = new FormData()
      form.append('file', file)
      return apiClient.uploadFile<unknown>('/api/backups/restore/preview', form)
    },
    commitRestore: async (file: File) => {
      // CHG3-011: validated commit — safety backup, transaction, verification.
      const form = new FormData()
      form.append('file', file)
      form.append('confirm', 'true')
      return apiClient.uploadFile<unknown>('/api/backups/restore', form)
    },
    createBackup: async () => {
      const result = await apiClient.post<{ id: string; key: string; sizeBytes: number }>('/api/backups/')
      return { success: true, backupPath: result.key }
    },
    // C-5 / UI-005: verify a stored backup against its stored checksum via the
    // existing CHG3-011 endpoint. Read-only; fails closed on R2/DB errors.
    verifyBackup: async (id: string) => {
      return apiClient.post<{ verified: boolean; id: string }>(`/api/backups/${id}/verify`, {})
    },
    startAutoBackup: (_intervalDays?: number) =>
      Promise.resolve({ enabled: false, intervalDays: 7 }),
    stopAutoBackup: () =>
      Promise.resolve({ enabled: false }),
  },

  batch: {
    createPayments: async (payments: Payment[]) => {
      // Send each payment individually — no batch endpoint yet
      const results: Array<{ index: number; payment_id?: number; error?: string }> = []
      let successful = 0
      let failed = 0
      for (let i = 0; i < payments.length; i++) {
        try {
          const result = await apiClient.post<{ id: number }>('/api/payments/', payments[i])
          results.push({ index: i, payment_id: result.id })
          successful++
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err)
          results.push({ index: i, error: msg })
          failed++
        }
      }
      return { successful, failed, results }
    },
    deletePayments: (ids: number[]) =>
      apiClient.post<{ successful: number; failed: number; results: Array<{ index: number; paymentId?: number; error?: string }> }>('/api/payments/bulk-delete', { ids }),
  },

  detailedLetters: {
    generateLetter: (projectId: number, unitId: number, financialYear: string) =>
      apiClient.post<Record<string, unknown>>('/api/letters/detailed-calculation', {
        project_id: projectId,
        unit_id: unitId,
        financial_year: financialYear,
      }),
    generatePdf: (projectId: number, unitId: number, financialYear: string) => {
      // C-1: real server-rendered detailed PDF by project/unit/FY
      const query = buildQuery({ projectId, unitId, financialYear })
      return apiClient.fetchPdf(`/api/letters/detailed-pdf${query}`)
        .then((blob) => downloadPdfBlob(blob, `MaintenanceLetter_${projectId}_${unitId}_${financialYear}.pdf`))
    },
    getRecalculationContext: async (id: number) =>
      (snakeToCamelKeys(await apiClient.get<LetterRecalculationContext>(`/api/letters/${id}/recalculation-context`))) as LetterRecalculationContext,
    recalculateFromCurrentRate: (id: number) =>
      apiClient.post<MaintenanceLetter>(`/api/letters/${id}/recalculate`, {}),
  },

  shell: {
    showItemInFolder: (_path: string) => { /* no-op in cloud */ },
    openOutputFolder: async (_folderType: string) => { /* no-op in cloud */ },
    exportOutputZip: async (_folderType: string, _destinationPath: string) =>
      ({ zipPath: '', fileCount: 0 }),
  },

  dialog: {
    selectLocalFile: async (_options: unknown): Promise<string | null> => null,
    saveFile: async (_options: unknown): Promise<string | null> => null,
  },

  database: {
    repair: async () =>
      apiClient.post<{ success: boolean; violations: Array<{ table: string; rowid: number; parent: string; fkid: number }>; logs: string[] }>('/api/database/repair', { confirm: true }),
  },

  system: {
    getAppInfo: async () => ({
      version: '2.0.0-cloud',
      isPackaged: false,
      platform: 'web',
    }),
  },

  worker: {
    // PRA-W1: real cloud batch runner (see runCloudBatchTask above) — executes
    // immediately over the server ZIP export and drives the progress modal
    // through the same event contract as the Electron worker.
    enqueueTask: (taskType: string, data: Record<string, unknown>) => {
      if (taskType !== 'batch-pdf') {
        return { taskId: '' }
      }
      const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      activeWorkerTasks.set(taskId, { cancelled: false, abort: new AbortController() })
      void runCloudBatchTask(taskId, data)
      return { taskId }
    },
    getStatus: async (taskId: string) =>
      activeWorkerTasks.has(taskId) ? ({ status: 'running' as const }) : ({ status: 'not_supported' as const }),
    cancel: (taskId: string) => {
      const task = activeWorkerTasks.get(taskId)
      if (task) {
        task.cancelled = true
        task.abort.abort()
      }
    },
    onProgress: (callback: (event: unknown) => void): (() => void) => {
      workerListeners.add(callback)
      return () => workerListeners.delete(callback)
    },
  },

  logging: {
    getErrorLogs: async (_limit?: number) => [],
    clearErrorLogs: async () => ({ success: true }),
  },
}

// ---------------------------------------------------------------------------
// Public API — matches apiBridge shape exactly
// ---------------------------------------------------------------------------

export const apiBridge = {
  projects: cloud.projects,
  units: cloud.units,
  letters: cloud.letters,
  rates: cloud.rates,
  payments: cloud.payments,
  reports: cloud.reports,
  settings: cloud.settings,
  whatsapp: cloud.whatsapp,
  paymentLinks: cloud.paymentLinks,
  paymentConfig: cloud.paymentConfig,
  backup: cloud.backup,
  batch: cloud.batch,
  detailedLetters: cloud.detailedLetters,
  shell: cloud.shell,
  dialog: cloud.dialog,
  database: cloud.database,
  system: cloud.system,
  worker: cloud.worker,
  logging: cloud.logging,
  files: {
    copyAssetFile: async (_s: string, _t: string) =>
      ({ success: false, error: 'File operations not available in cloud mode' }),
    validateAssetFile: async (_p: string) =>
      ({ exists: false, isValidImage: false, path: _p, error: 'File validation not available in cloud mode' }),
    // CHG3-010: private R2 asset upload via the files API (multipart field: file).
    uploadAsset: async (projectId: number, assetType: string, file: File) => {
      const form = new FormData()
      form.append('file', file)
      form.append('projectId', String(projectId))
      form.append('assetType', assetType)
      return apiClient.uploadFile<{ id: number; storageKey: string; mimeType: string; sizeBytes: number }>(
        '/api/files/upload', form)
    },
    getAssetUrl: (id: number) =>
      apiClient.get<{ url: string; expiresIn: number }>(`/api/files/${id}/url`),
    deleteAsset: (id: number) =>
      apiClient.del<{ success: boolean }>(`/api/files/${id}`),
  },
  dryRun: {
    previewImport: async () => ({ valid: false, conflicts: [], summary: { entities: {}, warnings: ['Not available in cloud mode'] } }),
    previewBilling: async () => ({ valid: false, conflicts: [], summary: { entities: {}, warnings: ['Not available in cloud mode'] } }),
    previewPayment: async () => ({ valid: false, conflicts: [], summary: { entities: {}, warnings: ['Not available in cloud mode'] } }),
  },
}
