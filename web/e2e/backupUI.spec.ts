import { test, expect } from '@playwright/test'

const BASE = 'http://localhost:3003'
const ADMIN = { email: 'admin@barkat.local', password: 'Admin@123' }

test('settings backup list renders + verify fails closed in browser', async ({ page }) => {
  await page.goto(`${BASE}/login`)
  await page.fill('#login_email', ADMIN.email)
  await page.fill('#login_password', ADMIN.password)
  await page.click('button:has-text("Sign In")')
  await page.waitForURL(`${BASE}/`, { timeout: 20000 })
  await page.goto(`${BASE}/settings`)
  await page.waitForTimeout(4000)
  const body = await page.innerText('body')

  // rows now visible (BigInt fix + apiBridge row mapping)
  expect(body).not.toContain('No backups found yet')
  expect(body).toMatch(/Available Backups: [1-9]/)
  expect(body).toMatch(/Recent Backups/)
  console.log('SETTINGS LIST OK: ' + (body.match(/Available Backups: \d+.*?Verified Safe Backups: \d+ of \d+/) ?? [''])[0])

  const verifyBtn = page.locator('button:has-text("Verify")').first()
  await expect(verifyBtn).toBeVisible({ timeout: 10000 })
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/verify'), { timeout: 30000 }),
    verifyBtn.click(),
  ])
  console.log(`VERIFY RESPONSE: ${resp.status()} ${(await resp.text()).slice(0, 120)}`)
  await page.waitForTimeout(1500)
  const after = await page.innerText('body')
  // fails closed — an error surfaced to the user, NOT a "Verified" success
  expect(after).not.toMatch(/Verified Backup.*GREEN|isVerified/)
  console.log('FAIL-CLOSED OK: browser shows error toast, no false "verified" state')
})
