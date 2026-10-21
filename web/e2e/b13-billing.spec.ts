/**
 * RT batch 13 — Billing: batch letter generation from rates, detailed breakdown
 * view, per-letter PDF, letters ZIP export, rate edit + recalculate.
 * All actions through the real UI against real PostgreSQL.
 */
import { expect, login, psql, dbScalar, RT_PROJECT, RT_FY, BASE, setWorkingProject, ART_DIR, saveBuf, isPdfMagic, isZipMagic } from './_rt'
import { test } from '@playwright/test'
import fs from 'fs'
import path from 'path'

test.describe.configure({ timeout: 240000 })

test('b13 billing: batch generate → DB → detailed view → PDF → ZIP → rate edit → recalc', async ({ page }) => {
  test.setTimeout(240000)
  const pid = Number(await dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`))
  console.log(`[EVIDENCE] b13 RT project id=${pid}`)
  expect(pid).toBeGreaterThan(0)

  // ---- Housekeeping: remove b12 ledger-imported letters so batch generation
  // from RATES is exercised independently.
  await psql(`DELETE FROM add_ons WHERE letter_id IN (SELECT id FROM maintenance_letters WHERE project_id=${pid})`)
  await psql(`DELETE FROM maintenance_letters WHERE project_id=${pid}`)
  const lettersBefore = await dbScalar(`SELECT COUNT(*) FROM maintenance_letters WHERE project_id=${pid}`)
  console.log(`[EVIDENCE] b13 letters in DB after cleanup=${lettersBefore}`)

  await login(page)
  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/billing`)
  const genBtn = page.getByRole('button', { name: 'Generate Maintenance Letters' }).first()
  await genBtn.waitFor({ state: 'visible', timeout: 30000 })
  console.log('[EVIDENCE] b13 billing page loaded, Generate Maintenance Letters button visible')

  // ---- Batch generate modal: config step
  await genBtn.click()
  const modal = page.getByRole('dialog').last()
  await modal.waitFor({ state: 'visible' })

  // Project select (initially empty)
  await modal.locator('.ant-select').first().click()
  const opt = page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: RT_PROJECT }).first()
  await opt.waitFor({ state: 'visible', timeout: 15000 })
  await opt.click()
  // Financial year prefilled to working FY 2026-27
  await expect(modal.getByText('2026-27 (Working)')).toBeVisible({ timeout: 15000 })
  console.log('[EVIDENCE] b13 batch modal project selected, FY=2026-27 (Working)')

  // Letter/due dates prefilled — log for evidence
  const dates = await modal.locator('.ant-picker input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
  console.log(`[EVIDENCE] b13 letter_date/due_date prefilled=${JSON.stringify(dates)}`)
  expect(dates.length).toBeGreaterThanOrEqual(2)
  expect(dates[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(dates[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/)

  await modal.locator('.ant-modal-footer button', { hasText: 'Next: Select Units' }).click()
  const selectEligible = modal.getByRole('button', { name: /Select Eligible/ })
  await selectEligible.waitFor({ state: 'visible', timeout: 20000 })
  const readyTags = await modal.locator('.billing-unit-status-tag-ready').count()
  console.log(`[EVIDENCE] b13 step2 units ready-to-generate tags=${readyTags} (units in project=${(await dbScalar(`SELECT COUNT(*) FROM units WHERE project_id=${pid}`))})`)
  expect(readyTags).toBe(Number(await dbScalar(`SELECT COUNT(*) FROM units WHERE project_id=${pid}`)))

  // ---- Generate
  const batchRespPromise = page.waitForResponse((r) => r.url().includes('/api/letters/batch') && r.request().method() === 'POST')
  await modal.locator('.ant-modal-footer button', { hasText: 'Generate Maintenance Letters' }).click()
  const batchResp = await batchRespPromise
  const batchBody = (await batchResp.text()).slice(0, 300)
  console.log(`[EVIDENCE] b13 POST /api/letters/batch => ${batchResp.status()} :: ${batchBody}`)
  expect([200, 201]).toContain(batchResp.status())
  expect(batchBody).toMatch(/"created":\d+/)

  // ---- DB truth: base = area × snapshot rate, no add-ons (units/dates all read from DB)
  const rateStart = Number((await dbScalar(`SELECT rate_per_sqft FROM maintenance_rates WHERE project_id=${pid} AND financial_year='${RT_FY}' AND unit_type='All'`)) ?? 0)
  console.log(`[EVIDENCE] b13 rate snapshot for batch=${rateStart}`)
  expect(rateStart).toBeGreaterThan(0)
  const unitRows = psql(`SELECT unit_number||'|'||CAST(area_sqft AS TEXT)||'|'||CAST(area_sqft * ${rateStart} AS TEXT) FROM units WHERE project_id=${pid} ORDER BY unit_number`).split('\n').filter(Boolean)
  console.log(`[EVIDENCE] b13 project units for billing: ${unitRows.join(' ; ')}`)
  const baseByUnit: Record<string, number> = {}
  const areaByUnit: Record<string, number> = {}
  unitRows.forEach((r) => {
    const [n, a, expectedBase] = r.split('|')
    areaByUnit[n] = Number(a)
    baseByUnit[n] = Number(expectedBase)
  })
  const UNITS = unitRows.map((r) => r.split('|')[0])
  const rows = psql(`SELECT u.unit_number||'|'||ml.base_amount||'|'||ml.arrears||'|'||ml.discount_amount||'|'||ml.final_amount||'|'||COALESCE(CAST(ml.due_date AS TEXT),'-')||'|'||ml.financial_year||'|'||ml.snapshot_rate_per_sqft FROM maintenance_letters ml JOIN units u ON u.id = ml.unit_id WHERE ml.project_id=${pid} ORDER BY u.unit_number`).split('\n').filter(Boolean)
  console.log('[EVIDENCE] b13 letters in DB =>')
  rows.forEach((r) => console.log('  ' + r))
  expect(rows).toHaveLength(UNITS.length)
  rows.forEach((row, i) => {
    const [unit, base, arrears, disc, finalAmount, due, fy, snap] = row.split('|')
    expect(unit).toBe(UNITS[i])
    expect(fy).toBe('2026-27')
    expect(Number(arrears)).toBe(0)
    expect(Number(disc)).toBe(0)
    expect(Number(finalAmount)).toBe(Number(base))
    expect(Number(snap)).toBeCloseTo(rateStart, 6)
    // base = area × rate exactly
    expect(Number(base)).toBeCloseTo(areaByUnit[unit] * rateStart, 2)
    void due
  })

  // ---- Letters table lists the generated letters
  // (exclude .billing-unit-row: antd keeps the closed batch-modal unit table mounted)
  const rtRow = page.locator('.ant-table-row').filter({ hasText: 'RT-103' }).and(page.locator(':not(.billing-unit-row)')).first()
  await rtRow.waitFor({ state: 'visible', timeout: 20000 })
  console.log('[EVIDENCE] b13 letters table row RT-103 visible after refresh')

  // ---- Detailed breakdown view (row click)
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/letter-details/') || r.url().includes('letter-details') || r.url().includes('/addons'), { timeout: 20000 }).catch(() => null),
    rtRow.click()
  ])
  const breakdown = page.getByRole('dialog').last()
  await breakdown.waitFor({ state: 'visible', timeout: 20000 })
  const breakdownTitle = await breakdown.locator('.ant-modal-title').textContent()
  console.log(`[EVIDENCE] b13 breakdown modal title=${breakdownTitle}`)
  expect(breakdownTitle).toContain('Letter Breakdown for RT-103')
  const modalText = (await breakdown.textContent()) ?? ''
  console.log(`[EVIDENCE] b13 breakdown modal contains RT-103 & FY: ${modalText.includes('2026-27')} | contains amount 3,000: ${/3,000/.test(modalText)}`)
  expect(modalText).toContain('2026-27')
  expect(modalText).toMatch(new RegExp(baseByUnit['RT-103'].toLocaleString('en-IN').split('.')[0]))
  // close it (footer Close or X)
  const closeB = breakdown.getByRole('button', { name: 'Close', exact: true })
  if (await closeB.count()) await closeB.first().click({ force: true })
  else await breakdown.locator('.ant-modal-close').first().click({ force: true })
  await breakdown.waitFor({ state: 'hidden', timeout: 15000 })

  // ---- Per-letter PDF via UI row button
  const [pdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    rtRow.locator('button:has-text("PDF")').first().click()
  ])
  const pdfPath = saveBuf('rt-letter-RT-103.pdf', await pdfDl.path() ? fs.readFileSync((await pdfDl.path())!) : Buffer.alloc(0))
  const pdfBuf = fs.readFileSync(pdfPath)
  console.log(`[EVIDENCE] b13 letter PDF: name=${pdfDl.suggestedFilename()} bytes=${pdfBuf.length} magicOk=${isPdfMagic(pdfBuf)} saved=${pdfPath}`)
  expect(pdfDl.suggestedFilename()).toMatch(/\.pdf$/i)
  expect(isPdfMagic(pdfBuf)).toBe(true)
  expect(pdfBuf.length).toBeGreaterThan(1500)

  // ---- Letters ZIP via toolbar action menu (filtered set = 3 letters)
  const zipDlPromise = page.waitForEvent('download', { timeout: 90000 })
  await page.getByRole('button', { name: 'Letters Folder' }).first().click()
  const zipItem = page.locator('.ant-dropdown-menu-item:has-text("Download Letters ZIP")').first()
  await zipItem.waitFor({ state: 'visible', timeout: 10000 })
  await zipItem.dispatchEvent('click')
  const zipDl = await zipDlPromise
  const zipPath = path.join(ART_DIR, 'rt-letters-batch.zip')
  await zipDl.saveAs(zipPath)
  const zipBuf = fs.readFileSync(zipPath)
  console.log(`[EVIDENCE] b13 letters ZIP: name=${zipDl.suggestedFilename()} bytes=${zipBuf.length} magicOk=${isZipMagic(zipBuf)} saved=${zipPath}`)
  expect(zipDl.suggestedFilename()).toMatch(/\.zip$/i)
  expect(isZipMagic(zipBuf)).toBe(true)
  expect(zipBuf.length).toBeGreaterThan(4000)

  // ---- Rate edit 2.50 → 3.00 via Projects page Rates modal (UI flow)
  await page.goto(`${BASE}/projects`)
  const projRow = page.locator('.ant-table-row', { hasText: RT_PROJECT }).first()
  await projRow.waitFor({ state: 'visible', timeout: 30000 })
  await projRow.locator('button:has-text("Rates")').first().click()
  const rateModal = page.getByRole('dialog').last()
  await rateModal.waitFor({ state: 'visible' })
  // (row identified by FY + unit type; rate value varies as the test evolves it)
  const rateRowEl = rateModal.locator('.ant-table-row').filter({ hasText: '2026-27' }).filter({ hasText: 'All' }).first()
  await rateRowEl.waitFor({ state: 'visible', timeout: 15000 })
  await rateRowEl.getByRole('button', { name: /Edit/ }).first().click()
  // Edit the rate inside the editor card (b10-established UI contract)
  const rateForm = rateModal.locator('.maintenance-rate-editor-card')
  await rateForm.waitFor({ state: 'visible', timeout: 15000 })
  // FY select (may render empty after Edit) — force-open, pick 2026-27
  await rateForm.locator('.ant-select').first().click()
  const fyOption = page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="2026-27"]').first()
  await fyOption.click({ force: true })
  // unit type select — pick 'All' (2nd select in the card)
  await rateForm.locator('.ant-select').nth(1).click({ force: true })
  const typeOption = page.locator('.ant-select-dropdown:visible .ant-select-item-option[title="All"]').first()
  await typeOption.click({ force: true })
  const rateSpin = rateForm.getByRole('spinbutton', { name: 'Rate per square foot' })
  await rateSpin.waitFor({ state: 'visible', timeout: 15000 })
  // Rate edit: set to rateStart + 0.5 (deterministic change from current DB state)
  const rateTarget = Number((rateStart + 0.5).toFixed(2))
  await rateSpin.fill(String(rateTarget))
  console.log(`[EVIDENCE] b13 editing rate ${rateStart} -> ${rateTarget}`)
  const consoleErrors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)) })
  const rateRespPromise = page.waitForResponse((r) => /\/api\/rates\/\d+/.test(r.url()) && ['PUT', 'PATCH'].includes(r.request().method()), { timeout: 20000 })
  // Save button in the rate editor card (render loops make real clicks unstable — dispatch)
  const saveRate = rateForm.locator('.maintenance-rate-editor-actions button[type=submit]')
  await saveRate.dispatchEvent('click')
  const rateResp = await rateRespPromise.catch(() => null)
  console.log(`[EVIDENCE] b13 PUT rate => ${rateResp ? `${rateResp.status()} ${rateResp.url()}` : 'NO RESPONSE'} :: consoleErrors=${JSON.stringify(consoleErrors.slice(0, 3))}`)
  if (!rateResp) {
    const msgs = await page.locator('.ant-message-notice').allTextContents()
    console.log(`[EVIDENCE] b13 antd messages after Save: ${JSON.stringify(msgs)}`)
  }
  expect(rateResp?.status()).toBe(200)
  const rateDb = await dbScalar(`SELECT rate_per_sqft FROM maintenance_rates WHERE project_id=${pid} AND financial_year='${RT_FY}' AND unit_type='All'`)
  console.log(`[EVIDENCE] b13 rate in DB after edit=${rateDb}`)
  expect(Number(rateDb)).toBeCloseTo(rateTarget, 6)
  await rateModal.getByRole('button', { name: 'Close', exact: true }).first().click({ force: true })
  await rateModal.waitFor({ state: 'hidden', timeout: 15000 })

  // ---- Recalculate from current rate (More menu → recalc → confirm)
  await page.goto(`${BASE}/billing`)
  const recalcRow = page.locator('.ant-table-row').filter({ hasText: 'RT-103' }).and(page.locator(':not(.billing-unit-row)')).first()
  await recalcRow.waitFor({ state: 'visible', timeout: 30000 })
  const recalcPdfPromise = page.waitForEvent('download', { timeout: 90000 }).catch(() => null)
  // open More menu
  await recalcRow.getByRole('button', { name: 'More' }).first().click()
  const recalcItem = page.locator('.ant-dropdown-menu-item:has-text("Recalculate From Current Rate")').first()
  await recalcItem.waitFor({ state: 'visible', timeout: 10000 })
  await recalcItem.dispatchEvent('click')
  // confirm dialog shows saved vs current rate
  const confirm = page.getByRole('dialog').last()
  await confirm.waitFor({ state: 'visible', timeout: 20000 })
  const confirmText = (await confirm.textContent()) ?? ''
  console.log(`[EVIDENCE] b13 recalc confirm dialog :: ${confirmText.slice(0, 250)}`)
  expect(confirmText).toContain('Saved rate')
  expect(confirmText).toContain('Current rate')
  expect(confirmText).toContain(String(rateTarget))
  const recalcRespPromise = page.waitForResponse((r) => r.url().includes('/recalculate'), { timeout: 30000 })
  await confirm.locator('button.ant-btn-primary').first().click({ force: true })
  const recalcResp = await recalcRespPromise.catch(() => null)
  const recalcBody = recalcResp ? (await recalcResp.text()).slice(0, 250) : '(none)'
  console.log(`[EVIDENCE] b13 POST recalculate => ${recalcResp ? recalcResp.status() : 'NO RESPONSE'} :: ${recalcBody}`)
  expect(recalcResp?.status()).toBe(200)
  const recalcPdf = await recalcPdfPromise
  if (recalcPdf) {
    const p = path.join(ART_DIR, 'rt-letter-RT-103-recalc.pdf')
    await recalcPdf.saveAs(p)
    const b = fs.readFileSync(p)
    console.log(`[EVIDENCE] b13 recalc regenerated PDF: bytes=${b.length} magicOk=${isPdfMagic(b)} saved=${p}`)
    expect(isPdfMagic(b)).toBe(true)
  } else {
    console.log('[EVIDENCE] b13 no download event after recalc (PDF regeneration may be lazy)')
  }

  // ---- DB truth after recalc: base = area × rateTarget (area derived earlier)
  const rows2 = psql(`SELECT u.unit_number||'|'||ml.base_amount||'|'||ml.snapshot_rate_per_sqft||'|'||ml.final_amount FROM maintenance_letters ml JOIN units u ON u.id = ml.unit_id WHERE ml.project_id=${pid} ORDER BY u.unit_number`).split('\n').filter(Boolean)
  console.log('[EVIDENCE] b13 letters in DB after recalc =>')
  rows2.forEach((r) => console.log('  ' + r))
  rows2.forEach((row) => {
    const [unit, base, snap, finalAmount] = row.split('|')
    // Per-letter recalc: only the letter acted on (RT-103) takes the new rate
    const expectedRate = unit === 'RT-103' ? rateTarget : rateStart
    expect(Number(base)).toBeCloseTo(areaByUnit[unit] * expectedRate, 2)
    expect(Number(snap)).toBeCloseTo(expectedRate, 6)
    expect(Number(finalAmount)).toBeCloseTo(Number(base), 2)
  })

  console.log('[EVIDENCE] b13 COMPLETE: batch generate + DB + breakdown + PDF + ZIP + rate edit + recalc all exercised via UI')
})
