/**
 * API Bridge — single data layer for Electron + Cloud modes.
 *
 * Electron/offline:  UI → apiBridge → window.api → IPC → SQLite
 * Cloud/browser:     UI → apiBridge → apiClient → HTTP → Backend → PostgreSQL
 *
 * Pages import this module instead of calling window.api directly.
 * The exact method interface matches window.api so existing consumers
 * require only an import-path change.
 */

import { apiClient, isCloudMode, buildQuery } from './apiClient'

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
  success: boolean
  created_count: number
  skipped_count: number
  created_letter_ids: number[]
  skipped_unit_ids: number[]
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
// IPC proxy — delegates to window.api when in Electron mode.
// Returns the IPC result directly (already snake_case from SQLite).
// ---------------------------------------------------------------------------

function requireIpc(method: string): never {
  throw new Error(`IPC not available: ${method}. Use cloud API or run in Electron.`)
}

// ---------------------------------------------------------------------------
// Cloud API methods — call backend HTTP endpoints.
// Responses are normalized camelCase → snake_case by apiClient.
// ---------------------------------------------------------------------------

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
    importStandardWorkbookProject: (_payload: unknown) =>
      Promise.reject(new Error('Standard workbook import not available in cloud mode')),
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
    importUnits: (_units: Unit[]) =>
      Promise.reject(new Error('Import units not available in cloud mode')),
    importLedger: (_params: unknown) =>
      Promise.reject(new Error('Import ledger not available in cloud mode')),
  },

  letters: {
    getAll: () => apiClient.get<MaintenanceLetter[]>('/api/letters/'),
    getByProject: (projectId: number) =>
      apiClient.get<MaintenanceLetter[]>(`/api/letters/${buildQuery({ projectId })}`),
    getById: (id: number) => apiClient.get<MaintenanceLetter>(`/api/letters/${id}`),
    update: (id: number, updates: Partial<MaintenanceLetter>) =>
      apiClient.patch<MaintenanceLetter>(`/api/letters/${id}`, updates),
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
    generatePdf: (id: number) =>
      apiClient.get<Record<string, unknown>>(`/api/letters/${id}/pdf`).then(() => {
        // In cloud mode, return a data URL or blob URL for the PDF-ready data
        // Full PDF rendering requires backend PDF service (puppeteer/PDFKit)
        return `cloud:letter:${id}:pdf`
      }),
    getAddOns: (id: number) => apiClient.get<LetterAddOn[]>(`/api/letters/${id}/addons`),
    getAllAddOns: () =>
      apiClient.get<LetterAddOn[]>('/api/letters/addons/all'),
    addAddOn: (params: {
      unit_id: number
      financial_year: string
      addon_name: string
      addon_amount: number
      remarks?: string
    }) => apiClient.post<LetterAddOn>('/api/letters/addons', params),
    deleteAddOn: (id: number) =>
      apiClient.del<{ success: boolean }>(`/api/letters/addons/${id}`),
    getRecalculationContext: (_id: number) =>
      Promise.reject(new Error('Recalculation context not available in cloud mode')),
    recalculateFromCurrentRate: (_id: number) =>
      Promise.reject(new Error('Recalculation not available in cloud mode')),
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
    getAll: () => apiClient.get<Payment[]>('/api/payments/'),
    getByProject: (projectId: number) =>
      apiClient.get<Payment[]>(`/api/payments/${buildQuery({ projectId })}`),
    create: (payment: Payment) => apiClient.post<Payment>('/api/payments/', payment),
    update: (id: number, payment: Partial<Payment>) =>
      apiClient.patch<Payment>(`/api/payments/${id}`, payment),
    delete: (id: number) => apiClient.del<{ success: boolean }>(`/api/payments/${id}`),
    bulkDelete: (ids: number[]) =>
      apiClient.post<{ success: boolean }>('/api/payments/bulk-delete', { ids }),
    generateReceiptPdf: (id: number) =>
      apiClient.get<Record<string, unknown>>(`/api/payments/${id}/receipt-pdf`).then(() => {
        // In cloud mode, return a reference — full PDF rendering needs backend service
        return `cloud:receipt:${id}:pdf`
      }),
  },

  reports: {
    getFinancialSummary: (projectId?: number, filters?: FinancialReportFilters) => {
      const params: Record<string, unknown> = {}
      if (projectId) params.projectId = projectId
      if (filters?.searchText) params.searchText = filters.searchText
      if (filters?.selectedUnitType) params.unitType = filters.selectedUnitType
      if (filters?.selectedStatus) params.status = filters.selectedStatus
      if (filters?.outstandingRange) {
        if (filters.outstandingRange[0] != null) params.outstandingMin = filters.outstandingRange[0]
        if (filters.outstandingRange[1] != null) params.outstandingMax = filters.outstandingRange[1]
      }
      return apiClient.get<FinancialReportSummary>(`/api/reports/financial${buildQuery(params)}`)
    },
    getAvailableFinancialYears: (projectId?: number) =>
      apiClient.get<string[]>(`/api/reports/financial-years${buildQuery({ projectId })}`),
    exportFinancialReportExcel: (_payload: unknown) =>
      Promise.reject(new Error('Excel export not available in cloud mode')),
  },

  settings: {
    getAll: () => apiClient.get<Array<{ key: string; value: string | null }>>('/api/settings/'),
    update: (key: string, value: string) =>
      apiClient.put<{ key: string; value: string | null }>(`/api/settings/${key}`, { value }),
    delete: (key: string) =>
      apiClient.del<{ success: boolean }>(`/api/settings/${key}`),
  },

  backup: {
    getConfig: () =>
      Promise.resolve({ enabled: false, intervalDays: 7 }),
    listBackups: () =>
      apiClient.get<Array<Record<string, unknown>>>('/api/backups/'),
    getExportDefaultName: () => {
      const d = new Date().toISOString().slice(0, 10)
      return Promise.resolve(`barkat-backup-${d}.json`)
    },
    exportBackup: async (_path: string) => {
      const result = await apiClient.post<{ id: string; key: string; sizeBytes: number }>('/api/backups/')
      return { success: true, backupPath: result.key, size: result.sizeBytes }
    },
    restoreBackup: (_path: string) =>
      Promise.reject(new Error('Cloud restore not available')),
    createBackup: async () => {
      const result = await apiClient.post<{ id: string; key: string; sizeBytes: number }>('/api/backups/')
      return { success: true, backupPath: result.key }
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
      apiClient.post<{ success: boolean }>('/api/payments/bulk-delete', { ids }),
  },

  detailedLetters: {
    generateLetter: (projectId: number, unitId: number, financialYear: string) =>
      apiClient.post<Record<string, unknown>>('/api/letters/detailed-calculation', {
        project_id: projectId,
        unit_id: unitId,
        financial_year: financialYear,
      }),
    generatePdf: (projectId: number, unitId: number, financialYear: string) =>
      apiClient.post<Record<string, unknown>>('/api/letters/detailed-calculation', {
        project_id: projectId,
        unit_id: unitId,
        financial_year: financialYear,
      }).then(() => {
        // Return a reference — full PDF rendering needs backend service
        return `cloud:detailed:${projectId}:${unitId}:${financialYear}:pdf`
      }),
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
    repair: async () => ({
      success: false,
      violations: [] as Array<{ table: string; rowid: number; parent: string; fkid: number }>,
      logs: ['Database repair not available in cloud mode'],
    }),
  },

  system: {
    getAppInfo: async () => ({
      version: '2.0.0-cloud',
      isPackaged: false,
      platform: 'web',
    }),
  },

  worker: {
    enqueueTask: async (_taskType: string, _data: Record<string, unknown>) =>
      ({ taskId: '' }),
    getStatus: async (_taskId: string) => ({ status: 'not_supported' }),
    cancel: async (_taskId: string) => { /* no-op */ },
    onProgress: (_callback: (event: unknown) => void): (() => void) => () => { /* no-op */ },
  },

  logging: {
    getErrorLogs: async (_limit?: number) => [],
    clearErrorLogs: async () => ({ success: true }),
  },
}

// ---------------------------------------------------------------------------
// Bridge — routes to IPC or cloud based on isCloudMode()
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type IpcApi = Record<string, any>
const w = typeof window !== 'undefined' ? window as unknown as { api?: IpcApi } : undefined
const ipcApi: IpcApi | undefined = w?.api

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getModule(module: string): any {
  if (!isCloudMode()) {
    if (!ipcApi) requireIpc(module)
    return ipcApi[module]
  }
  return (cloud as Record<string, unknown>)[module]
}

// ---------------------------------------------------------------------------
// Public API — matches window.api shape exactly
// ---------------------------------------------------------------------------

export const apiBridge = {
  get projects() {
    return getModule('projects')
  },
  get units() {
    return getModule('units')
  },
  get letters() {
    return getModule('letters')
  },
  get rates() {
    return getModule('rates')
  },
  get payments() {
    return getModule('payments')
  },
  get reports() {
    return getModule('reports')
  },
  get settings() {
    return getModule('settings')
  },
  get backup() {
    return getModule('backup')
  },
  get batch() {
    return getModule('batch')
  },
  get detailedLetters() {
    return getModule('detailedLetters')
  },
  get shell() {
    return getModule('shell')
  },
  get dialog() {
    return getModule('dialog')
  },
  get database() {
    return getModule('database')
  },
  get system() {
    return getModule('system')
  },
  get worker() {
    return getModule('worker')
  },
  get logging() {
    return getModule('logging')
  },
  get files() {
    if (!isCloudMode()) {
      if (!ipcApi) requireIpc('files')
      return ipcApi.files
    }
    return {
      copyAssetFile: async (_s: string, _t: string) =>
        ({ success: false, error: 'File operations not available in cloud mode' }),
      validateAssetFile: async (_p: string) =>
        ({ exists: false, isValidImage: false, path: _p, error: 'File validation not available in cloud mode' }),
    }
  },
  get dryRun() {
    if (!isCloudMode()) {
      if (!ipcApi) requireIpc('dryRun')
      return ipcApi.dryRun
    }
    return {
      previewImport: async () => ({ valid: false, conflicts: [], summary: { entities: {}, warnings: ['Not available in cloud mode'] } }),
      previewBilling: async () => ({ valid: false, conflicts: [], summary: { entities: {}, warnings: ['Not available in cloud mode'] } }),
      previewPayment: async () => ({ valid: false, conflicts: [], summary: { entities: {}, warnings: ['Not available in cloud mode'] } }),
    }
  },
}
