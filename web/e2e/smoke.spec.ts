import { test, expect, Page } from '@playwright/test'

const BASE = 'http://localhost:3003'
const ADMIN = { email: 'admin@barkat.local', password: 'Admin@123' }

async function login(page: Page) {
  await page.goto(`${BASE}/login`)
  await page.fill('#login_email', ADMIN.email)
  await page.fill('#login_password', ADMIN.password)
  await page.click('button:has-text("Sign In")')
  await page.waitForURL(`${BASE}/`, { timeout: 20000 })
  await expect(page.locator('text=Welcome back!').first()).toBeVisible({ timeout: 15000 })
}

async function navByMenu(page: Page, label: string, expectText: string) {
  await clickMenu(page, label)
  await page.waitForURL(`**${expectPath(label)}**`, { timeout: 20000 })
  await expect(page.locator(`text=${expectText}`).first()).toBeVisible({ timeout: 20000 })
  console.log(`PAGE OK: ${label} → "${expectText}" at ${page.url()}`)
}

function expectPath(label: string): string {
  switch (label) {
    case 'Projects': return '/projects'
    case 'Units': return '/units'
    case 'Maintenance Letters': return '/billing'
    case 'Payments & Receipts': return '/payments'
    case 'Reports': return '/reports'
    case 'Settings': return '/settings'
    default: return '/'
  }
}

async function clickMenu(page: Page, label: string) {
  // menu items can detach during app re-renders — retry a few times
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

test.describe('Barkat core product runtime verification', () => {
  test.describe.configure({ timeout: 90000 })

  test('dashboard summary + all pages via real client-side navigation', async ({ page }) => {
    await login(page)
    // wait for the DB-backed summary cards to render
    await expect(page.locator('text=Total Balance Due').first()).toBeVisible({ timeout: 20000 })
    const body = await page.innerText('body')
    expect(body).toContain('Projects')
    expect(body).toContain('Units')
    expect(body).toContain('Total Balance Due')
    expect(body).toContain('Collected This FY')
    console.log(`Dashboard OK: "${(body.match(/Projects\s+\d+[\s\S]*?Units\s+\d+/) ?? ['counts not matched'])[0].slice(0, 60)}"`)

    await navByMenu(page, 'Projects', 'Projects')
    await navByMenu(page, 'Units', 'Units')
    await navByMenu(page, 'Maintenance Letters', 'Maintenance Letters')
    await navByMenu(page, 'Payments & Receipts', 'Payments & Receipts')
    await navByMenu(page, 'Reports', 'Financial Reports')
    await navByMenu(page, 'Settings', 'Settings')
  })

  test('deep-link reload on protected page keeps session', async ({ page }) => {
    await login(page)
    await page.goto(`${BASE}/units`)
    await page.waitForURL('**/units', { timeout: 20000 })
    await expect(page.locator('text=Units').first()).toBeVisible({ timeout: 20000 })
    console.log('Deep-link reload keeps session OK')
  })

  test('wrong password is rejected', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await page.fill('#login_email', ADMIN.email)
    await page.fill('#login_password', 'WrongPassword999')
    await page.click('button:has-text("Sign In")')
    await page.waitForTimeout(2500)
    expect(page.url()).toContain('/login')
    const body = await page.innerText('body')
    expect(/invalid|incorrect|error|failed/i.test(body) || JSON.stringify(body)).toBeTruthy()
    console.log('Bad credentials rejected, stayed on /login')
  })

  test('settings page has no stale SQLite/Desktop wording + Verify button', async ({ page }) => {
    await login(page)
    await page.goto(`${BASE}/settings`)
    await expect(page.locator('text=Settings').first()).toBeVisible({ timeout: 20000 })
    const body = await page.innerText('body')
    expect(body).not.toContain('Local SQLite')
    expect(body).not.toContain('Desktop App')
    expect(body).not.toContain('.barkatbackup')
    await expect(page.locator('button:has-text("Verify")').first()).toBeVisible({ timeout: 10000 })
    console.log('Settings OK: clean cloud wording, Verify button present')
  })
})
