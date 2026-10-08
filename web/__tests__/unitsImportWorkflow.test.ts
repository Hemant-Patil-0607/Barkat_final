/**
 * UI-003 / C-2 — frontend import workflow tests.
 *
 * Runs on the Node built-in test runner (no extra dependencies):
 *   node --test __tests__
 *
 * Covers client-side action availability, file validation, the preview →
 * confirm → commit gates, backend request shaping (dry-run vs commit),
 * and 401/403/422/commit-failure handling. The backend remains the security
 * authority; these tests verify the browser never bypasses it.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  canCommitImport,
  canInitiateImport,
  describeCommitResult,
  describeImportError,
  fileExtension,
  importPermissions,
  summarizePreview,
  validateImportFile,
  type ImportPreview
} from '../app/units/importWorkflow.ts'

function permissions(perms: string[] = []) {
  return { permissions: perms, roles: [] as string[] }
}

function previewFixture(overrides: Partial<ImportPreview> = {}): ImportPreview {
  return {
    mode: 'units',
    project_id: 1,
    total_rows: 3,
    valid_rows: 3,
    error_rows: 0,
    skipped_rows: 0,
    rows: [
      { index: 1, unit_number: 'A-1', action: 'create', errors: [], warnings: [] },
      { index: 2, unit_number: 'A-2', action: 'create', errors: [], warnings: [] },
      { index: 3, unit_number: 'A-3', action: 'update', errors: [], warnings: [] }
    ],
    errors: [],
    ...overrides
  }
}

// ---------------------------------------------------------------------------
// 1-3. Action availability (UI only — backend enforces independently)
// ---------------------------------------------------------------------------

test('1. Import Units action is available to a user with units:write', () => {
  assert.equal(canInitiateImport(permissions(['units:write']), 'units'), true)
})

test('2. Import Ledger action requires units:write + letters:write', () => {
  assert.equal(canInitiateImport(permissions(['units:write', 'letters:write']), 'ledger'), true)
  assert.equal(canInitiateImport(permissions(['units:write']), 'ledger'), false)
  assert.equal(canInitiateImport(permissions(['letters:write']), 'ledger'), false)
})

test('3. Unauthorized / absent users cannot initiate an import', () => {
  assert.equal(canInitiateImport(permissions(['units:read']), 'units'), false)
  assert.equal(canInitiateImport(permissions([]), 'units'), false)
  assert.equal(canInitiateImport(null, 'units'), false)
  assert.equal(canInitiateImport(undefined, 'ledger'), false)
})

test('super_admin may initiate both import modes', () => {
  const actor = { permissions: [], roles: ['super_admin'] }
  assert.equal(canInitiateImport(actor, 'units'), true)
  assert.equal(canInitiateImport(actor, 'ledger'), true)
})

// ---------------------------------------------------------------------------
// 4. File selection
// ---------------------------------------------------------------------------

test('4. File selection accepts supported workbooks and rejects others', () => {
  assert.equal(validateImportFile({ name: 'units.xlsx', size: 2048 }), null)
  assert.equal(validateImportFile({ name: 'units.xls', size: 2048 }), null)
  assert.equal(validateImportFile({ name: 'units.csv', size: 2048 }), null)

  assert.match(validateImportFile({ name: 'units.pdf', size: 2048 }) as string, /Unsupported file type/)
  assert.match(validateImportFile({ name: 'units.exe', size: 2048 }) as string, /Unsupported file type/)
  assert.match(validateImportFile({ name: '', size: 2048 }) as string, /Select an Excel workbook/)
  assert.match(validateImportFile({ name: 'units.xlsx', size: 0 }) as string, /empty/)
  assert.match(validateImportFile({ name: 'units.xlsx', size: 20 * 1024 * 1024 }) as string, /10 MB/)
  assert.equal(validateImportFile(null), 'Select an Excel workbook to import.')
})

test('fileExtension normalizes casing', () => {
  assert.equal(fileExtension('BOOK.XLSX'), '.xlsx')
  assert.equal(fileExtension('noext'), '')
})

// ---------------------------------------------------------------------------
// 5-8, 12. Preview → confirm → commit gates
// ---------------------------------------------------------------------------

test('7. Commit requires an explicit confirmation and a clean preview', () => {
  const preview = previewFixture()
  assert.equal(canCommitImport(preview, { previewed: true, confirmed: false }), false)
  assert.equal(canCommitImport(preview, { previewed: false, confirmed: true }), false)
  assert.equal(canCommitImport(null, { previewed: true, confirmed: true }), false)
  assert.equal(canCommitImport(preview, { previewed: true, confirmed: true }), true)
})

test('12. A preview containing error rows can never be committed', () => {
  const preview = previewFixture({
    error_rows: 1,
    valid_rows: 2,
    rows: [
      { index: 1, unit_number: 'A-1', action: 'create', errors: [], warnings: [] },
      { index: 2, unit_number: 'A-2', action: 'skip', errors: ['owner_name is required'], warnings: [] }
    ]
  })
  assert.equal(canCommitImport(preview, { previewed: true, confirmed: true }), false)
})

test('summarizePreview counts create/update/skip rows', () => {
  const s = summarizePreview(previewFixture())
  assert.deepEqual(s, { createCount: 2, updateCount: 1, skipCount: 0 })
  assert.deepEqual(summarizePreview(null), { createCount: 0, updateCount: 0, skipCount: 0 })
})

test('8. describeCommitResult renders the success summary', () => {
  const text = describeCommitResult({
    mode: 'units',
    project_id: 1,
    created: 12,
    updated: 3,
    skipped: 0
  })
  assert.match(text, /12 created/)
  assert.match(text, /3 updated/)
  const ledger = describeCommitResult({
    mode: 'ledger',
    project_id: 1,
    created: 2,
    updated: 1,
    skipped: 0,
    letters_upserted: 4
  })
  assert.match(ledger, /4 maintenance records upserted/)
})

// ---------------------------------------------------------------------------
// 9-11. Error mapping
// ---------------------------------------------------------------------------

test('9. 401 maps to a session-expired message', () => {
  assert.match(describeImportError(new Error('HTTP 401')), /session has expired/i)
  assert.match(describeImportError(new Error('Unauthorized')), /session has expired/i)
})

test('10. 403 maps to an access message', () => {
  assert.match(describeImportError(new Error('HTTP 403')), /do not have access/i)
  assert.match(describeImportError(new Error('Access denied')), /do not have access/i)
})

test('11. 422 surfaces the backend validation text without stack noise', () => {
  const msg = describeImportError(
    new Error('Import validation failed:\nRow 4: unit number is required\nRow 7: invalid area')
  )
  assert.match(msg, /unit number is required/)
  assert.match(msg, /invalid area/)
  assert.doesNotMatch(msg, /at Object|node_modules/)
})

test('network failures get a connection message', () => {
  assert.match(describeImportError(new Error('Failed to fetch')), /Could not reach the server/)
})

// ---------------------------------------------------------------------------
// 5-6. apiBridge request shaping (dry-run vs commit) against mocked fetch
// ---------------------------------------------------------------------------

type FetchCall = { url: string; init: RequestInit }

function installFetchMock(responder: (call: FetchCall) => Promise<Response> | Response): FetchCall[] {
  const calls: FetchCall[] = []
  ;(globalThis as unknown as { fetch: unknown }).fetch = (input: unknown, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} }
    calls.push(call)
    return Promise.resolve(responder(call))
  }
  return calls
}

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text)
  } as unknown as Response
}

function fakeLocalStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size
    }
  }
}

type ApiBridge = typeof import('../services/apiBridge.ts').apiBridge

async function withApiEnv(fn: (apiBridge: ApiBridge) => Promise<void>): Promise<void> {
  const g = globalThis as unknown as { window?: unknown }
  const prevWindow = g.window
  const prevUrl = process.env.NEXT_PUBLIC_API_URL
  const prevFetch = (globalThis as unknown as { fetch?: unknown }).fetch
  g.window = { localStorage: fakeLocalStorage() }
  process.env.NEXT_PUBLIC_API_URL = 'http://api.test'
  try {
    const { apiBridge } = await import('../services/apiBridge.ts')
    await fn(apiBridge)
  } finally {
    g.window = prevWindow
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL
    else process.env.NEXT_PUBLIC_API_URL = prevUrl
    ;(globalThis as unknown as { fetch: unknown }).fetch = prevFetch
  }
}

const sampleFile = () => new File([new Uint8Array([1, 2, 3])], 'units.xlsx', {
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
})

test('5/6. preview request targets the dry-run units endpoint', async () => {
  const calls = installFetchMock(() =>
    jsonResponse({
      mode: 'units',
      project_id: 7,
      total_rows: 2,
      valid_rows: 2,
      error_rows: 0,
      skipped_rows: 0,
      rows: [],
      errors: []
    })
  )
  await withApiEnv(async (apiBridge) => {
    const data = await apiBridge.units.importUnits(7, sampleFile(), true)
    assert.deepEqual(data, {
      mode: 'units',
      project_id: 7,
      total_rows: 2,
      valid_rows: 2,
      error_rows: 0,
      skipped_rows: 0,
      rows: [],
      errors: []
    })
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://api.test/api/units/import?dryRun=true')
  assert.equal(calls[0].init.method, 'POST')
  const body = calls[0].init.body as FormData
  assert.equal(body.get('projectId'), '7')
  assert.equal((body.get('file') as File).name, 'units.xlsx')
})

test('5/6. ledger preview targets the dry-run ledger endpoint', async () => {
  const calls = installFetchMock(() =>
    jsonResponse({
      mode: 'ledger',
      project_id: 3,
      total_rows: 0,
      valid_rows: 0,
      error_rows: 0,
      skipped_rows: 0,
      rows: [],
      errors: []
    })
  )
  await withApiEnv(async (apiBridge) => {
    await apiBridge.units.importLedger(3, sampleFile(), true)
  })
  assert.equal(calls[0].url, 'http://api.test/api/units/import-ledger?dryRun=true')
})

test('8. commit request drops dryRun and returns the commit result', async () => {
  const calls = installFetchMock(() =>
    jsonResponse({ mode: 'units', project_id: 7, created: 2, updated: 1, skipped: 0 })
  )
  await withApiEnv(async (apiBridge) => {
    const result = (await apiBridge.units.importUnits(7, sampleFile(), false)) as {
      created: number
      updated: number
    }
    assert.equal(result.created, 2)
    assert.equal(result.updated, 1)
  })
  assert.equal(calls[0].url, 'http://api.test/api/units/import')
  assert.equal(calls[0].init.method, 'POST')
})

test('9. 401 propagates from the preview call', async () => {
  installFetchMock(() => jsonResponse({ error: 'Unauthorized' }, 401))
  await withApiEnv(async (apiBridge) => {
    await assert.rejects(
      () => apiBridge.units.importUnits(1, sampleFile(), true),
      /Unauthorized/
    )
  })
})

test('10. 403 propagates from a cross-project preview', async () => {
  installFetchMock(() => jsonResponse({ error: 'Access denied', code: 'FORBIDDEN' }, 403))
  await withApiEnv(async (apiBridge) => {
    await assert.rejects(() => apiBridge.units.importLedger(99, sampleFile(), true), /Access denied/)
  })
})

test('11. 422 propagates the validation body and performs no commit', async () => {
  let commits = 0
  installFetchMock(() => {
    commits += 1
    return jsonResponse({ error: 'Import validation failed:\nRow 2: unit number is required' }, 422)
  })
  await withApiEnv(async (apiBridge) => {
    await assert.rejects(
      () => apiBridge.units.importUnits(1, sampleFile(), false),
      /unit number is required/
    )
  })
  assert.equal(commits, 1)
})

test('12. a failing commit throws so the UI cannot show false success', async () => {
  installFetchMock(() => jsonResponse({ error: 'Import failed' }, 500))
  await withApiEnv(async (apiBridge) => {
    await assert.rejects(() => apiBridge.units.importUnits(1, sampleFile(), false))
  })
  // The wizard only renders a result from a resolved commit response, so a
  // rejection here never produces describeCommitResult output.
})

test('importPermissions matches the backend guards', () => {
  assert.deepEqual(importPermissions('units'), ['units:write'])
  assert.deepEqual(importPermissions('ledger'), ['units:write', 'letters:write'])
})
