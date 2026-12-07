/* Debug: which project does the unit modal pre-select, and why? */
const { chromium } = require('playwright')

const BASE = 'http://localhost:3003'

async function main() {
  const browser = await chromium.launch({ executablePath: 'C:/Users/heman_naocpgi/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
  const page = await browser.newPage()
  await page.goto(`${BASE}/login`)
  await page.fill('#login_email', 'admin@barkat.local')
  await page.fill('#login_password', 'Admin@123')
  await page.click('button:has-text("Sign In")')
  await page.waitForURL(`${BASE}/`)
  await page.evaluate(() => localStorage.setItem('barkat-working-project', '1026'))
  await page.reload()
  await page.waitForTimeout(2500)
  console.log('localStorage working project =', await page.evaluate(() => localStorage.getItem('barkat-working-project')))
  await page.goto(`${BASE}/units`)
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: /Add Unit/ }).first().click()
  await page.waitForTimeout(1500)
  const info = await page.evaluate(() => {
    const selects = Array.from(document.querySelectorAll('.ant-modal [role="combobox"], .ant-modal input.ant-select-selection-search-input')).map((el) => {
      const item = el.closest('.ant-select')?.querySelector('.ant-select-selection-item')
      return (item || {}).textContent || '(empty/placeholder)'
    })
    return selects
  })
  console.log('modal selects values:', JSON.stringify(info))
  await browser.close()
}

main().catch((e) => { console.error(e); process.exit(1) })
