export interface StandardWorkbookProjectPreview {
  project: {
    name: string
    address?: string
    city?: string
    state?: string
    pincode?: string
    status?: string
    template_type?: string
    import_profile_key?: string
    account_name?: string
    bank_name?: string
    account_no?: string
    ifsc_code?: string
    branch?: string
  }
  sector_configs: Array<Record<string, unknown>>
  rates: Array<Record<string, unknown>>
  payments: Array<Record<string, unknown>>
  rows: Array<Record<string, unknown>>
  unit_count: number
  ledger_row_count: number
  letter_count: number
  rate_count: number
  payment_count: number
  sector_codes: string[]
  unit_types: string[]
  blockers: string[]
  warnings: string[]
}

export interface StandardWorkbookParseResult {
  projects: StandardWorkbookProjectPreview[]
  workbook_blockers: string[]
  workbook_warnings: string[]
}

export function parseStandardWorkbook(_workbook: Record<string, unknown[][]>): StandardWorkbookParseResult {
  throw new Error('Standard workbook parsing is not available in web mode. Use cloud import instead.')
}
