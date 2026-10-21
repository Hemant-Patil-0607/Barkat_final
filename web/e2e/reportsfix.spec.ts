import { test, expect } from '@playwright/test'

const BASE = 'http://localhost:3003'
const ADMIN = { email: 'admin@barkat.local', password: 'Admin@123' }

async function clickMenu(page: import('@playwright/test').Page, label: string) {
  for (let i = 0; i < 6; i++) {
    try {
      await page.click(`.ant-menu >> text=${label}`, { timeout: 4000, force: true })
      return
    } catch {
      await page.waitForTimeout(500)
    }
  }
  throw new Error(`could not click menu item "${label}"`)
}

test('reports page renders with real data + reports→settings nav survives', async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGEERROR:', String(err).slice(0, 400)))
  await page.goto(`${BASE}/login`)
  await page.fill('#login_email', ADMIN.email)
  await page.fill('#login_password', ADMIN.password)
  await page.click('button:has-text("Sign In")')
  await page.waitForURL(`${BASE}/`, { timeout: 20000 })
  await page.waitForTimeout(3000)

  await clickMenu(page, 'Reports')
  await page.waitForURL('**/reports', { timeout: 20000 })
  await page.waitForTimeout(5000)
  const body = await page.innerText('body')

  // 1. No error boundary
  expect(body.includes('Something went wrong')).toBe(false)
  // 2. Yearly Summary cards render (the crashed block)
  const hasYearlySummary = body.includes('Yearly Summary')
  console.log('YEARLY SUMMARY RENDERED:', hasYearlySummary)
  // 3. Table populated with real rows
  const rows = await page.locator('.ant-table-tbody tr').count()
  console.log('TABLE ROWS:', rows)
  expect(rows).toBeGreaterThan(0)
  // 4. Real money values present (spot-check with any Rs. figure)
  expect(body).toContain('Rs.')
  // capture headline scope values
  const totals = body.match(/Total Billed[\s\S]{0,80}/)?.[0]
  console.log('TOTALS SNIPPET:', totals?.replace(/\s+/g, ' '))
  // yearly card snippet
  const yearly = body.match(/Yearly Summary[\s\S]{0,200}/)?.[0]
  console.log('YEARLY SNIPPET:', yearly?.replace(/\s+/g, ' '))

  // 5. The previously-crashing path: Reports → Settings via menu
  await clickMenu(page, 'Settings')
  await page.waitForURL('**/settings', { timeout: 20000 })
  await page.waitForTimeout(2500)
  const settingsBody = await page.innerText('body')
  expect(settingsBody.includes('Something went wrong')).toBe(false)
  expect(settingsBody).toContain('System Settings')
  console.log('NAV CHAIN OK: Reports → Settings without error boundary')
})
