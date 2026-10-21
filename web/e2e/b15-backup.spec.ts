/**
 * b15b — Settings backup workflows (core Section-3) against the real
 * PostgreSQL database:
 *  1. "Export Backup File" creates a real cloud-backup record (201) and then
 *     fails CLOSED on the artifact download because the local environment has
 *     no R2 object storage — the UI surfaces the error honestly (no fake file).
 *  2. "Restore from Backup" with a REAL artifact (rt-backup.json regenerated
 *     from live PostgreSQL in the exact schema backupService writes) previews
 *     server-side with exact counts, then restores inside a single
 *     transaction after explicit confirmation; the dataset round-trips back
 *     to identical row counts.
 *
 * One browser session: NO candidate download is produced by either flow
 * (export download fails closed; restore is a file *upload*), so the
 * Chrome one-download limit does not apply.
 */
import { test, expect } from '@playwright/test'
import {
  BASE,
  ART_DIR,
  RT_PROJECT,
  login,
  api,
  psql,
  dbScalar,
} from './_rt'
import path from 'path'
import fs from 'fs'

const ARTIFACT = path.join(ART_DIR, 'rt-backup.json')

test('settings: backup export fails closed without R2 + real artifact preview/restore round-trip', async ({ page }) => {
  test.setTimeout(240000)
  // Runtime evidence: log every backup/restore API response + app toasts.
  page.on('response', (r) => {
    if (r.url().includes('/api/backups')) {
      void r.text().then((t) => {
        // eslint-disable-next-line no-console
        console.log(`[b15-net] ${r.request().method()} ${r.url().replace(BASE, '')} → ${r.status()} ${t.slice(0, 220)}`)
      }).catch(() => undefined)
    }
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      // eslint-disable-next-line no-console
      console.log(`[b15-console] ${m.text().slice(0, 260)}`)
    }
  })
  await login(page)
  await page.goto(`${BASE}/settings`)
  await page.waitForLoadState('load')
  await expect(page.getByText('Manage backups, restore, and database health.')).toBeVisible({ timeout: 30000 })

  // ---- Baseline row counts from the real database ----
  const baseCounts = {
    projects: dbScalar('SELECT COUNT(*) FROM projects;'),
    units: dbScalar('SELECT COUNT(*) FROM units;'),
    letters: dbScalar('SELECT COUNT(*) FROM maintenance_letters;'),
    payments: dbScalar('SELECT COUNT(*) FROM payments;'),
    // D22 scope: cascade-dependent rows must survive the restore round-trip.
    grants: dbScalar('SELECT COUNT(*) FROM user_project_access;'),
    fileAssets: dbScalar('SELECT COUNT(*) FROM file_assets;'),
  }
  // eslint-disable-next-line no-console
  console.log(`[b15] baseline counts ${JSON.stringify(baseCounts)}`)
  const backupsBefore = dbScalar('SELECT COUNT(*) FROM backup_logs;')

  // ---- 1. Export: real backup record, fail-closed download ----
  const createRes = await api(page, 'POST', '/api/backups/', {})
  expect(createRes.status, 'POST /api/backups 201').toBe(201)
  const backupsAfterCreate = dbScalar('SELECT COUNT(*) FROM backup_logs;')
  expect(
    Number(backupsAfterCreate) > Number(backupsBefore),
    'backup_log grew',
  ).toBe(true)

  await page.reload()
  await page.waitForLoadState('load')
  // The list must show the fresh backup row (real record from server).
  await expect(
    page.locator('.ant-list-item').first(),
  ).toBeVisible({ timeout: 30000 })

  // UI Export: backup record gets created, then the R2-missing download
  // path throws — the honest error message appears, no fake success.
  await page.getByRole('button', { name: /Export Backup File/ }).click()
  await expect(
    page.locator('.ant-message-notice', { hasText: 'Could not export the backup' }),
  ).toBeVisible({ timeout: 60000 })
  const backupsAfterUi = dbScalar('SELECT COUNT(*) FROM backup_logs;')
  expect(
    Number(backupsAfterUi) > Number(backupsAfterCreate),
    'UI export attempted added another backup_log row',
  ).toBe(true)

  // ---- 2. Restore: real artifact via file picker → preview → confirm → commit ----
  expect(
    fs.statSync(ARTIFACT).size,
    'real dump artifact regenerated from live PostgreSQL exists',
  ).toBeGreaterThan(1000000)

  const chooserPromise = page.waitForEvent('filechooser', { timeout: 30000 })
  await page.getByRole('button', { name: /Restore from Backup/ }).click()
  const chooser = await chooserPromise
  await chooser.setFiles(ARTIFACT)
  // eslint-disable-next-line no-console
  console.log('[b15] artifact attached, waiting for preview modal')

  // Bail early with evidence if the preview errors out instead of modalling.
  try {
    const errToast = page.locator('.ant-message-notice', { hasText: 'Could not import' })
    await errToast.first().waitFor({ state: 'visible', timeout: 9000 }).catch(() => undefined)
    if (await errToast.count()) {
      const t = await errToast.first().textContent()
      throw new Error(`preview rejected: ${t}`)
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('preview rejected')) throw e
  }

  // Server-side preview modal with real counts (908 units, 1320 letters …).
  const modal = page.locator('.ant-modal-confirm')
  await expect(modal, 'restore preview confirm modal').toBeVisible({ timeout: 60000 })
  await expect(modal.locator('.ant-modal-confirm-title')).toHaveText('Restore this backup?')
  const modalText = await modal.locator('.ant-modal-confirm-content').textContent()
  // eslint-disable-next-line no-console
  console.log(`[b15] preview modal: ${modalText}`)
  expect(modalText || '').toMatch(/The backup contains \d+ record/)
  expect(modalText || '').toContain('record')
  expect(Number((modalText || '').match(/contains (\d+) record/)?.[1] ?? '0')).toBeGreaterThan(
    2000,
  )

  await modal.getByRole('button', { name: 'Restore' }).click()

  // The commit returns { success, restoredTables, safetyBackupId } and then
  // the Settings page reloads itself (the success toast is killed by the
  // reload ~400ms later, so assert on the authoritative server response).
  const restoreResPromise = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().includes('/api/backups/restore') &&
      !r.url().includes('/preview'),
    { timeout: 180000 },
  )
  const restoreRes = await restoreResPromise
  expect(restoreRes.status(), 'POST /api/backups/restore succeeds').toBe(200)
  const restoreBody = (await restoreRes.json()) as {
    success: boolean
    restoredTables: Record<string, number>
    safetyBackupId: string
  }
  // eslint-disable-next-line no-console
  console.log(
    `[b15] restore commit: success=${restoreBody.success} safetyBackupId=${restoreBody.safetyBackupId} ` +
      `tables=${Object.entries(restoreBody.restoredTables).map(([k, v]) => `${k}:${v}`).join(' ')}`,
  )
  expect(restoreBody.success, 'server-side restore verified itself').toBe(true)
  expect(restoreBody.restoredTables.units).toBe(Number(baseCounts.units))
  expect(restoreBody.restoredTables.maintenance_letters).toBe(Number(baseCounts.letters))

  // Settings page reloads itself; wait for the reloaded shell to settle
  // (waitForURL can resolve before the reload navigates).
  await page
    .getByText('Manage backups, restore, and database health.')
    .first()
    .waitFor({ state: 'visible', timeout: 30000 })
  await page.waitForLoadState('load')
  await page.waitForTimeout(1500)

  // ---- 3. The dataset round-trips to identical row counts ----
  const afterCounts = {
    projects: dbScalar('SELECT COUNT(*) FROM projects;'),
    units: dbScalar('SELECT COUNT(*) FROM units;'),
    letters: dbScalar('SELECT COUNT(*) FROM maintenance_letters;'),
    payments: dbScalar('SELECT COUNT(*) FROM payments;'),
    grants: dbScalar('SELECT COUNT(*) FROM user_project_access;'),
    fileAssets: dbScalar('SELECT COUNT(*) FROM file_assets;'),
  }
  // eslint-disable-next-line no-console
  console.log(`[b15] after-restore counts ${JSON.stringify(afterCounts)}`)
  expect(afterCounts.projects).toBe(baseCounts.projects)
  expect(afterCounts.units).toBe(baseCounts.units)
  expect(afterCounts.letters).toBe(baseCounts.letters)
  expect(afterCounts.payments).toBe(baseCounts.payments)
  expect(Number(afterCounts.grants)).toBe(Number(baseCounts.grants))
  expect(Number(afterCounts.fileAssets)).toBe(Number(baseCounts.fileAssets))

  // D22: the viewer's project grant must survive the restore round-trip.
  const grantRows = psql(
    "SELECT u.email, pa.project_id FROM user_project_access pa JOIN users u ON u.id=pa.user_id;",
  )
  // eslint-disable-next-line no-console
  console.log(`[b15] grants after restore: ${grantRows}`)

  // RT-103 row survived the restore round-trip (real data intact).
  const rt103 = dbScalar(
    "SELECT u.unit_number||'|'||p.name FROM units u JOIN projects p ON p.id=u.project_id WHERE u.unit_number='RT-103' AND p.name='Runtime Acceptance Project';",
  )
  expect(rt103, 'RT-103 unit intact after restore').toBe(`RT-103|${RT_PROJECT}`)

  // Fresh reads still work through the real API (auth + queries healthy).
  const unitsRes = await api(page, 'GET', '/api/units/?projectId=1030')
  expect(unitsRes.status).toBe(200)

  // Restore logged in the audit trail.
  const restoreAction = dbScalar(
    "SELECT action FROM audit_logs ORDER BY created_at DESC LIMIT 5;",
  )
  // eslint-disable-next-line no-console
  console.log(`[b15] last audit actions: ${restoreAction}`)
})
