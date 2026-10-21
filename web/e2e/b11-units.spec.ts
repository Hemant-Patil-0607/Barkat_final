/**
 * RT batch 11 — Units: create / edit / search-filter / delete.
 * Working project = Runtime Acceptance Project (created by b10).
 */
import { expect, login, psql, dbScalar, RT_PROJECT, BASE, setWorkingProject } from './_rt'
import { test } from '@playwright/test'

test.describe.configure({ timeout: 90000 })

const U1 = 'RT-101'
const U2 = 'RT-102'

test('b11: Unit CRUD (create→view→edit→search→delete)', async ({ page }) => {
  const pid = Number(dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`))
  expect(pid, 'b10 project must exist').toBeGreaterThan(0)

  await login(page)
  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/units`)
  await page.waitForSelector('button:has-text("Add Unit")', { timeout: 20000 })
  await page.waitForTimeout(1500)

  // ---- CREATE ------------------------------------------------------------
  const addBtn = page.getByRole('button', { name: /Add Unit/ }).first()
  await addBtn.click()
  const modal = page.getByRole('dialog').last()
  await modal.waitFor({ state: 'visible' })
  await modal.getByLabel('Unit Number').fill(U1)
  await modal.getByLabel('Sector / Block Code').fill('A')
  await modal.getByRole('combobox', { name: 'Unit Type' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Bungalow"]').first().click({ force: true })
  await modal.locator('input.ant-input-number-input').first().fill('1200')
  await modal.getByRole('combobox', { name: /Status/ }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Sold"]').first().click({ force: true })
  await modal.getByLabel('Owner Name').fill('RT Test Owner A')
  await modal.getByLabel('Contact Number').fill('9876543210')
  await modal.getByLabel('Email Address').fill('rt101@runtime.test')
  await modal.locator('.ant-modal-footer button.ant-btn-primary').click()

  await page.locator(`tr:has-text("${U1}")`).waitFor({ state: 'visible', timeout: 20000 })
  const db1 = psql(`SELECT unit_number, owner_name, area_sqft, unit_type, status, sector_code, project_id FROM units WHERE project_id=${pid} AND unit_number='${U1}'`)
  console.log(`[EVIDENCE] b11 created unit: DB => ${db1}`)
  expect(db1).toContain('RT Test Owner A')
  expect(db1).toContain('Bungalow')
  expect(db1).toContain(`|${pid}`)
  let unitsCount = dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)
  expect(unitsCount).toBe('1')

  // ---- CREATE 2nd unit (for delete flow) ----------------------------------
  await page.getByRole('button', { name: /Add Unit/ }).first().click()
  const modal2 = page.getByRole('dialog').last()
  await modal2.waitFor({ state: 'visible' })
  await modal2.getByLabel('Unit Number').fill(U2)
  await modal2.getByLabel('Sector / Block Code').fill('A')
  await modal2.getByRole('combobox', { name: 'Unit Type' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Bungalow"]').first().click({ force: true })
  await modal2.locator('input.ant-input-number-input').first().fill('1500')
  await modal2.getByRole('combobox', { name: /Status/ }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="Sold"]').first().click({ force: true })
  await modal2.getByLabel('Owner Name').fill('RT Test Owner B')
  await modal2.locator('.ant-modal-footer button.ant-btn-primary').click()
  await page.locator(`tr:has-text("${U2}")`).waitFor({ state: 'visible', timeout: 20000 })
  unitsCount = dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid}`)
  expect(unitsCount).toBe('2')
  console.log(`[EVIDENCE] b11 units after two creates: DB count = ${unitsCount}`)

  // ---- EDIT ---------------------------------------------------------------
  const row1 = page.locator(`tr:has-text("${U1}")`).first()
  await row1.locator('button:has-text("More")').first().click()
  await page.locator('.ant-dropdown .ant-dropdown-menu-item:has-text("Edit Unit")').first().click()
  const editModal = page.getByRole('dialog').last()
  await editModal.waitFor({ state: 'visible' })
  const editTitle = (await editModal.locator('.ant-modal-title').textContent())?.trim()
  console.log(`[EVIDENCE] b11 edit modal title: "${editTitle}"`)
  await editModal.getByLabel('Owner Name').fill('RT Owner Updated A')
  await editModal.locator('.ant-modal-footer button.ant-btn-primary').click()
  await page.waitForTimeout(1000)
  const owner = dbScalar(`SELECT owner_name FROM units WHERE project_id=${pid} AND unit_number='${U1}'`)
  console.log(`[EVIDENCE] b11 after edit: owner_name in DB => ${owner}`)
  expect(owner).toBe('RT Owner Updated A')

  // ---- SEARCH / FILTER -----------------------------------------------------
  const searchBox = page.getByPlaceholder('Search unit number or owner...')
  await searchBox.fill(U2)
  await page.waitForTimeout(800)
  const visibleRows = await page.locator('.ant-table-row').count()
  console.log(`[EVIDENCE] b11 search "${U2}" => visible rows = ${visibleRows}`)
  expect(visibleRows).toBe(1)
  await searchBox.fill('RT Owner')
  await page.waitForTimeout(800)
  const rowsOwnerSearch = await page.locator('.ant-table-row').count()
  console.log(`[EVIDENCE] b11 search "RT Owner" => visible rows = ${rowsOwnerSearch}`)
  await searchBox.fill('')
  await page.waitForTimeout(800)

  // unit-type filter (Project filter excluded here — that's b10 isolation)
  // Ensure only the working project's units are listed even after search reset
  const allRows = await page.locator('.ant-table-row').count()
  expect(allRows).toBe(2)
  const projectedIds = psql(`SELECT DISTINCT project_id FROM units WHERE unit_number IN ('${U1}','${U2}')`)
  expect(projectedIds).toBe(String(pid))

  // ---- DELETE --------------------------------------------------------------
  const row2 = page.locator(`tr:has-text("${U2}")`).first()
  await row2.locator('button:has-text("More")').first().click()
  await page.locator('.ant-dropdown .ant-dropdown-menu-item:has-text("Delete Unit")').first().click()
  const confirm = page.getByRole('dialog').last()
  await confirm.waitFor({ state: 'visible' })
  await confirm.locator('button.ant-btn-dangerous').click()
  await page.waitForTimeout(1200)
  const rowsAfter = await page.locator('.ant-table-row').count()
  console.log(`[EVIDENCE] b11 after delete: visible rows = ${rowsAfter}`)
  expect(rowsAfter).toBe(1)
  const gone = dbScalar(`SELECT count(*) FROM units WHERE project_id=${pid} AND unit_number='${U2}'`)
  expect(gone).toBe('0')
  console.log(`[EVIDENCE] b11 DB after delete: count for '${U2}' = ${gone}`)
})
