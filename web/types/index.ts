export interface AuthUser {
  id: string
  email: string
  name: string
  roles: string[]
  permissions: string[]
  projectIds: number[] | null
}

export interface Project {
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

export interface Unit {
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

export interface MaintenanceLetter {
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

export interface LetterAddOn {
  id: number
  letter_id: number
  addon_name: string
  addon_amount: number
  remarks?: string
}

export interface BatchLetterResult {
  success: boolean
  created_count: number
  skipped_count: number
  created_letter_ids: number[]
  skipped_unit_ids: number[]
}

export interface MaintenanceRate {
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

export interface MaintenanceSlab {
  id?: number
  rate_id: number
  due_date: string
  discount_percentage: number
  is_early_payment: boolean
}

export interface Payment {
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

export interface ProjectSectorPaymentConfig {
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

export interface ProjectChargesConfig {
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

export interface FinancialReportFilters {
  searchText?: string
  selectedUnitType?: string | null
  selectedStatus?: string | null
  outstandingRange?: [number | null, number | null]
}

export interface FinancialReportSummary {
  rows: Array<Record<string, unknown>>
  years: string[]
  stats: { totalBilled: number; totalCollected: number; outstanding: number }
  yearlyTotals: Array<Record<string, unknown>>
}

export interface FinancialReportYearlyData {
  billed: number
  paid: number
  balance: number
}

export interface FinancialReportYearlyTotal {
  year: string
  unitCount: number
  billed: number
  paid: number
  balance: number
}

export interface FinancialReportRow extends Record<string, unknown> {
  project_id: number
  unit_id: number
  unit_number: string
  owner_name: string
  project_name?: string
  unit_type?: string
  unit_status?: string
  total_billed: number
  total_paid: number
  outstanding: number
}

export interface LetterRecalculationContext {
  canRecalculate: boolean
  blockers: string[]
  warnings: string[]
  receivedPaymentTotal: number
  laterFinancialYears: string[]
  savedRatePerSqft: number
  currentRatePerSqft: number | null
  savedDiscountPercentage: number
  currentDiscountPercentage: number | null
  savedPenaltyPercentage: number
  currentPenaltyPercentage: number | null
}

export interface LetterCalculation {
  unit_details: { plot_area: number; rate_per_sqft: number }
  current_year_charges: { base_amount: number }
  totals: {
    total_arrears_with_penalty: number
    early_payment_discount: number
    amount_payable_before_due: number
    amount_payable_after_due: number
  }
  arrears_breakdown: Array<{
    financial_year: string
    amount: number
    penalty: number
    total_with_penalty: number
  }>
  source_arrears_history: Array<{
    financial_year: string
    amount: number
    penalty: number
    total_with_penalty: number
  }>
  penalty_label?: string
}

export interface ProjectSetupSummary {
  project_id: number
  project_name: string
  template_type?: string
  import_profile_key?: string
  unit_count: number
  sector_codes: string[]
  configured_sector_codes: string[]
  sectors_missing_core_payment_config: string[]
  sectors_without_qr_coverage: string[]
  unit_types: string[]
  rate_years: string[]
  has_default_payment_details: boolean
  has_default_qr: boolean
  has_rate_for_financial_year: boolean
  missing_rate_unit_types: string[]
  blockers: string[]
  warnings: string[]
  ready_for_letters: boolean
}

export interface BackupExportResult {
  success: boolean
  backupPath?: string
  error?: string
}

export interface RestoreBackupResult {
  success: boolean
  requiresRestart?: boolean
  error?: string
}

export interface BatchPaymentResult {
  successful: number
  failed: number
  results: Array<{ index: number; payment_id?: number; error?: string }>
}

export interface DashboardStats {
  projects: number
  units: number
  pendingUnits: number
  collectedThisYear: number
  totalBilled: number
  totalOutstanding: number
}

export interface WorkerTaskResult {
  taskId: string
}

export interface WorkerProgressEvent {
  taskId?: string
  type?: 'start' | 'progress' | 'complete' | 'error' | 'cancel'
  current?: number
  total?: number
  error?: { message?: string }
  data?: {
    success?: boolean
    result?: {
      generated: number
      failed: number
      files: string[]
    }
  }
}

export interface BackupRestoreResult {
  success: boolean
  requiresRestart?: boolean
  error?: string
}
