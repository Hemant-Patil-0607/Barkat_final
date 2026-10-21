/**
 * RT batch 14 — Payments: record payment via UI → payment + receipt rows in
 * PostgreSQL → letter marked Paid → receipt PDF download, and — in a second
 * fresh browser session — the server-streamed receipts ZIP export.
 * All actions through the real UI against real PostgreSQL.
 *
 * Why two tests: Chrome blocks a SECOND programmatic download from the same
 * tab while one was already triggered (its native "allow multiple downloads"
 * dialog cannot be answered in headless). The server always answered 200, so
 * this is a browser-tool security prompt, not a product defect — one download
 * artifact per fresh session keeps the evidence capture honest.
 */
import { expect, login, psql, dbScalar, RT_PROJECT, BASE, setWorkingProject, ART_DIR } from './_rt'
import { test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { isPdfMagic, isZipMagic } from './_rt'

test.describe.configure({ timeout: 240000 })

async function rtProjectId(): Promise<number> {
  return Number(await dbScalar(`SELECT id FROM projects WHERE name='${RT_PROJECT}'`))
}

test('b14 payment → receipt rows → receipt PDF → letter Paid', async ({ page }) => {
  const pid = await rtProjectId()
  console.log(`[EVIDENCE] b14 RT project id=${pid}`)
  expect(pid).toBeGreaterThan(0)

  // ---- Housekeeping: clear RT payments (and reset letter state) so the UI flow runs fresh.
  // D14 partial runs can leave is_paid=false but status='Paid' — reset both; mirror
  // paymentService.recalcLetterState's status derivation (Generated when a PDF was
  // generated, else Pending) so the payment modal's unpaid-units filter sees RT-103.
  await psql(`DELETE FROM receipts WHERE payment_id IN (SELECT id FROM payments WHERE project_id=${pid})`)
  await psql(`DELETE FROM payments WHERE project_id=${pid}`)
  await psql(`UPDATE maintenance_letters SET is_paid=false, status=(CASE WHEN generated_date IS NOT NULL THEN 'Generated' ELSE 'Pending' END) WHERE project_id=${pid} AND (is_paid=true OR status='Paid')`)

  // ---- Pre-state from DB: pick the RT-103 letter (recalculated earlier), expect unpaid
  const letterId = Number(await dbScalar(`SELECT id FROM maintenance_letters WHERE project_id=${pid} AND unit_id=(SELECT id FROM units WHERE project_id=${pid} AND unit_number='RT-103')`))
  const letterFinal = Number(await dbScalar(`SELECT final_amount FROM maintenance_letters WHERE id=${letterId}`))
  const paidBefore = await dbScalar(`SELECT is_paid FROM maintenance_letters WHERE id=${letterId}`)
  const paymentsBefore = Number(await dbScalar(`SELECT COUNT(*) FROM payments WHERE project_id=${pid}`))
  console.log(`[EVIDENCE] b14 pre-state: letter=${letterId} final=${letterFinal} is_paid=${paidBefore} paymentsInProject=${paymentsBefore}`)
  expect(letterId).toBeGreaterThan(0)
  expect(letterFinal).toBeGreaterThan(0)
  expect(String(paidBefore)).toBe('f')

  await login(page)
  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/payments`)
  const recordBtn = page.getByRole('button', { name: 'Record new payment' })
  await recordBtn.waitFor({ state: 'visible', timeout: 30000 })
  console.log('[EVIDENCE] b14 payments page loaded, Record Payment button visible')

  // ---- Record Payment modal
  await recordBtn.click()
  const modal = page.getByRole('dialog').last()
  await modal.waitFor({ state: 'visible' })
  await expect(modal.locator('.ant-modal-title')).toHaveText('Record payment')

  // Project select
  await modal.locator('.ant-select').first().click()
  const projOpt = page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: RT_PROJECT }).first()
  await projOpt.waitFor({ state: 'visible', timeout: 15000 })
  await projOpt.click()

  // Unit select (only units with letters are offered)
  const unitItem = modal.locator('.ant-form-item').filter({ hasText: 'Select Unit' }).first()
  await unitItem.locator('.ant-select').click()
  const unitOpt = page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'RT-103' }).first()
  await unitOpt.waitFor({ state: 'visible', timeout: 15000 })
  await unitOpt.click()

  // Letter select — balance text comes from live letter data; pick RT-103's letter
  const letterItem = modal.locator('.ant-form-item').filter({ hasText: 'Against Maintenance Letter' }).first()
  await letterItem.locator('.ant-select').click()
  const letterOpt = page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: `Balance Rs. ${letterFinal.toLocaleString('en-IN')}` }).first()
  await letterOpt.waitFor({ state: 'visible', timeout: 15000 })
  const letterOptText = (await letterOpt.textContent()) ?? ''
  console.log(`[EVIDENCE] b14 letter option rendered: ${letterOptText.trim()}`)
  await letterOpt.click()

  // Amount auto-filled with remaining balance
  const amountSpin = modal.getByRole('spinbutton', { name: /Payment Amount/i })
  await amountSpin.waitFor({ state: 'visible', timeout: 10000 })
  const amountVal = await amountSpin.inputValue()
  console.log(`[EVIDENCE] b14 payment_amount auto-filled=${amountVal} (letter final=${letterFinal})`)
  expect(Number(amountVal)).toBe(letterFinal)

  // ---- Save (POST /api/payments)
  const payRespPromise = page.waitForResponse((r) => r.url().includes('/api/payments/') && r.request().method() === 'POST')
  await modal.locator('.ant-modal-footer button.ant-btn-primary').first().click()
  const payResp = await payRespPromise
  const payBodyRaw = await payResp.text()
  console.log(`[EVIDENCE] b14 POST /api/payments => ${payResp.status()} :: ${payBodyRaw.slice(0, 260)}`)
  expect([200, 201]).toContain(payResp.status())
  const created = JSON.parse(payBodyRaw) as { id?: number }
  const paymentId = created.id
  expect(paymentId).toBeGreaterThan(0)

  // ---- DB truth: payment row + receipt row + letter state
  const payRow = await dbScalar(`SELECT payment_amount||'|'||payment_status||'|'||letter_id FROM payments WHERE id=${paymentId}`)
  console.log(`[EVIDENCE] b14 payments row => ${payRow}`)
  expect(payRow).toContain(`${letterFinal.toFixed(2)}|Received|${letterId}`)
  const receiptRow = await dbScalar(`SELECT receipt_number||'|'||snapshot_letter_total::TEXT FROM receipts WHERE payment_id=${paymentId}`)
  console.log(`[EVIDENCE] b14 receipts row => ${receiptRow}`)
  expect(receiptRow).toMatch(/^REC-\d+\|/)
  const receiptNumber = (receiptRow ?? '').split('|')[0]
  const letterAfter = await dbScalar(`SELECT is_paid::TEXT||'|'||status FROM maintenance_letters WHERE id=${letterId}`)
  console.log(`[EVIDENCE] b14 letter after payment (is_paid|status) => ${letterAfter}`)
  expect(letterAfter).toBe('true|Paid')

  // ---- UI: payments table shows the payment with unit + receipt number (D13 flatten)
  const payRowEl = page.locator('.ant-table-row').filter({ hasText: 'RT-103' }).first()
  await payRowEl.waitFor({ state: 'visible', timeout: 20000 })
  const payRowText = (await payRowEl.textContent()) ?? ''
  console.log(`[EVIDENCE] b14 payments row text has unit RT-103: ${payRowText.includes('RT-103')} | has receipt ${receiptNumber}: ${payRowText.includes(receiptNumber)}`)
  expect(payRowText).toContain('RT-103')
  expect(payRowText).toContain(receiptNumber)

  // ---- Receipt PDF via row Receipt button (first download of this session)
  const receiptDlPromise = page.waitForEvent('download', { timeout: 60000 })
  await payRowEl.getByRole('button', { name: `Generate receipt for unit RT-103` }).first().click()
  const receiptDl = await receiptDlPromise
  const receiptPath = path.join(ART_DIR, 'rt-receipt.pdf')
  await receiptDl.saveAs(receiptPath)
  const receiptBuf = fs.readFileSync(receiptPath)
  console.log(`[EVIDENCE] b14 receipt PDF: name=${receiptDl.suggestedFilename()} bytes=${receiptBuf.length} magicOk=${isPdfMagic(receiptBuf)} saved=${receiptPath}`)
  expect(receiptDl.suggestedFilename()).toMatch(/\.pdf$/i)
  expect(isPdfMagic(receiptBuf)).toBe(true)
  expect(receiptBuf.length).toBeGreaterThan(1500)

  // ---- Billing page cross-check: letter status Paid in the letters table
  await page.goto(`${BASE}/billing`)
  const billedRow = page.locator('.ant-table-row').filter({ hasText: 'RT-103' }).and(page.locator(':not(.billing-unit-row)')).first()
  await billedRow.waitFor({ state: 'visible', timeout: 30000 })
  const billedText = (await billedRow.textContent()) ?? ''
  console.log(`[EVIDENCE] b14 billing row RT-103 shows Paid: ${billedText.includes('Paid')} :: ${billedText.slice(0, 160)}`)
  expect(billedText).toContain('Paid')

  console.log('[EVIDENCE] b14 COMPLETE (part 1): payment + receipt rows + PDF + Paid status exercised via UI against PostgreSQL')
})

test('b14 receipts ZIP export (fresh session, single download)', async ({ page }) => {
  const pid = await rtProjectId()
  const payCount = Number(await dbScalar(`SELECT COUNT(*) FROM payments WHERE project_id=${pid}`))
  console.log(`[EVIDENCE] b14 ZIP pre-state: project=${pid} payments=${payCount}`)
  expect(payCount).toBeGreaterThan(0)

  await login(page)
  await setWorkingProject(page, pid)
  await page.goto(`${BASE}/payments`)
  const zipBtn = page.getByRole('button', { name: /Download Receipts/ }).first()
  await zipBtn.waitFor({ state: 'visible', timeout: 30000 })
  const zipBtnText = ((await zipBtn.textContent()) ?? '').trim()
  console.log(`[EVIDENCE] b14 ZIP button rendered: "${zipBtnText}"`)

  // The only download of this fresh session → Playwright fires the event.
  const zipDlPromise = page.waitForEvent('download', { timeout: 90000 })
  await zipBtn.click()
  const zipDl = await zipDlPromise
  const zipPath = path.join(ART_DIR, 'rt-receipts.zip')
  await zipDl.saveAs(zipPath)
  const zipBuf = fs.readFileSync(zipPath)
  console.log(`[EVIDENCE] b14 receipts ZIP: name=${zipDl.suggestedFilename()} bytes=${zipBuf.length} magicOk=${isZipMagic(zipBuf)} saved=${zipPath}`)
  expect(zipDl.suggestedFilename()).toMatch(/\.zip$/i)
  expect(isZipMagic(zipBuf)).toBe(true)
  expect(zipBuf.length).toBeGreaterThan(1500)

  console.log('[EVIDENCE] b14 COMPLETE (part 2): receipts ZIP streamed from server, PK magic verified')
})
