/**
 * RT batch 10 — Projects: create / view / edit / switch working project / isolation.
 * Browser-driven against real PostgreSQL (barkat-pg). DB state checked via psql.
 */
import { expect, API, ART_DIR } from './_rt'
import { RT_PROJECT } from './_rt'
import { login, psql, dbScalar } from './_rt'
import { BASE } from './_rt'
import { test } from '@playwright/test'

test.describe.configure({ timeout: 90000 })

const CITY_BEFORE = 'Runtime City'
const CITY_AFTER = 'Runtime City Phase 2'

test('b10: Project CRUD (create→view→edit→switch→isolation)', async ({ page }) => {
  // Pre-clean any previous run (cascade-safe: fresh project has no children)
  psql(`DELETE FROM projects WHERE name = '${RT_PROJECT}'`)

  await login(page)
  await page.goto(`${BASE}/projects`)
  await page.waitForSelector('button:has-text("Add Project")')

  // ---- CREATE ---------------------------------------------------------------
  await page.click('button:has-text("Add Project")')
  const modal = page.getByRole('dialog').last()
  await modal.waitFor({ state: 'visible' })
  await modal.getByLabel(/Project Name/).fill(RT_PROJECT)
  await modal.getByLabel(/Address/).fill('Plot 12, Runtime Sector A')
  await modal.getByLabel('City', { exact: true }).fill(CITY_BEFORE)
  await modal.getByLabel('State', { exact: true }).fill('Telangana')
  await modal.getByLabel('Pincode', { exact: true }).fill('500081')

  // Sector bank config (Bank Details tab)
  await modal.locator('.ant-tabs-tab:has-text("Bank Details")').click()
  await page.getByRole('button', { name: 'Add Sector Bank Config' }).click()
  await modal.locator('input[placeholder="A / B / C"]').first().fill('A')
  await modal.locator('input[placeholder="Account Name"]').first().fill('Runtime Welfare Fund A')
  await modal.locator('input[placeholder="Bank Name"]').first().fill('RT Bank')
  await modal.locator('input[placeholder="Account Number"]').first().fill('501002223334')
  await modal.locator('input[placeholder="IFSC Code"]').first().fill('RTBK0005010')
  await modal.locator('input[placeholder="Branch"]').first().fill('Runtime City Main')

  await modal.locator('.ant-modal-footer button.ant-btn-primary').click()
  // success message or row visible
  const row = page.locator(`tr:has-text("${RT_PROJECT}")`).first()
  await row.waitFor({ state: 'visible', timeout: 20000 })

  const pidStr = dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`)
  expect(pidStr, 'project row must exist in PostgreSQL').toBeTruthy()
  const pid = Number(pidStr)
  console.log(`[EVIDENCE] b10 create project: id=${pidStr}, DB row => ${psql(`SELECT project_code,name,city,state,pincode,status FROM projects WHERE id=${pid}`)}`)
  const sectorCount = dbScalar(`SELECT count(*) FROM project_sector_payment_configs spc WHERE spc.project_id=${pid} AND spc.sector_code='A'`)
  expect(sectorCount, 'sector payment config row must exist').toBe('1')
  console.log(`[EVIDENCE] b10 sector config row => ${psql(`SELECT sector_code, account_name, bank_name, account_no, ifsc_code FROM project_sector_payment_configs WHERE project_id=${pid}`)}`)

  // ---- EDIT -----------------------------------------------------------------
  await row.locator('button:has-text("More")').click()
  await page.locator('.ant-dropdown .ant-dropdown-menu-item:has-text("Edit Project")').first().click()
  const editModal = page.getByRole('dialog').last()
  await editModal.waitFor({ state: 'visible' })
  // Uncontrolled Tabs keep the last-selected tab ("Bank Details" from create) active — switch back to Basic
  const basicTab = editModal.locator('.ant-tabs-tab:has-text("Basic Information")')
  if (await basicTab.count()) await basicTab.click()
  const editTitle = await editModal.locator('.ant-modal-title').textContent()
  console.log(`[EVIDENCE] b10 edit modal opened: "${editTitle?.trim()}"`)
  await editModal.getByLabel('City', { exact: true }).fill(CITY_AFTER)
  await editModal.locator('.ant-modal-footer button.ant-btn-primary').click()
  await row.waitFor({ state: 'visible' })
  const city = dbScalar(`SELECT city FROM projects WHERE id=${pid}`)
  expect(city).toBe(CITY_AFTER)
  console.log(`[EVIDENCE] b10 edit project: city now '${city}' in DB`)

  // ---- RATES (prerequisite for letters, exercised via UI) --------------------
  await row.locator('button:has-text("Rates")').click()
  const rateModal = page.getByRole('dialog').last()
  await rateModal.waitFor({ state: 'visible' })
  await rateModal.getByRole('button', { name: 'Add Rate' }).first().click()
  const form = rateModal.locator('.maintenance-rate-editor-card')
  await form.waitFor({ state: 'visible' })
  // Financial year select (prefilled with working FY) — force-open, choose 2026-27
  await form.locator('.ant-select').first().click()
  const fyOption = page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="2026-27"]').first()
  await fyOption.click({ force: true })
  // Unit type select — choose 'All'
  await form.locator('.ant-select').nth(1).click()
  const typeOption = page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="All"]').first()
  await typeOption.click({ force: true })
  // Rate per sqft — antd InputNumber with aria-label
  await form.getByRole('spinbutton', { name: 'Rate per square foot' }).fill('2.50')
  const consoleErrors: string[] = []
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200)) })
  const saveBtn = form.locator('.maintenance-rate-editor-actions button[type=submit]')
  await saveBtn.dispatchEvent('click')
  const ratesResp = await page.waitForResponse((r) => r.url().includes('/api/rates') && r.request().method() === 'POST', { timeout: 15000 }).catch(() => null)
  console.log(`[EVIDENCE] b10 rate POST => ${ratesResp ? `${ratesResp.status()} ${ratesResp.url()}` : 'NO POST OBSERVED'}`)
  if (ratesResp && ratesResp.status() !== 200 && ratesResp.status() !== 201) {
    console.log('[EVIDENCE] b10 rate POST error body: ' + (await ratesResp.text()).slice(0, 300))
  }
  if (!ratesResp) console.log('[EVIDENCE] b10 console errors: ' + JSON.stringify(consoleErrors.slice(0, 5)))
  await page.locator('.ant-message:has-text("Rate added")').waitFor({ state: 'visible', timeout: 15000 }).catch(() => console.log('[EVIDENCE] b10 no Rate-added message (continuing; DB check follows)'))
  const rateRow = psql(`SELECT financial_year, unit_type, rate_per_sqft, billing_frequency FROM maintenance_rates WHERE project_id=${pid} AND financial_year='2026-27'`)
  console.log(`[EVIDENCE] b10 rate row => ${rateRow}`)
  expect(rateRow).toContain('All')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)

  // ---- SWITCH working project + ISOLATION ------------------------------------
  // Navigate to another page first: the AppShell switcher refetches the
  // project list on route change (so the new project appears).
  await page.goto(`${BASE}/units`)
  await page.waitForSelector('.ant-table', { timeout: 20000 })
  // AppShell "Select Society" select (header) — auto-selects the first project if unset
  const societySelect = page.locator('.ant-layout-header .ant-select, header .ant-select').first()
  await expect(societySelect).toBeVisible()
  await societySelect.click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Runtime Acceptance Project"]').first().click({ force: true })
  await page.waitForTimeout(1000)
  const stored = await page.evaluate(() => localStorage.getItem('barkat-working-project'))
  expect(stored).toBe(String(pid))
  console.log(`[EVIDENCE] b10 switch: working project now ${stored}`)

  // Units page must show ZERO units for the new project (isolation)
  await page.goto(`${BASE}/units`)
  await page.waitForSelector('.ant-table', { timeout: 20000 })
  await page.waitForTimeout(3000)
  const rtUnitCount = await page.locator('.ant-table-row').count()
  console.log(`[EVIDENCE] b10 isolation: RT project units table rows = ${rtUnitCount}`)
  expect(rtUnitCount).toBe(0)
  expect(await page.locator('.ant-table-row:has-text("Banjara")').count()).toBe(0)

  // DB truth: new project really has no units, old project has 904
  expect(dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)).toBe('0')
  console.log(`[EVIDENCE] b10 DB: units RT=${dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)}, Banjara=${dbScalar(`SELECT count(*) FROM units WHERE project_id=1011`)}`)

  // Switch back to Banjara Hills — units must reappear (still isolated per project)
  await page.locator('.ant-layout-header .ant-select, header .ant-select').first().click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Banjara Hills"]').first().click({ force: true })
  await page.waitForTimeout(800)
  await page.goto(`${BASE}/units`)
  await page.waitForSelector('.ant-table', { timeout: 20000 })
  await page.waitForTimeout(3000)
  const banjaraRows = await page.locator('.ant-table-row').count()
  console.log(`[EVIDENCE] b10 isolation: Banjara Hills units rows visible = ${banjaraRows}`)
  expect(banjaraRows).toBeGreaterThan(0)

  // Final: switch back to RT project for the follow-on specs (units step ahead)
  await page.locator('.ant-layout-header .ant-select, header .ant-select').first().click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Runtime Acceptance Project"]').first().click({ force: true })
  await page.waitForTimeout(800)
  console.log(`[EVIDENCE] b10 final working project = ${await page.evaluate(() => localStorage.getItem('barkat-working-project'))}`)
})
