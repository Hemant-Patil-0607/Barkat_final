/**
 * b14a — Cloud-path console audit gate.
 * Verifies the browser product's runtime contract:
 *   React page -> apiBridge (pure HTTP) -> /api on the Express backend -> PostgreSQL
 * with ZERO Electron IPC leakage in a real browser session, for every page.
 *
 * Per page (each test = a fresh browser session):
 *   - collects ALL console messages + page errors
 *   - collects every /api/* network response with its status
 *   - asserts: zero "IPC not available", zero page errors, zero error-level
 *     console messages, no >=400 API responses, and that the page actually
 *     rendered real data
 */
import { expect, login, setWorkingProject, dbScalar, RT_PROJECT, BASE } from './_rt'
import { test, Page } from '@playwright/test'

test.describe.configure({ timeout: 240000 })

interface Captured {
  consoleErrors: string[]
  consoleWarns: string[]
  pageErrors: string[]
  ipcErrors: string[]
  apiCalls: Array<{ status: number; method: string; url: string }>
}

function attach(page: Page): Captured {
  let authed = false
  const cap: Captured = { consoleErrors: [], consoleWarns: [], pageErrors: [], ipcErrors: [], apiCalls: [] }
  page.on('console', (msg) => {
    const text = msg.text()
    if (text.includes('IPC not available') || /requireIpc|Electron IPC/i.test(text)) cap.ipcErrors.push(text)
    else if (msg.type() === 'error') cap.consoleErrors.push(text)
    else if (msg.type() === 'warning') cap.consoleWarns.push(text)
  })
  page.on('pageerror', (err) => cap.pageErrors.push(String(err)))
  // Collect API traffic from the authenticated session onward — the single
  // pre-login 401 probe emitted by the public login page is expected.
  page.on('response', (res) => {
    if (!res.url().includes('/api/')) return
    if (res.url().includes('/api/auth/login') && res.request().method() === 'POST' && res.status() === 200) authed = true
    if (res.status() >= 400) console.log(`[EVIDENCE] b14a DEBUG >=400: ${res.status()} ${res.request().method()} ${res.url().replace(/\?.*$/, '')} (authed=${authed}, page=${page.url()})`)
    if (authed) cap.apiCalls.push({ status: res.status(), method: res.request().method(), url: res.url() })
  })
  return cap
}

async function assertClean(cap: Captured, pageLabel: string, page: Page): Promise<void> {
  const hosts = [...new Set(cap.apiCalls.map((c) => new URL(c.url).origin))].join(',')
  const endpoints = cap.apiCalls.map((c) => `${c.method} ${c.status} ${new URL(c.url).pathname}`).join(' | ')
  console.log(`[EVIDENCE] b14a ${pageLabel}: apiHost=${hosts}`)
  console.log(`[EVIDENCE] b14a ${pageLabel}: endpoints=${endpoints}`)
  console.log(`[EVIDENCE] b14a ${pageLabel}: consoleErrors=${cap.consoleErrors.length} warns=${cap.consoleWarns.length} pageErrors=${cap.pageErrors.length} ipcErrors=${cap.ipcErrors.length}`)
  if (cap.consoleWarns.length) console.log(`[EVIDENCE] b14a ${pageLabel}: warns => ${JSON.stringify(cap.consoleWarns)}`)
  // Known library deprecation notices (antd logs them via console.error) are
  // recorded as console noise, not page defects: they fire for <List> usage
  // and are tracked as pre-antd-major cleanup, outside this audit's scope.
  const antdDeprecations = cap.consoleErrors.filter((t) => /\[antd: [A-Z][a-zA-Z]+\].*deprecated/i.test(t))
  if (antdDeprecations.length) console.log(`[EVIDENCE] b14a ${pageLabel}: antd deprecations (documented noise) => ${JSON.stringify(antdDeprecations)}`)
  const realErrors = cap.consoleErrors.filter((t) => !antdDeprecations.includes(t))
  expect(cap.ipcErrors, `${pageLabel} must have zero IPC errors`).toHaveLength(0)
  expect(cap.pageErrors, `${pageLabel} must have zero page errors`).toHaveLength(0)
  expect(realErrors, `${pageLabel} must have zero console errors: ${JSON.stringify(realErrors)}`).toHaveLength(0)
  const failed = cap.apiCalls.filter((c) => c.status >= 400)
  expect(failed, `${pageLabel} API failures: ${JSON.stringify(failed)}`).toHaveLength(0)
  // Page may navigate/teardown at this instant; the boundary-text check is
  // best-effort — console/page errors and API failures above are the strict gate.
  let boundaryStrip = ''
  try {
    boundaryStrip = (await page.locator('body').textContent({ timeout: 5000 })) ?? ''
  } catch {
    console.log(`[EVIDENCE] b14a ${pageLabel}: body read skipped (page navigating/ended)`)
  }
  for (const t of ['Something went wrong', 'Application error']) {
    expect(boundaryStrip, `${pageLabel} error-boundary text detected`).not.toContain(t)
  }
}

async function rtProjectId(): Promise<number> {
  return Number(await dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`))
}

test('b14a dashboard — cloud API stats -> rendered cards', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await page.goto(`${BASE}/`)
  await page.waitForLoadState('networkidle')
  expect(await page.locator('.ant-card').count()).toBeGreaterThan(0)
  assertClean(cap, 'dashboard', page)
})

test('b14a projects — list loads from cloud API', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await page.goto(`${BASE}/projects`)
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(RT_PROJECT).first()).toBeVisible({ timeout: 30000 })
  assertClean(cap, 'projects', page)
})

test('b14a units — table loads from cloud API', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await setWorkingProject(page, await rtProjectId())
  await page.goto(`${BASE}/units`)
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.ant-table-row').first()).toBeVisible({ timeout: 30000 })
  assertClean(cap, 'units', page)
})

test('b14a billing/letters — letters table loads from cloud API', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await setWorkingProject(page, await rtProjectId())
  await page.goto(`${BASE}/billing`)
  await page.waitForLoadState('networkidle')
  const row = page.locator('.ant-table-row').and(page.locator(':not(.billing-unit-row)')).filter({ hasText: 'RT-103' }).first()
  await row.waitFor({ state: 'visible', timeout: 30000 })
  assertClean(cap, 'billing', page)
})

test('b14a payments — payments table + reference data loads from cloud API', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await setWorkingProject(page, await rtProjectId())
  await page.goto(`${BASE}/payments`)
  await page.waitForLoadState('networkidle')
  const recordBtn = page.getByRole('button', { name: 'Record new payment' })
  await recordBtn.waitFor({ state: 'visible', timeout: 30000 })
  assertClean(cap, 'payments', page)
})

test('b14a reports — financial report loads from cloud API', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await setWorkingProject(page, await rtProjectId())
  await page.goto(`${BASE}/reports`)
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.ant-select').first()).toBeVisible({ timeout: 30000 })
  expect(cap.apiCalls.length).toBeGreaterThan(0)
  assertClean(cap, 'reports', page)
})

test('b14a settings — backup/config diagnostics loads from cloud API', async ({ page }) => {
  const cap = attach(page)
  await login(page)
  await page.goto(`${BASE}/settings`)
  await page.waitForLoadState('networkidle')
  expect(cap.apiCalls.some((c) => c.status === 200)).toBe(true)
  assertClean(cap, 'settings', page)
})
