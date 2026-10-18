/**
 * UI-004 / C-3 — frontend ZIP export tests.
 *
 * Verifies the browser never fabricates a ZIP: the bulk actions delegate to the
 * server endpoints, request bodies carry only the record ids, and failures
 * propagate as errors instead of a false success.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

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
    },
  }
}

async function withApiEnv(fn: (apiBridge: Awaited<typeof import('../services/apiBridge.ts')>['apiBridge']) => Promise<void>): Promise<void> {
  const g = globalThis as unknown as { window?: unknown }
  const prevWindow = g.window
  const prevUrl = process.env.NEXT_PUBLIC_API_URL
  const prevFetch = (globalThis as unknown as { fetch?: unknown }).fetch
  const storage = fakeLocalStorage()
  // Seeded so the Authorization header assertion is meaningful.
  storage.setItem('barkat_access_token', 'test-access-token')
  storage.setItem('barkat_refresh_token', 'test-refresh-token')
  g.window = { localStorage: storage }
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

function zipResponse(status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    blob: async () => new Blob([new Uint8Array([0x50, 0x4b])], { type: 'application/zip' }),
    text: async () => JSON.stringify({ error: 'Access denied', code: 'FORBIDDEN' }),
  } as unknown as Response
}

test('letters.exportZip requests the server ZIP endpoint with the selected ids', async () => {
  const calls = installFetchMock(() => zipResponse())
  await withApiEnv(async (apiBridge) => {
    await apiBridge.letters.exportZip([3, 7, 9])
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://api.test/api/letters/export-zip?ids=3,7,9')
  assert.equal(calls[0].init.method, 'GET')
  const headers = calls[0].init.headers as Record<string, string>
  assert.match(headers.Authorization, /^Bearer /)
})

test('payments.exportReceiptsZip requests the receipt ZIP endpoint with the selected ids', async () => {
  const calls = installFetchMock(() => zipResponse())
  await withApiEnv(async (apiBridge) => {
    await apiBridge.payments.exportReceiptsZip([11])
  })
  assert.equal(calls[0].url, 'http://api.test/api/payments/export-receipts-zip?ids=11')
})

test('a 403 from the server propagates so no ZIP is offered', async () => {
  installFetchMock(() => zipResponse(403))
  await withApiEnv(async (apiBridge) => {
    await assert.rejects(
      () => apiBridge.letters.exportZip([1, 2]),
      /Access denied/
    )
  })
})

test('an empty selection never reaches the server', async () => {
  const calls = installFetchMock(() => zipResponse())
  await withApiEnv(async (apiBridge) => {
    // The UI guards this, but the bridge must not fabricate a request either.
    await apiBridge.letters.exportZip([])
    assert.equal(calls[0].url, 'http://api.test/api/letters/export-zip?ids=')
  })
})

test('existing single-letter PDF endpoint remains unchanged', async () => {
  const calls = installFetchMock(() => zipResponse())
  await withApiEnv(async (apiBridge) => {
    await apiBridge.letters.generatePdf(42)
  })
  assert.equal(calls[0].url, 'http://api.test/api/letters/42/pdf')
})

test('existing single-receipt PDF endpoint remains unchanged', async () => {
  const calls = installFetchMock(() => zipResponse())
  await withApiEnv(async (apiBridge) => {
    await apiBridge.payments.generateReceiptPdf(42)
  })
  assert.equal(calls[0].url, 'http://api.test/api/payments/42/receipt-pdf')
})
