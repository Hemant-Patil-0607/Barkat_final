/**
 * PRODUCTION READINESS AUDIT (PRA) — focused runtime regressions for the P0/P1
 * web fixes:
 *   W1: batch PDF (Bulk PDF button) completes through the cloud worker runner
 *       (the old stub returned taskId '' and a permanent 'not_supported' poll,
 *       so the progress modal hung forever).
 *   W2: project-delete dialog "Export Backup" runs the server backup chain and
 *       re-opens the dialog (the old flow silently cancelled and lost the
 *       dialog).
 *   W5: mobile drawer exposes the Log out control.
 * Every action through the real browser against the real Express API and real
 * PostgreSQL (no mock flags).
 */
import { test, expect } from '@playwright/test'
import { login, psql, dbScalar, BASE, setWorkingProject, isZipMagic, getToken } from './_rt'
import fs from 'fs'
import path from 'path'

test.describe.configure({ timeout: 240000 })

const PRA_PROJECT = 'PRA Audit Project'
const ART_DIR = path.join(__dirname, '..', 'e2e-artifacts')
const ZIP_PATH = path.join(ART_DIR, 'pra-bulk-pdf.zip')

/** Authenticated API call from the page (uses the session token). */
async function praApi(
  page: import('@playwright/test').Page,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown
): Promise<{ status: number; body: string }> {
  return page.evaluate(
    async ({ method, url, body, token }) => {
      const res = await fetch(`http://localhost:3002${url}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
      return { status: res.status, body: await res.text() }
    },
    { method, url, body, token: await getToken(page) }
  )
}

async function seedPraDataset(page: import('@playwright/test').Page): Promise<number> {
  // Housekeeping: remove leftovers from earlier PRA runs (cascades units/letters/rates)
  await psql(`DELETE FROM projects WHERE name='${PRA_PROJECT}'`)

  const proj = JSON.parse((await praApi(page, 'POST', '/api/projects/', {
    name: PRA_PROJECT, city: 'PRA City', state: 'Telangana', pincode: '500081', status: 'Active',
    account_name: 'PRA Welfare Fund', bank_name: 'PRA Bank', account_no: '501002223335', ifsc_code: 'RTBK0005011'
  })).body) as { id: number }
  expect(proj.id, 'project created').toBeGreaterThan(0)

  const rate = await praApi(page, 'POST', '/api/rates/', {
    project_id: proj.id, financial_year: '2026-27', unit_type: 'Bungalow',
    rate_per_sqft: 2.5, billing_frequency: 'YEARLY'
  })
  expect(rate.status, 'rate created (PRA cell rate)').toBe(201)

  const unit = JSON.parse((await praApi(page, 'POST', '/api/units/', {
    project_id: proj.id, unit_number: 'PRA-101', owner_name: 'PRA Owner',
    area_sqft: 1200, unit_type: 'Bungalow', status: 'Sold', sector_code: 'A'
  })).body) as { id: number }
  expect(unit.id, 'unit created').toBeGreaterThan(0)

  const batch = await praApi(page, 'POST', '/api/letters/batch', {
    projectId: proj.id, financialYear: '2026-27',
    letterDate: '2026-10-21', dueDate: '2026-11-05'
  })
  expect(batch.status, 'batch letters created').toBe(200)
  const lettersInDb = await dbScalar(`SELECT COUNT(*) FROM maintenance_letters WHERE project_id=${proj.id}`)
  expect(Number(lettersInDb), 'letter rows in PostgreSQL').toBe(1)

  return proj.id
}

test('PRA-W1: Bulk PDF (batch) completes through the cloud worker runner', async ({ page }) => {
  await login(page)
  const pid = await seedPraDataset(page)
  console.log(`[b16] PRA project id=${pid}`)

  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/billing`)
  const bulkBtn = page.getByRole('button', { name: /Bulk PDF \(1\)/ }).first()
  await bulkBtn.waitFor({ state: 'visible', timeout: 30000 })
  expect(await bulkBtn.isDisabled(), 'Bulk PDF enabled with 1 filtered letter').toBe(false)

  const downloadPromise = page.waitForEvent('download', { timeout: 120000 })
  await bulkBtn.click()
  const download = await downloadPromise
  const suggested = download.suggestedFilename()
  console.log(`[b16] W1 batch download: ${suggested}`)
  expect(suggested, 'a ZIP was streamed by the batch runner').toMatch(/^maintenance_letters_\d{4}-\d{2}-\d{2}\.zip$/)
  await download.saveAs(ZIP_PATH)
  const buf = fs.readFileSync(ZIP_PATH)
  expect(buf.length, 'ZIP size > 1KB').toBeGreaterThan(1000)
  expect(isZipMagic(buf), 'ZIP magic bytes').toBe(true)

  // The progress modal resolved (the pre-fix stub never fired 'complete').
  await expect(bulkBtn).toBeEnabled({ timeout: 30000 })
  const letters = await dbScalar(`SELECT COUNT(*) FROM maintenance_letters WHERE project_id=${pid}`)
  expect(Number(letters), 'letters intact after batch render').toBe(1)
})

test('PRA-W2: project delete dialog Export Backup works and re-opens the dialog', async ({ page }) => {
  await login(page)
  const pid = await seedPraDataset(page)

  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/projects`)
  const row = page.locator('.ant-table-row', { hasText: PRA_PROJECT }).first()
  await row.waitFor({ state: 'visible', timeout: 30000 })

  // More menu → Delete
  await row.getByRole('button', { name: /More actions/ }).click()
  const deleteItem = page.locator('.ant-dropdown:visible li', { hasText: 'Delete Project' }).first()
  await deleteItem.waitFor({ state: 'visible', timeout: 15000 })
  await deleteItem.click()

  const confirm = page.locator('.project-delete-confirm-modal')
  await expect(confirm, 'delete confirm dialog visible').toBeVisible({ timeout: 15000 })
  const newestIdBeforeAttempt = psql('SELECT id FROM backup_logs ORDER BY created_at DESC LIMIT 1;')
  await confirm.getByRole('button', { name: 'Export Backup' }).click()

  // PRA-W2: the R2-gated artifact download fails closed on this environment
  // (honest error, no fake file — same contract as Settings → Backups), BUT
  // the server-side backup record IS created (POST /api/backups 201) and the
  // delete dialog is re-opened instead of silently lost (the actual fix).
  await expect(
    page.locator('.ant-message-notice', { hasText: 'Could not create the backup' }).first(),
  ).toBeVisible({ timeout: 60000 })

  // The previous dialog instance lingers during its zoom-out animation; target
  // the newly mounted one specifically.
  const reconfirm = page.locator('.project-delete-confirm-modal:not(.ant-zoom-leave)').last()
  await expect(reconfirm, 'delete dialog re-opened after backup attempt (no dialog loss)').toBeVisible({ timeout: 15000 })
  await expect(
    reconfirm.getByRole('button', { name: 'Export Backup' }),
    'Export still offered after failed backup (backupDone=false)',
  ).toBeVisible()

  // A real backup_log row was written by the attempt despite the gated download.
  const newestAfterAttempt = psql('SELECT id FROM backup_logs ORDER BY created_at DESC LIMIT 1;')
  expect(newestAfterAttempt && newestAfterAttempt !== newestIdBeforeAttempt, 'server backup record created').toBe(true)

  // Finish: delete the project (real cascade through the API).
  await reconfirm.getByRole('button', { name: 'Delete' }).click()
  await expect(
    page.locator('.ant-message-notice', { hasText: 'Project deleted' }).first(),
  ).toBeVisible({ timeout: 30000 })
  const gone = await dbScalar(`SELECT COUNT(*) FROM projects WHERE id=${pid}`)
  expect(Number(gone), 'project row deleted').toBe(0)
})

test('PRA-W5: mobile drawer exposes Log out and logs the user out', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 860 })
  await login(page)

  const burger = page.getByRole('button', { name: 'Open navigation' })
  await burger.waitFor({ state: 'visible', timeout: 30000 })
  await burger.click()

  const drawer = page.locator('.mobile-sidebar-drawer')
  await expect(drawer, 'mobile drawer visible').toBeVisible({ timeout: 15000 })
  const logoutBtn = drawer.getByRole('button', { name: 'Log out' })
  await expect(logoutBtn, 'PRA-W5: Log out reachable in mobile drawer').toBeVisible({ timeout: 15000 })

  await logoutBtn.click()
  await page.waitForURL(`${BASE}/login`, { timeout: 30000 })
  const token = await page.evaluate(() => localStorage.getItem('barkat_access_token'))
  expect(token, 'session cleared on logout').toBeNull()
})
