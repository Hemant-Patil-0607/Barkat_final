/**
 * b15c — Authorization + session lifecycle (core Section-3):
 *  - Unauthenticated request → 401 on a protected endpoint.
 *  - A real restricted user (Runtime Viewer, role `viewer`, projectIds=[1011],
 *    created through the admin POST /api/users flow in this batch) gets:
 *      own-project reads 200, writes 403, out-of-scope reads 403 (D19 fixed),
 *      by-id cross-project access 403, users:read 403.
 *  - Admin (super_admin) control reads the same foreign project → 200.
 *  - The AppShell "Log out" control (D18) destroys the browser session:
 *      tokens cleared, ProtectedRoute bounces /units back to /login.
 */
import { test, expect } from '@playwright/test'
import { BASE, ADMIN, api, dbScalar } from './_rt'

const VIEWER = { email: 'viewer-rt@barkat.local', password: 'Viewer@123' }
const OWN_PID = 1011 // Banjara Hills — the only project the viewer can access

test.describe('cloud-mode authorization', () => {
  test('api-level: unauth 401, viewer role/project denials, admin control', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    // Unauthenticated probe — no token in this browser context yet.
    const unauth = await page.evaluate(async () => {
      const res = await fetch('http://localhost:3002/api/units/')
      return res.status
    })
    expect(unauth, 'unauthenticated GET /api/units rejected').toBe(401)

    // Viewer signs in through the REAL login UI.
    await page.fill('#login_email', VIEWER.email)
    await page.fill('#login_password', VIEWER.password)
    await page.click('button:has-text("Sign In")')
    await page.waitForURL(`${BASE}/`, { timeout: 25000 })

    const ownUnits = await api(page, 'GET', `/api/units/?projectId=${OWN_PID}`)
    expect(ownUnits.status, 'viewer reads own project').toBe(200)

    // Foreign scope = any accessible unit-bearing project the viewer is NOT
    // granted (resolved live: batch tests create RT projects incrementally).
    const foreignPid = dbScalar(
      'SELECT id FROM projects WHERE id <> 1011 AND EXISTS (SELECT 1 FROM units u WHERE u.project_id=projects.id) ORDER BY id DESC LIMIT 1;',
    )
    expect(foreignPid, 'a foreign project with units exists').not.toBeNull()

    const foreignUnits = await api(page, 'GET', `/api/units/?projectId=${foreignPid}`)
    expect(foreignUnits.status, 'D19 fixed: viewer forbidden foreign project list').toBe(403)

    // by-id cross-project denial (pre-existing guard, regressions covered).
    const foreignUnitId = dbScalar(`SELECT id FROM units WHERE project_id = ${foreignPid} ORDER BY id LIMIT 1;`)
    const foreignById = await api(page, 'GET', `/api/units/${foreignUnitId}`)
    expect(foreignById.status, 'viewer forbidden foreign unit by id').toBe(403)

    const foreignReport = await api(page, 'GET', `/api/reports/financial?projectId=${foreignPid}`)
    expect(foreignReport.status, 'viewer forbidden foreign financial report (D19)').toBe(403)

    const userRead = await api(page, 'GET', '/api/users/')
    expect(userRead.status, 'viewer lacks users:read').toBe(403)

    const paymentWrite = await api(page, 'POST', '/api/payments/', {})
    expect(paymentWrite.status, 'viewer lacks payments:write').toBe(403)

    const unitWrite = await api(page, 'POST', '/api/units/', {})
    expect(unitWrite.status, 'viewer lacks units:write').toBe(403)

    const backupWrite = await api(page, 'POST', '/api/backups/', {})
    expect(backupWrite.status, 'viewer lacks backup:write').toBe(403)

    // Admin control on the SAME foreign endpoints.
    await page.goto(`${BASE}/login`)
    await page.fill('#login_email', ADMIN.email)
    await page.fill('#login_password', ADMIN.password)
    await page.click('button:has-text("Sign In")')
    await page.waitForURL(`${BASE}/`, { timeout: 25000 })
    const adminForeign = await api(page, 'GET', `/api/units/?projectId=${foreignPid}`)
    expect(adminForeign.status, 'super_admin reads any project').toBe(200)
  })

  test('logout: sidebar Log out clears session, protected route bounces to /login', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await page.fill('#login_email', ADMIN.email)
    await page.fill('#login_password', ADMIN.password)
    await page.click('button:has-text("Sign In")')
    await page.waitForURL(`${BASE}/`, { timeout: 25000 })

    // Navigate to a protected page first (route guard active for a real user).
    await page.goto(`${BASE}/units`)
    await page.waitForLoadState('load')
    await expect(page.locator('.ant-table-tbody').first()).toBeVisible({ timeout: 30000 })

    // D18 control: Log out button in the expanded sidebar footer.
    const logoutBtn = page.getByRole('button', { name: 'Log out' })
    await expect(logoutBtn).toBeVisible()
    const logoutRes = page.waitForResponse(
      (r) => r.url().includes('/api/auth/logout') && r.request().method() === 'POST',
      { timeout: 15000 },
    )
    await logoutBtn.click()
    const res = await logoutRes
    expect(res.status(), 'POST /api/auth/logout succeeds server-side').toBe(200)

    await page.waitForURL(`${BASE}/login`, { timeout: 15000 })
    const tokens = await page.evaluate(() => ({
      access: localStorage.getItem('barkat_access_token'),
      refresh: localStorage.getItem('barkat_refresh_token'),
    }))
    expect(tokens.access, 'access token cleared').toBeNull()
    expect(tokens.refresh, 'refresh token cleared').toBeNull()

    // Direct navigation to a protected route bounces back to /login.
    await page.goto(`${BASE}/units`)
    await page.waitForURL(`${BASE}/login`, { timeout: 15000 })
  })
})
