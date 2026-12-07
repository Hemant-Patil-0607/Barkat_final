/* Debug: open Edit project modal and inspect visibility of inputs */
import { chromium } from 'playwright'

const BASE = 'http://localhost:3003'

async function main(): Promise<void> {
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
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => {
      const st = getComputedStyle(d.parentElement ?? d) as CSSStyleDeclaration
      const self = getComputedStyle(d) as CSSStyleDeclaration
      const input = d.querySelector('#city') as HTMLInputElement | null
      const parent = d.parentElement
      const pcls = parent ? MatrixToString((parent as HTMLElement), 1) : null
      return {
        dialogText: (d.querySelector('.ant-modal-title') as HTMLElement)?.textContent?.trim() ?? '',
        dialogDisplay: self.display,
        parentClass: parent?.className.toString().slice(0, 120) ?? '',
        parentDisplay: st.display,
        parentVisibility: st.visibility,
        parentOpacity: st.opacity,
        cityInDom: Boolean(input),
        cityVal: input?.value ?? null,
        cityRect: input ? `${input.getBoundingClientRect().width}x${input.getBoundingClientRect().height}` : null,
        wrapChain: (function walk(el: HTMLElement | null, depth: number): string[] {
          if (!el || depth > 3) return []
          const s = getComputedStyle(el)
          const r = ['cls=' + String(el.className).slice(0, 60) + ' disp=' + s.display + ' vis=' + s.visibility + ' rect=' + el.getBoundingClientRect().width + 'x' + el.getBoundingClientRect().height]
          return r.concat(walk(el.parentElement, depth + 1))
        })(d, 0)
      }
    })
    function MatrixToString(el: HTMLElement, depth: number): string {
      return ''
    }
    return dialogs
  })
  console.log(JSON.stringify(info, null, 2))
  await browser.close()
}

void main()
