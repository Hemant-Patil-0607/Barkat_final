/* Debug: open Edit project modal and inspect visibility of inputs */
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
  await page.goto(`${BASE}/projects`)
  await page.waitForSelector('button:has-text("Add Project")')
  await page.waitForTimeout(1500)
  const row = page.locator('tr:has-text("Runtime Acceptance Project")').first()
  await row.locator('button:has-text("More")').click()
  await page.locator('.ant-dropdown .ant-dropdown-menu-item:has-text("Edit Project")').first().click()
  await page.waitForTimeout(2500)
  const info = await page.evaluate(() => {
    function walk(el, depth) {
      if (!el || depth > 3) return []
      const s = getComputedStyle(el)
      const line = 'cls=' + String(el.className).slice(0, 70) + ' disp=' + s.display + ' vis=' + s.visibility + ' opacity=' + s.opacity + ' rect=' + el.getBoundingClientRect().width + 'x' + el.getBoundingClientRect().height
      return [line].concat(walk(el.parentElement, depth + 1))
    }
    return Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => {
      const s = getComputedStyle(d)
      const input = d.querySelector('#city')
      return {
        title: (d.querySelector('.ant-modal-title') || {}).textContent,
        dialogDisplay: s.display,
        dialogVisibility: s.visibility,
        cityInDom: Boolean(input),
        cityVal: input ? input.value : null,
        cityRect: input ? input.getBoundingClientRect().width + 'x' + input.getBoundingClientRect().height : null,
        chain: walk(d, 0)
      }
    })
  })
  console.log(JSON.stringify(info, null, 2))
  await browser.close()
}

main().catch((e) => { console.error(e); process.exit(1) })
