/**
 * RT batch 12 — Units Import + Ledger Import (real XLSX upload via browser).
 * Verifies: preview performs zero writes, error rows block commit, commit writes
 * PostgreSQL records, UI refreshes, resulting ledger/letter data + isolation.
 */
import { expect, login, psql, dbScalar, RT_PROJECT, BASE, setWorkingProject, ART_DIR } from './_rt'
import { test } from '@playwright/test'
import path from 'path'

test.describe.configure({ timeout: 120000 })

const UNITS_FILE = path.join(ART_DIR, 'rt-units.xlsx')
const BAD_FILE = path.join(ART_DIR, 'rt-units-bad.xlsx')
const LEDGER_FILE = path.join(ART_DIR, 'rt-ledger.xlsx')

async function runImport(page: import('@playwright/test').Page, mode: 'units' | 'ledger', file: string, expectErrorRows: boolean): Promise<{ before: string; afterPreview: string | null; afterCommit: string | null; commitStatus: number | 'BLOCKED_AS_EXPECTED' }> {
  const label = mode === 'ledger' ? 'Import Ledger' : 'Import Units'
  await page.getByRole('button', { name: label }).first().click()
  const modal = page.getByRole('dialog').last()
  await modal.waitFor({ state: 'visible' })
  // modal must be targeting the working project (Runtime Acceptance Project)
  await expect(modal.getByText(/Runtime Acceptance Project/).first()).toBeVisible()
  await modal.locator('input[type="file"]').setInputFiles(file)
  // Attach the response listener BEFORE clicking to avoid missing a fast response
  const previewRespPromise = page.waitForResponse((r) => r.url().includes('dryRun=true'))
  await modal.getByRole('button', { name: 'Preview Import' }).click()
  const previewResp = await previewRespPromise.catch(() => null)
  const previewBody = previewResp ? (await previewResp.text()).slice(0, 300) : '(none)'
  console.log(`[EVIDENCE] b12 ${mode} preview HTTP=${previewResp ? previewResp.status() : 'NO RESPONSE'} body=${previewBody}`)
  await modal.getByText(new RegExp(`${expectErrorRows ? '1' : '3'} valid`)).waitFor({ state: 'visible', timeout: 20000 })
  const afterPreview = dbScalar(`SELECT count(*) FROM units WHERE project_id IN (SELECT id FROM projects WHERE name='${RT_PROJECT}')`)
  if (expectErrorRows) {
    // error rows present: confirmation must never be reachable
    await expect(modal.getByRole('button', { name: 'Continue to Confirmation' })).toBeDisabled()
    await expect(modal.locator('.ant-alert-error')).toBeVisible()
    await modal.getByRole('button', { name: 'Cancel' }).click()
    return { before: String(previewResp?.status() ?? 'NONE'), afterPreview, afterCommit: null, commitStatus: 'BLOCKED_AS_EXPECTED' }
  }
  await modal.getByRole('button', { name: 'Continue to Confirmation' }).click()
  await page.waitForTimeout(700)
  const checkbox = modal.locator('.ant-checkbox-input').first()
  await checkbox.dispatchEvent('click')
  try {
    await expect(checkbox).toBeChecked({ timeout: 5000 })
  } catch {
    // fallback: click the visible checkbox box
    await modal.locator('.ant-checkbox').first().click({ force: true })
  }
  await expect(checkbox).toBeChecked({ timeout: 10000 })
  await modal.getByRole('button', { name: 'Import Now' }).click()
  const resp = await page.waitForResponse((r) => {
    const url = r.url()
    return url.includes(mode === 'ledger' ? '/import-ledger' : '/import') && !url.includes('dryRun')
  })
  const commitStatus = resp.status()
  await modal.getByText(/successfully|imported/i).first().waitFor({ state: 'visible', timeout: 20000 })
  const afterCommit = dbScalar(`SELECT count(*) FROM units WHERE project_id IN (SELECT id FROM projects WHERE name='${RT_PROJECT}')`)
  await modal.getByRole('button', { name: 'Close', exact: true }).click()
  return { before: String(previewResp?.status() ?? 'NONE'), afterPreview, afterCommit, commitStatus }
}

test('b12: Units import — preview (zero writes) → commit → DB + UI refresh', async ({ page }) => {
  const pid = Number(dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`))
  // Re-run hygiene: the unit importer treats an existing unit_number as a skip.
  // Clear previously imported rows (and any letters/add-ons tied to them) so
  // the commit always writes exactly the workbook's 3 units.
  psql(`
    DELETE FROM add_ons WHERE letter_id IN (
      SELECT id FROM maintenance_letters WHERE project_id=${pid} AND unit_id IN (
        SELECT id FROM units WHERE project_id=${pid} AND unit_number IN ('RT-103','RT-104','RT-105')));
    DELETE FROM maintenance_letters WHERE project_id=${pid} AND unit_id IN (
      SELECT id FROM units WHERE project_id=${pid} AND unit_number IN ('RT-103','RT-104','RT-105'));
    DELETE FROM units WHERE project_id=${pid} AND unit_number IN ('RT-103','RT-104','RT-105');
  `)
  await login(page)
  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/units`)
  await page.waitForSelector('button:has-text("Add Unit")', { timeout: 20000 })
  await page.waitForTimeout(1200)

  // First prove the INVALID workbook is blocked at commit (no writes)
  const badBefore = dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)
  const bad = await runImport(page, 'units', BAD_FILE, true)
  const badAfter = dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)
  console.log(`[EVIDENCE] b12 bad-file: dryRun=${bad.before} units before=${badBefore} afterPreview=${bad.afterPreview} afterClose=${badAfter}`)
  expect(badBefore).toBe(badAfter)
  expect(bad.commitStatus).toBe('BLOCKED_AS_EXPECTED')

  // VALID workbook: preview must not write, commit must write 3 new units
  const before = dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)
  const res = await runImport(page, 'units', UNITS_FILE, false)
  console.log(`[EVIDENCE] b12 units import: before=${before} afterPreview=${res.afterPreview} afterCommit=${res.afterCommit} commitHTTP=${res.commitStatus}`)
  expect(res.afterPreview).toBe(before)
  expect(Number(res.afterCommit)).toBe(Number(before) + 3)
  expect(res.commitStatus).toBe(200)

  // UI refreshed: RT-103 row visible
  await page.locator('tr:has-text("RT-103")').waitFor({ state: 'visible', timeout: 15000 })
  const db = psql(`SELECT u.unit_number, u.owner_name, u.area_sqft, u.unit_type FROM units u WHERE u.project_id=${pid} AND u.unit_number IN ('RT-103','RT-104','RT-105') ORDER BY u.unit_number`)
  console.log(`[EVIDENCE] b12 imported units in DB => ${db.replace(/\n/g, ' ; ')}`)
  for (const n of ['RT-103', 'RT-104', 'RT-105']) {
    expect(db).toContain(n)
  }
})

test('b12: Ledger import — preview → commit → letters in PostgreSQL + isolation', async ({ page }) => {
  const pid = Number(dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`))
  // Re-run hygiene: clear ledger-import letters (RT-103/104/105) left by a
  // previous run so the commit always creates exactly the workbook's 3 letters.
  psql(`
    DELETE FROM add_ons WHERE letter_id IN (
      SELECT id FROM maintenance_letters WHERE project_id=${pid} AND unit_id IN (
        SELECT id FROM units WHERE project_id=${pid} AND unit_number IN ('RT-103','RT-104','RT-105')));
    DELETE FROM maintenance_letters WHERE project_id=${pid} AND unit_id IN (
      SELECT id FROM units WHERE project_id=${pid} AND unit_number IN ('RT-103','RT-104','RT-105'));
  `)
  await login(page)
  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/units`)
  await page.waitForSelector('button:has-text("Add Unit")', { timeout: 20000 })
  await page.waitForTimeout(1200)

  const lettersBefore = dbScalar(`SELECT count(*) FROM maintenance_letters WHERE project_id=${pid}`)
  const res = await runImport(page, 'ledger', LEDGER_FILE, false)
  const lettersAfter = dbScalar(`SELECT count(*) FROM maintenance_letters WHERE project_id=${pid}`)
  console.log(`[EVIDENCE] b12 ledger import: letters before=${lettersBefore} after=${lettersAfter} commitHTTP=${res.commitStatus}`)
  expect(Number(lettersAfter)).toBe(Number(lettersBefore) + 3)
  expect(res.commitStatus).toBe(200)

  // Letter values for RT-104 (base 3250, discount 100, final 3150)
  const l104 = dbScalar(`SELECT ml.base_amount || '/' || ml.arrears || '/' || ml.discount_amount || '/' || ml.final_amount || '/' || COALESCE(CAST(ml.due_date AS TEXT),'') FROM maintenance_letters ml JOIN units u ON u.id = ml.unit_id WHERE ml.project_id=${pid} AND u.unit_number='RT-104'`)
  console.log(`[EVIDENCE] b12 letter RT-104 base/arrears/discount/final/due => ${l104}`)
  expect(l104).toBe('3250.00/0.00/100.00/3150.00/2026-04-30')

  const l105 = dbScalar(`SELECT ml.base_amount || '/' || ml.arrears || '/' || ml.final_amount FROM maintenance_letters ml JOIN units u ON u.id = ml.unit_id WHERE ml.project_id=${pid} AND u.unit_number='RT-105'`)
  console.log(`[EVIDENCE] b12 letter RT-105 base/arrears/final => ${l105}`)
  expect(l105).toBe('3500.00/250.00/3750.00')

  // isolation: every imported letter belongs to the RT project only
  const foreignLetters = dbScalar(`SELECT count(*) FROM maintenance_letters WHERE unit_id IN (SELECT id FROM units WHERE unit_number LIKE 'RT-%') AND project_id != ${pid}`)
  expect(foreignLetters).toBe('0')
  console.log(`[EVIDENCE] b12 isolation: letters referencing RT units but other projects = ${foreignLetters}`)
})
