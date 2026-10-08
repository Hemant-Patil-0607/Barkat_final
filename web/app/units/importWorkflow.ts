/**
 * Units / Ledger import workflow (UI-003 / C-2)
 *
 * Pure presentation-layer logic for the web import wizard. All financial and
 * persistence behavior lives in the existing CHG3-009 backend
 * (`POST /api/units/import` and `POST /api/units/import-ledger`); this module
 * only shapes the browser workflow around that contract:
 *
 *   1. select workbook (+ project)
 *   2. preview / dry-run  (zero writes — enforced server-side)
 *   3. review validation results
 *   4. explicit confirmation
 *   5. commit + result
 *
 * Kept dependency-free and free of React/DOM imports so it can be unit-tested
 * with the Node built-in test runner.
 */

export type ImportMode = 'units' | 'ledger'

/** Row-level preview entry — mirrors backend ImportPreviewRow (snake_case, as the API client normalizes). */
export interface ImportPreviewRow {
  index: number
  unit_number: string
  action: 'create' | 'update' | 'skip'
  errors: string[]
  warnings: string[]
}

/** Backend dry-run response — mirrors backend ImportPreview. */
export interface ImportPreview {
  mode: string
  project_id: number
  total_rows: number
  valid_rows: number
  error_rows: number
  skipped_rows: number
  rows: ImportPreviewRow[]
  errors: Array<{ index: number; unit_number: string; message: string }>
}

/** Backend commit response — mirrors backend ImportCommitResult. */
export interface ImportCommitResult {
  mode: string
  project_id: number
  created: number
  updated: number
  skipped: number
  letters_upserted?: number
}

/** Minimal auth surface used for client-side action availability. */
export interface ImportActor {
  permissions: string[]
  roles: string[]
}

export const IMPORT_ALLOWED_EXTENSIONS = ['.xlsx', '.xls', '.csv'] as const
/** Matches the backend multer memory cap (10MB) so oversized files fail early. */
export const IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024

/** Existing backend permissions required per mode (never used as the security boundary). */
export function importPermissions(mode: ImportMode): string[] {
  return mode === 'ledger' ? ['units:write', 'letters:write'] : ['units:write']
}

/** Client-side availability only — the backend re-checks every request. */
export function canInitiateImport(actor: ImportActor | null | undefined, mode: ImportMode): boolean {
  if (!actor) return false
  if (actor.roles.includes('super_admin')) return true
  return importPermissions(mode).every((p) => actor.permissions.includes(p))
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot).toLowerCase() : ''
}

/** Returns a blocking reason, or null when the file looks acceptable. */
export function validateImportFile(file: { name: string; size: number } | null | undefined): string | null {
  if (!file) return 'Select an Excel workbook to import.'
  if (!file.name) return 'Select an Excel workbook to import.'
  if (!(IMPORT_ALLOWED_EXTENSIONS as readonly string[]).includes(fileExtension(file.name))) {
    return `Unsupported file type. Use one of: ${IMPORT_ALLOWED_EXTENSIONS.join(', ')}.`
  }
  if (file.size <= 0) return 'The selected file is empty.'
  if (file.size > IMPORT_MAX_FILE_BYTES) {
    return 'The selected file exceeds the 10 MB import limit.'
  }
  return null
}

/** Commit is only allowed after a successful preview and an explicit confirmation. */
export function canCommitImport(
  preview: ImportPreview | null,
  options: { previewed: boolean; confirmed: boolean },
): boolean {
  if (!preview || !options.previewed || !options.confirmed) return false
  if (!Number.isFinite(preview.total_rows) || preview.total_rows <= 0) return false
  if (!Number.isFinite(preview.error_rows) || preview.error_rows > 0) return false
  return true
}

/** Row-action counts shown in the preview step. */
export function summarizePreview(preview: ImportPreview | null): {
  createCount: number
  updateCount: number
  skipCount: number
} {
  if (!preview) return { createCount: 0, updateCount: 0, skipCount: 0 }
  return {
    createCount: preview.rows.filter((r) => r.action === 'create').length,
    updateCount: preview.rows.filter((r) => r.action === 'update').length,
    skipCount: preview.rows.filter((r) => r.action === 'skip').length,
  }
}

/** Human-readable import error, mapped from backend status codes. */
export function describeImportError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Import failed. Please try again.'

  if (/401|Unauthorized/i.test(raw)) {
    return 'Your session has expired. Sign in again to continue importing.'
  }
  if (/403|Forbidden|Access denied/i.test(raw)) {
    return 'You do not have access to the selected project. Choose a project you are assigned to.'
  }
  if (/422|validation failed/i.test(raw)) {
    return raw.replace(/^HTTP 422:?\s*/i, '')
  }
  if (/413|too large|limit/i.test(raw)) {
    return raw
  }
  if (/network|fetch|Failed to fetch|Load failed/i.test(raw)) {
    return 'Could not reach the server. Check your connection and try again.'
  }
  return raw || 'Import failed. Please try again.'
}

/** Success summary line shown after a commit. */
export function describeCommitResult(result: ImportCommitResult): string {
  const parts = [`${result.created} created`, `${result.updated} updated`]
  if (result.mode === 'ledger' && typeof result.letters_upserted === 'number') {
    parts.push(`${result.letters_upserted} maintenance records upserted`)
  }
  if (result.skipped > 0) parts.push(`${result.skipped} skipped`)
  return `Import complete: ${parts.join(', ')}.`
}

export const IMPORT_MODE_LABELS: Record<ImportMode, string> = {
  units: 'Units',
  ledger: 'Ledger',
}
