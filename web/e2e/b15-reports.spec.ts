/**
 * b15a — Reports page (core Section-3): FY pivot render, Status filter,
 * server-rendered Excel export through the real UI button.
 *
 * Runtime policy: everything through the real UI over the real PostgreSQL
 * backend; the workbook bytes are persisted to e2e-artifacts and checked
 * for ZIP (xlsx) magic. One download per browser session (Chrome limit).
 */
import { test, expect } from '@playwright/test'
import {
  BASE,
  RT_PROJECT,
  RT_FY,
  ART_DIR,
  login,
  setWorkingProject,
} from './_rt'
import path from 'path'
import fs from 'fs'

test('reports: FY pivot renders, Status filter narrows rows, Export Excel downloads real workbook', async ({ page }) => {
  await login(page)
  // Pick the RT project id by name from the server-scoped projects API via
  // the page's own authenticated fetch layer.
  const rtPid = await page.evaluate(async () => {
    const token = localStorage.getItem('barkat_access_token')
    const res = await fetch('http://localhost:3002/api/projects/', {
      headers: { Authorization: `Bearer ${token ?? ''}` },
    })
    if (res.status !== 200) return null
    const body = (await res.json()) as Array<{ id: number; name: string }>
    const found = body.find((p) => p.name === 'Runtime Acceptance Project')
    return found ? found.id : null
  })
  expect(rtPid, 'Runtime Acceptance Project exists').not.toBeNull()
  await setWorkingProject(page, rtPid as number)

  await page.goto(`${BASE}/reports`)
  await page.waitForLoadState('load')

  // FY columns materialize from the live dataset (RT letters are FY 2026-27).
  await expect(
    page.locator('.report-year-card-title', { hasText: RT_FY }).first(),
  ).toBeVisible({ timeout: 30000 })
  // Pivot rows render in the table (RT units present).
  await expect(
    page.locator('.ant-table-tbody .ant-table-row').first(),
  ).toBeVisible({ timeout: 30000 })
  const rowsBefore = await page.locator('.ant-table-tbody .ant-table-row').count()
  expect(rowsBefore, 'rows rendered before filter').toBeGreaterThan(0)

  // Status filter narrows the pivot (FilterPanel dropdown button, real menu).
  await page.locator('button[aria-label="Status"]').click()
  await page
    .locator('.ant-dropdown-menu-item', { hasText: 'Sold' })
    .first()
    .click()
  await page.waitForTimeout(1200)
  const rowsAfter = await page.locator('.ant-table-tbody .ant-table-row').count()
  expect(rowsAfter, 'Status=Sold narrows the ledger').toBeGreaterThan(0)
  expect(rowsAfter).toBeLessThanOrEqual(rowsBefore)

  // Server-rendered Excel export via the real button — single download here.
  const dlPromise = page.waitForEvent('download', { timeout: 30000 })
  await page.getByRole('button', { name: /Export Excel/ }).click()
  const dl = await dlPromise
  expect(dl.suggestedFilename()).toBe('Financial_Report.xlsx')
  const target = path.join(ART_DIR, 'rt-financial-report.xlsx')
  fs.mkdirSync(ART_DIR, { recursive: true })
  await dl.saveAs(target)
  const size = fs.statSync(target).size
  const head = fs.readFileSync(target).subarray(0, 2).toString('binary')
  // eslint-disable-next-line no-console
  console.log(`[b15] Financial_Report.xlsx size=${size} magic=${head}`)
  expect(head, 'xlsx is a real ZIP container').toBe('PK')
  expect(size, 'workbook not empty').toBeGreaterThan(200)
})
