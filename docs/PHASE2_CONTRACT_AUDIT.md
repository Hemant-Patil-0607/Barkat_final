# Phase 2 — Frontend ↔ Backend Contract Audit

> READ-ONLY audit. No code modified.
> Date: 2026-08-29 | Branch: `main` @ `72b9b55`

---

## EXECUTIVE SUMMARY

**The Phase 2 frontend and backend CANNOT be connected to real infrastructure as-is.** The fundamental blocker: ALL 97 frontend page-level API calls use `window.api.*` (Electron IPC), which does not exist in browser/cloud mode. The `apiClient.ts` dual-mode HTTP layer exists but is only used by `AuthContext.tsx` for login/logout/me — zero pages consume it.

Beyond the IPC gap, there are 10+ contract mismatches between frontend expectations and backend API shape (missing routes, param mismatches, type misalignment).

**Verdict: NEEDS FIXES before cloud deployment.**

---

## 1. COMPLETE FRONTEND INVENTORY

### Pages

| Page | Route | Purpose | Data Source | Auth | Loading/Empty/Error |
|------|-------|---------|-------------|------|---------------------|
| `Login.tsx` | `/login` | Cloud/offline login | `apiClient.auth.login` (cloud) / offline bypass | No | ✅ loading spinner, error Alert |
| `Dashboard.tsx` | `/` | Stats overview, filters | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ Skeleton loading, no empty state |
| `Projects.tsx` | `/projects` | CRUD, tabs, import, rates modal | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ loading state |
| `Units.tsx` | `/units` | CRUD, bulk import, filter | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ loading state |
| `Billing.tsx` | `/billing` | Maintenance letters CRUD, PDF, batch | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ loading state |
| `Payments.tsx` | `/payments` | Payment recording, receipt, batch | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ loading state |
| `Reports.tsx` | `/reports` | Financial report pivot, Excel export | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ loading state |
| `Settings.tsx` | `/settings` | DB export/import/repair, backup, diagnostics | `window.api.*` (IPC ONLY) | ProtectedRoute | ✅ loading state |

### Components

| Component | File | Purpose |
|-----------|------|---------|
| `Layout.tsx` | `components/Layout.tsx` | Sidebar nav, responsive, breadcrumb — **no permission filtering** |
| `ProtectedRoute.tsx` | `components/ProtectedRoute.tsx` | Auth guard, bypasses in offline mode — **no `permission` prop used on any route** |
| `ErrorBoundary.tsx` | `components/ErrorBoundary.tsx` | React error boundary |
| `MaintenanceRateModal.tsx` | `components/MaintenanceRateModal.tsx` | Rate CRUD per project/FY |
| `DetailedMaintenanceLetterModal.tsx` | `components/DetailedMaintenanceLetterModal.tsx` | Single letter calc/preview/PDF — **IPC-only** (`detailedLetters.*`) |
| `ConfirmationDialog.tsx` | `components/ConfirmationDialog.tsx` | Reusable confirm |
| `BreadcrumbNavigation.tsx` | `components/BreadcrumbNavigation.tsx` | Breadcrumb |
| `FilterPanel.tsx` | `components/shared/FilterPanel.tsx` | Configurable filter UI |
| `EntityTable.tsx` | `components/shared/EntityTable.tsx` | Generic table |
| `EntityFormModal.tsx` | `components/shared/EntityFormModal.tsx` | Generic form modal |
| `ImportWizard.tsx` | `components/shared/ImportWizard.tsx` | Multi-step Excel import — **IPC-only** (`dryRun.*`, `files.*`) |
| `ActionMenuButton.tsx` | `components/shared/ActionMenuButton.tsx` | Dropdown action |

### Hooks

| Hook | Purpose |
|------|---------|
| `useAsyncOperation` | Async op manager with loading/success/error |
| `useAutoSave` | Auto-save with debounce/interval |
| `useOperationHistory` | Undo/redo stack |
| `useProgress` | Progress tracking |
| `useUndoRedo` | Simpler undo/redo |

### Services

| Service | Purpose | Cloud-ready? |
|---------|---------|-------------|
| `apiClient.ts` | Dual-mode HTTP/IPC | ✅ Only used by AuthContext |
| `dataCache.ts` | TTL-based in-memory cache | ✅ Works in both modes |

### Context

| Context | Purpose |
|---------|---------|
| `AuthContext.tsx` | Auth state, login/logout, permission checks — **only consumer of apiClient** |
| `WorkingFinancialYearContext.tsx` | Working FY with localStorage persistence |

---

## 2. FRONTEND ↔ BACKEND CONTRACT — CRITICAL FINDINGS

### FINDING 1: ALL PAGES USE IPC, NOT HTTP (P0 — PRODUCTION BLOCKER)

Every single page makes API calls via `window.api.*` (Electron IPC). In cloud/browser mode, `window.api` does not exist — it's injected by the Electron preload script via `contextBridge.exposeInMainWorld('api', api)`.

**Result:** In cloud mode (VITE_API_URL set), ALL page functionality crashes with `window.api is not defined`.

| Page | IPC calls count | apiClient calls |
|------|----------------|-----------------|
| Dashboard.tsx | 3 | 0 |
| Projects.tsx | 18 | 0 |
| Units.tsx | 6 | 0 |
| Billing.tsx | 30+ | 0 |
| Payments.tsx | 16 | 0 |
| Reports.tsx | 4 | 0 |
| Settings.tsx | 9 | 0 |
| **TOTAL** | **~97** | **0** |

### FINDING 2: `apiClient` ONLY HANDLES AUTH (P0)

`apiClient.ts` only defines:
- `apiClient.auth.login` → `POST /api/auth/login`
- `apiClient.auth.refresh` → `POST /api/auth/refresh`
- `apiClient.auth.me` → `GET /api/auth/me`
- `apiClient.auth.logout` → `POST /api/auth/logout`
- `apiClient.auth.changePassword` → `POST /api/auth/change-password`
- `apiClient.get/post/put/patch/del` (generic helpers)

It does NOT define cloud equivalents for: projects, units, letters, rates, payments, reports, settings, backup, or any Phase 2 feature (payment-links, whatsapp, webhooks).

### FINDING 3: NO PERMISSION-BASED UI (P1)

- `ProtectedRoute` accepts `permission` prop but it is NEVER passed by any route in `App.tsx`
- `Layout.tsx` menu items are hardcoded — no `hasPermission` check, no role-based visibility
- In cloud mode, ALL users see ALL pages regardless of role
- Backend RBAC (`requirePermission`) IS properly enforced per route

**Risk:** Viewer can navigate to `/settings`, `/projects` — backend returns 403 but UI shows no indication.

### FINDING 4: SOCIETY ISOLATION UI MISSING (P1)

- No global project selector in Layout — each page handles its own project selection
- Dashboard, Billing, Payments, Reports, Units all independently load projects via `window.api.projects.getAll()`
- No project context is propagated to backend API calls in cloud mode
- Backend `projectAccess` middleware IS defined but NEVER USED by any route (dead code at `middleware/projectAccess.ts:9`)

### FINDING 5: BACKEND ROUTE — FRONTEND MISMATCHES

| Frontend IPC | Backend Route | Match? | Issue |
|---|---|---|---|
| `projects.getDashboardStats(projectId, FY, unitType, status)` | `GET /api/projects/stats/dashboard` accepts only `projectIds` | ❌ BROKEN | Backend ignores FY/type/status params |
| `projects.getSetupSummary(projectId, FY)` | NO ROUTE | ❌ BROKEN | Backend has no equivalent |
| `projects.getSetupSummaries(FY)` | NO ROUTE | ❌ BROKEN | Backend has no equivalent |
| `detailedLetters.generateLetter(projectId, unitId, FY)` | NO ROUTE | ❌ BROKEN | IPC-only, no backend API |
| `detailedLetters.generatePdf(projectId, unitId, FY)` | NO ROUTE | ❌ BROKEN | IPC-only, no backend API |
| `letters.addAddOn({unit_id, financial_year, addon_name, addon_amount})` | `POST /api/letters/addons` | 🟡 PARTIAL | Backend accepts `letterId` or resolves from unit+FY, but frontend sends `unit_id+financial_year` — param names differ |
| `letters.createBatch({projectId, unitIds, FY, letterDate, dueDate, addOns})` | `POST /api/letters/batch` | ✅ MATCH | Shape aligns |
| `batch.createPayments(payments[])` | NO BATCH ROUTE | ❌ BROKEN | Backend has single `POST /api/payments/` only |
| `batch.deletePayments(ids[])` | `POST /api/payments/bulk-delete` | ✅ MATCH | |
| `projects.importStandardWorkbookProject(payload)` | NO ROUTE | ❌ BROKEN | IPC-only |
| `reports.getFinancialSummary(projectId, filters)` | `GET /api/reports/financial` | 🟡 PARTIAL | Backend reads filters from query params, frontend sends as object |
| `reports.exportFinancialReportExcel(payload)` | NO ROUTE | ❌ BROKEN | IPC-only (Electron file dialog) |
| `backup.*` (create/export/restore/list/config) | `POST /api/backups/` + `GET /api/backups/` | 🟡 PARTIAL | Backend has cloud backup; frontend expects Electron local backup |
| `settings.getAll/Update/delete` | `GET/PUT/DELETE /api/settings/:key` | ✅ MATCH | |
| `shell.*` / `dialog.*` / `worker.*` / `files.*` | NO ROUTE | ❌ BROKEN | Electron-only APIs |
| `database.repair()` | NO ROUTE | ❌ BROKEN | IPC-only |

---

## 3. API CONTRACT TABLE

### Auth

| Frontend Function | Method | Endpoint | Request | Backend Handler | Response | Status |
|---|---|---|---|---|---|---|
| `apiClient.auth.login` | POST | `/api/auth/login` | `{email, password}` | `authService.login` | `{accessToken, refreshToken, user}` | ✅ MATCH |
| `apiClient.auth.refresh` | POST | `/api/auth/refresh` | `{refreshToken}` | `authService.refresh` | `{accessToken, refreshToken}` | ✅ MATCH |
| `apiClient.auth.me` | GET | `/api/auth/me` | — | `req.user` | `{user: AuthUser}` | ✅ MATCH |
| `apiClient.auth.logout` | POST | `/api/auth/logout` | `{refreshToken?}` | `authService.logout` | `{success: true}` | ✅ MATCH |
| `apiClient.auth.changePassword` | POST | `/api/auth/change-password` | `{currentPassword, newPassword}` | `authService.changePassword` | `{success: true}` | ✅ MATCH |
| NO UI | POST | `/api/auth/forgot-password` | `{email}` | `passwordResetService` | `{token}` dev / `{message}` prod | ⚠️ NO FRONTEND |
| NO UI | POST | `/api/auth/reset-password` | `{token, newPassword}` | `passwordResetService` | `{success: true}` | ⚠️ NO FRONTEND |

### Projects

| Frontend Function | Method | Endpoint | Request | Backend Handler | Response | Status |
|---|---|---|---|---|---|---|
| `window.api.projects.getAll()` | GET | `/api/projects/` | — | `projectService.listProjects(user.projectIds)` | `Project[]` | ✅ MATCH (IPC wraps) |
| `window.api.projects.create(p)` | POST | `/api/projects/` | `Project` | `projectService.createProject(body)` | `Project` | ✅ MATCH |
| `window.api.projects.update(id, p)` | PATCH | `/api/projects/:id` | `Partial<Project>` | `projectService.updateProject(id, body)` | `Project` | ✅ MATCH |
| `window.api.projects.delete(id)` | DELETE | `/api/projects/:id` | — | `projectService.deleteProject(id)` | `{success: true}` | ✅ MATCH |
| `window.api.projects.getDashboardStats(4 params)` | GET | `/api/projects/stats/dashboard` | — | `projectService.getDashboardStats(user.projectIds)` | `{projects, units, ...}` | ❌ BROKEN — param mismatch |
| `window.api.projects.getSectorPaymentConfigs(id)` | GET | `/api/projects/:id/sector-configs` | — | `projectService.getSectorConfigs(id)` | `SectorConfig[]` | ✅ MATCH |
| `window.api.projects.saveSectorPaymentConfigs(id, configs)` | PUT | `/api/projects/:id/sector-configs` | `configs[]` | `projectService.saveSectorConfigs(id, configs)` | void | ✅ MATCH |
| `window.api.projects.getChargesConfig(id)` | GET | `/api/projects/:id/charges-config` | — | `projectService.getChargesConfig(id)` | `ChargesConfig` | ✅ MATCH |
| `window.api.projects.saveChargesConfig(c)` | PUT | `/api/projects/:id/charges-config` | `ChargesConfig` | `projectService.saveChargesConfig({...body, projectId})` | `ChargesConfig` | ✅ MATCH |
| `window.api.projects.getSetupSummary(id, fy)` | — | NO ROUTE | — | — | — | ❌ BROKEN — no backend |
| `window.api.projects.getSetupSummaries(fy)` | — | NO ROUTE | — | — | — | ❌ BROKEN — no backend |
| `window.api.projects.importStandardWorkbookProject(p)` | — | NO ROUTE | — | — | — | ❌ BROKEN — IPC-only |

### Units

| Frontend Function | Method | Endpoint | Request | Backend Handler | Response | Status |
|---|---|---|---|---|---|---|
| `window.api.units.getAll()` | GET | `/api/units/` | — | `unitService.listUnits(user.projectIds)` | `Unit[]` | ✅ MATCH |
| `window.api.units.create(u)` | POST | `/api/units/` | `Unit` | `unitService.createUnit(body, user.projectIds)` | `Unit` | ✅ MATCH |
| `window.api.units.update(id, u)` | PATCH | `/api/units/:id` | `Partial<Unit>` | `unitService.updateUnit(id, body, user.projectIds)` | `Unit` | ✅ MATCH |
| `window.api.units.delete(id)` | DELETE | `/api/units/:id` | — | `unitService.deleteUnit(id, user.projectIds)` | void | ✅ MATCH |
| `window.api.units.bulkDelete(ids)` | POST | `/api/units/bulk-delete` | `{ids}` | `unitService.bulkDeleteUnits(ids, user.projectIds)` | void | ✅ MATCH |

### Letters

| Frontend Function | Method | Endpoint | Request | Backend Handler | Response | Status |
|---|---|---|---|---|---|---|
| `window.api.letters.getAll()` | GET | `/api/letters/` | — | `letterService.listLetters(user.projectIds)` | `MaintenanceLetter[]` | ✅ MATCH |
| `window.api.letters.createBatch(p)` | POST | `/api/letters/batch` | `{projectId, unitIds, FY, ...}` | `letterService.createBatchLetters(body, user.projectIds)` | `BatchLetterResult` | ✅ MATCH |
| `window.api.letters.update(id, u)` | PATCH | `/api/letters/:id` | `Partial<MaintenanceLetter>` | `letterService.updateLetter(id, body, user.projectIds)` | `MaintenanceLetter` | ✅ MATCH |
| `window.api.letters.delete(id)` | DELETE | `/api/letters/:id` | — | `letterService.deleteLetter(id, user.projectIds)` | void | ✅ MATCH |
| `window.api.letters.bulkDelete(ids)` | POST | `/api/letters/bulk-delete` | `{ids}` | `letterService.bulkDeleteLetters(ids, user.projectIds)` | void | ✅ MATCH |
| `window.api.letters.getAddOns(id)` | GET | `/api/letters/:id/addons` | — | `letterService.getLetterAddOns(id, user.projectIds)` | `AddOn[]` | ✅ MATCH |
| `window.api.letters.addAddOn(p)` | POST | `/api/letters/addons` | `{unit_id, financial_year, addon_name, addon_amount}` | `letterService.addLetterAddOn(body, user.projectIds)` | `AddOn` | 🟡 PARTIAL — param names differ |
| `window.api.letters.deleteAddOn(id)` | DELETE | `/api/letters/addons/:id` | — | `letterService.deleteAddOn(id, user.projectIds)` | void | ✅ MATCH |
| `window.api.letters.generatePdf(id)` | — | NO ROUTE | — | — | — | ❌ BROKEN — IPC-only (Electron PDF) |
| `window.api.detailedLetters.generateLetter(p, u, fy)` | — | NO ROUTE | — | — | — | ❌ BROKEN — IPC-only |
| `window.api.detailedLetters.generatePdf(p, u, fy)` | — | NO ROUTE | — | — | — | ❌ BROKEN — IPC-only |

### Rates / Slabs

| Frontend Function | Method | Endpoint | Request | Backend Handler | Response | Status |
|---|---|---|---|---|---|---|
| `window.api.rates.getAll()` | GET | `/api/rates/` | — | `rateService.listRates(user.projectIds)` | `MaintenanceRate[]` | ✅ MATCH |
| `window.api.rates.create(r)` | POST | `/api/rates/` | `MaintenanceRate` | `rateService.createRate(body, user.projectIds)` | `MaintenanceRate` | ✅ MATCH |
| `window.api.rates.update(id, r)` | PATCH | `/api/rates/:id` | `Partial<MaintenanceRate>` | `rateService.updateRate(id, body, user.projectIds)` | `MaintenanceRate` | ✅ MATCH |
| `window.api.rates.delete(id)` | DELETE | `/api/rates/:id` | — | `rateService.deleteRate(id, user.projectIds)` | void | ✅ MATCH |
| `window.api.rates.getSlabs(rateId)` | GET | `/api/rates/:rateId/slabs` | — | `rateService.listSlabs(rateId)` | `MaintenanceSlab[]` | ✅ MATCH |
| `window.api.rates.addSlab(s)` | POST | `/api/rates/:rateId/slabs` | `MaintenanceSlab` | `rateService.addSlab(rateId, body)` | `MaintenanceSlab` | ✅ MATCH |
| `window.api.rates.updateSlab(id, s)` | PATCH | `/api/rates/slabs/:id` | `Partial<MaintenanceSlab>` | `rateService.updateSlab(id, body)` | `MaintenanceSlab` | ✅ MATCH |
| `window.api.rates.deleteSlab(id)` | DELETE | `/api/rates/slabs/:id` | — | `rateService.deleteSlab(id)` | void | ✅ MATCH |

### Payments

| Frontend Function | Method | Endpoint | Request | Backend Handler | Response | Status |
|---|---|---|---|---|---|---|
| `window.api.payments.getAll()` | GET | `/api/payments/` | — | `paymentService.listPayments(user.projectIds)` | `Payment[]` | ✅ MATCH |
| `window.api.payments.create(p)` | POST | `/api/payments/` | `Payment` | `paymentService.createPayment(body, user.projectIds)` | `Payment` | ✅ MATCH |
| `window.api.payments.update(id, p)` | PATCH | `/api/payments/:id` | `Partial<Payment>` | `paymentService.updatePayment(id, body, user.projectIds)` | `Payment` | ✅ MATCH |
| `window.api.payments.delete(id)` | DELETE | `/api/payments/:id` | — | `paymentService.deletePayment(id, user.projectIds)` | void | ✅ MATCH |
| `window.api.batch.createPayments(payments[])` | — | NO BATCH ROUTE | — | — | — | ❌ BROKEN — backend has no batch create |
| `window.api.batch.deletePayments(ids[])` | POST | `/api/payments/bulk-delete` | `{ids}` | `paymentService.bulkDeletePayments(ids, user.projectIds)` | void | ✅ MATCH |
| `window.api.payments.generateReceiptPdf(id)` | — | NO ROUTE | — | — | — | ❌ BROKEN — IPC-only |

### Payment Links (Phase 2 — NO UI exists)

| Frontend Function | Method | Endpoint | Backend Handler | Status |
|---|---|---|---|---|
| NO UI | POST | `/api/payment-links/` | `paymentLinkService + razorpayGateway` | ⚠️ NO FRONTEND |
| NO UI | GET | `/api/payment-links/:token` (public) | `paymentLinkService.getPaymentLinkByToken` | ⚠️ NO FRONTEND |
| NO UI | POST | `/api/payment-links/:token/order` (public) | Razorpay order creation | ⚠️ NO FRONTEND |
| NO UI | POST | `/api/payment-links/:token/verify` (public) | Razorpay signature verify | ⚠️ NO FRONTEND |
| NO UI | GET | `/api/payment-links/` | `paymentLinkService.listPaymentLinks` | ⚠️ NO FRONTEND |
| NO UI | DELETE | `/api/payment-links/:id` | `paymentLinkService.cancelPaymentLink` | ⚠️ NO FRONTEND |

### WhatsApp (Phase 2 — NO UI exists)

| Frontend Function | Method | Endpoint | Backend Handler | Status |
|---|---|---|---|---|
| NO UI | POST | `/api/whatsapp/letter` | `whatsappService.sendMaintenanceLetter` | ⚠️ NO FRONTEND |
| NO UI | POST | `/api/whatsapp/payment-link` | `whatsappService.sendPaymentLink` | ⚠️ NO FRONTEND |
| NO UI | POST | `/api/whatsapp/receipt` | `whatsappService.sendReceipt` | ⚠️ NO FRONTEND |
| NO UI | GET | `/api/whatsapp/logs` | direct Prisma | ⚠️ NO FRONTEND |

### Webhooks (Phase 2 — Public, no auth)

| Frontend | Method | Endpoint | Backend Handler | Status |
|---|---|---|---|---|
| NO UI | POST | `/api/webhooks/razorpay` | `webhookService.handleRazorpayWebhook` | ✅ Correct (public) |

### Backup

| Frontend Function | Method | Endpoint | Backend Handler | Status |
|---|---|---|---|---|
| `window.api.backup.createBackup()` | — | IPC ONLY | — | ❌ BROKEN for cloud |
| `window.api.backup.exportBackup(path)` | — | IPC ONLY | — | ❌ BROKEN for cloud |
| `window.api.backup.restoreBackup(path)` | — | IPC ONLY | — | ❌ BROKEN for cloud |
| `window.api.backup.listBackups()` | — | IPC ONLY | — | ❌ BROKEN for cloud |
| `window.api.backup.getConfig()` | — | IPC ONLY | — | ❌ BROKEN for cloud |
| NO UI | POST | `/api/backups/` | `backupService.createCloudBackup` | ⚠️ NO FRONTEND |
| NO UI | GET | `/api/backups/` | `backupService.listBackups` | ⚠️ NO FRONTEND |
| NO UI | POST | `/api/backups/:id/verify` | `backupService.verifyBackup` | ⚠️ NO FRONTEND |

### Reports

| Frontend Function | Method | Endpoint | Backend Handler | Status |
|---|---|---|---|---|
| `window.api.reports.getFinancialSummary(projectId, filters)` | GET | `/api/reports/financial` | `reportService.getFinancialReport` | 🟡 PARTIAL — filters shape differs |
| `window.api.reports.getAvailableFinancialYears(projectId)` | GET | `/api/reports/financial-years` | `reportService.getAvailableFinancialYears` | ✅ MATCH |
| `window.api.reports.exportFinancialReportExcel(p)` | — | NO ROUTE | — | ❌ BROKEN — IPC-only |

### Settings

| Frontend Function | Method | Endpoint | Backend Handler | Status |
|---|---|---|---|---|
| `window.api.settings.getAll()` | GET | `/api/settings/` | `prisma.setting.findMany()` | ✅ MATCH |
| `window.api.settings.update(key, value)` | PUT | `/api/settings/:key` | `prisma.setting.upsert()` | ✅ MATCH |
| `window.api.settings.delete(key)` | DELETE | `/api/settings/:key` | `prisma.setting.delete()` | ✅ MATCH |

---

## 4. AUTHENTICATION UI

| Check | Status | Detail |
|-------|--------|--------|
| Login page | ✅ | `Login.tsx` — email/password form, cloud mode uses `apiClient.auth.login`, offline bypasses |
| Logout | ✅ | `AuthContext.logout()` → `apiClient.auth.logout` + `clearTokens()` |
| Session handling | ✅ | JWT in localStorage, `tryRefresh()` on 401, `refreshPromise` mutex |
| Token refresh | ✅ | Auto-refresh on 401 in `httpFetch` (line 88-100), `tryRefresh` with dedup |
| Expired session | ✅ | 401 → `clearTokens()` + redirect to login |
| Invalid credentials | ✅ | Error from backend rendered in `Alert` component |
| Password change | ⚠️ | `apiClient.auth.changePassword` exists but NO UI page for it |
| Password reset | ⚠️ | Backend routes exist (`forgot-password`, `reset-password`) but NO UI |
| Reset token handling | ⚠️ | Backend validates token, no UI to enter token |
| Unauthorized screen | ✅ | `ProtectedRoute` redirects to `/login` |
| Loading state | ✅ | `Spin` shown during `isLoading` |
| 401 handling | ✅ | `httpFetch` catches 401 → tries refresh → fails → `clearTokens()` |
| 403 handling | ⚠️ | Backend returns 403, frontend error message shows it, but no dedicated 403 page |
| 500 handling | ✅ | `httpFetch` throws generic error, pages catch via `useAsyncOperation` |
| Network failure | ✅ | `fetch` throws, caught by error handler |

---

## 5. RBAC UI CONTRACT

### Backend permissions (28 total)
```
dashboard:read
projects:read, projects:write, projects:delete
units:read, units:write, units:delete
billing:read, billing:write
payments:read, payments:write, payments:delete
letters:read, letters:write, letters:delete
reports:read
users:read, users:write, users:delete
settings:read, settings:write
backup:read, backup:write
whatsapp:read, whatsapp:write
```

### Frontend permission usage

| Area | Frontend Enforcement | Backend Enforcement | Gap |
|------|---------------------|-------------------|-----|
| Navigation (sidebar) | ❌ NONE — all 7 items always visible | N/A | P1 — viewers see settings/users |
| Page routes | ❌ NONE — no `permission` prop on any `<ProtectedRoute>` | ✅ `requirePermission` on every route | P1 — viewers can navigate to restricted pages |
| Button visibility | ❌ NONE — all buttons visible to all users | ✅ `requirePermission` rejects | P2 — bad UX (click → 403 error) |
| Data filtering | ❌ NONE — pages show all data | ✅ `user.projectIds` scoping in service layer | P2 — viewer sees all projects |

### Roles vs. what UI should hide

| Role | Should NOT see | Currently sees |
|------|---------------|---------------|
| `viewer` | Settings, User Management, Create/Edit/Delete buttons | EVERYTHING |
| `billing_staff` | Reports, Settings, Users | EVERYTHING |
| `accountant` | Users, Settings | EVERYTHING |
| `manager` | Users | EVERYTHING |
| `administrator` | — | EVERYTHING (correct) |
| `super_admin` | — | EVERYTHING (correct) |

---

## 6. SOCIETY / PROJECT SELECTION

| Check | Status | Detail |
|-------|--------|--------|
| Project selector | ❌ per-page | Each page loads projects independently, no global selector |
| Project switching | ⚠️ inconsistent | Dashboard, Billing, Reports have filters; Projects/Units don't filter by project |
| Project ID propagation | ❌ BROKEN in cloud | IPC passes projectId directly; cloud API would need query param |
| Backend project scoping | ✅ | `user.projectIds` enforced in every service method |
| `requireProjectAccess` middleware | ⚠️ DEAD CODE | Defined at `middleware/projectAccess.ts:9` but NEVER USED by any route |
| Cross-society access | ✅ blocked by backend | Service methods throw 403 if projectId not in user.projectIds |

---

## 7. DASHBOARD CONTRACT

### Dashboard stats IPC → Backend mismatch

Frontend calls:
```ts
window.api.projects.getDashboardStats(selectedProject, selectedFY, selectedUnitType, selectedStatus)
// IPC: 'get-dashboard-stats' with 4 params
```

Backend API:
```ts
GET /api/projects/stats/dashboard
// projectService.getDashboardStats(projectIds) — accepts ONLY projectIds
```

**Mismatches:**
1. Frontend sends 4 params; backend ignores all except projectIds
2. `selectedFY` — backend doesn't filter letters by FY
3. `selectedUnitType` — backend doesn't filter by unit type
4. `selectedStatus` — backend doesn't filter by unit status

**Impact:** Dashboard shows wrong/aggregate stats regardless of filters.

### Dashboard cards — data source verification

| Card | UI Field | API | Backend Calculation | Status |
|------|----------|-----|-------------------|--------|
| Projects | `stats.projects` | `getDashboardStats` | `prisma.project.count()` | ✅ |
| Units | `stats.units` | `getDashboardStats` | `prisma.unit.count()` | ✅ |
| Defaulter Units | `stats.pendingUnits` | `getDashboardStats` | `letters.filter(!isPaid).length` | 🟡 No FY filter |
| Total Balance Due | `stats.totalOutstanding` | `getDashboardStats` | `totalBilled - totalCollected` | 🟡 No FY filter |
| Collected This FY | `stats.collectedThisYear` | `getDashboardStats` | `totalCollected` (all time!) | ❌ Misleading — not FY-scoped |

---

## 8-12. BILLING / DISCOUNT / LETTERS / PAYMENTS / RECEIPTS

### Billing calculation

| Check | Status | Detail |
|-------|--------|--------|
| Frontend sends batch params | ✅ | `{projectId, unitIds, FY, letterDate, dueDate, addOns}` |
| Backend recalculates amounts | ✅ | `letterService.createBatchLetters` recalculates base, GST, arrears, discount, addOns |
| Frontend trusts backend response | ✅ | UI displays `letter.final_amount` from response |
| PDF generation | ❌ BROKEN in cloud | `window.api.letters.generatePdf(id)` is IPC-only (uses `puppeteer`/`html-pdf` locally) |
| `DetailedMaintenanceLetterModal` | ❌ BROKEN in cloud | Uses `window.api.detailedLetters.*` — no backend API |

### Discount

| Check | Status | Detail |
|-------|--------|--------|
| Backend recalculates on payment link open | ✅ | `paymentLinkService.calculatePayableAmount` checks discount expiry |
| UI displays backend-returned amount | ✅ | Payment link page would use backend response |
| April discount → July full amount | ✅ | Backend adds back expired discount in `calculatePayableAmount` |

### Payment flow

| Check | Status | Detail |
|-------|--------|--------|
| Manual payment create | ✅ | Frontend sends to `POST /api/payments/`, backend creates + receipt |
| Batch payment create | ❌ BROKEN | Frontend `batch.createPayments()` has no backend batch route |
| Receipt auto-created | ✅ | Backend `ensureReceipt()` creates receipt snapshot |
| Receipt PDF | ❌ BROKEN in cloud | `generateReceiptPdf` is IPC-only |
| Payment status from backend | ✅ | Backend sets `paymentStatus` based on `recalcLetterState` |

---

## 13-16. WHATSAPP / BACKUP / REPORTS / EXCEL

### WhatsApp

| Check | Status | Detail |
|-------|--------|--------|
| Backend API exists | ✅ | 4 authenticated routes + 2 public webhook routes |
| Frontend UI | ❌ MISSING | No WhatsApp buttons/actions in any page |
| Loading/success/failure states | ❌ N/A | No UI to show states |

### Backup

| Check | Status | Detail |
|-------|--------|--------|
| Backend cloud backup API | ✅ | `POST/GET /api/backups/` |
| Frontend backup UI | ❌ IPC-ONLY | `Settings.tsx` uses `window.api.backup.*` — local SQLite backup, NOT cloud |
| Cloud backup UI | ❌ MISSING | No UI to trigger `POST /api/backups/` |
| Scheduled backup (Vercel Cron) | ⚠️ | Documented but not in `vercel.json` |

### Reports

| Check | Status | Detail |
|-------|--------|--------|
| Financial report API | ✅ | `GET /api/reports/financial` |
| Frontend → Backend contract | 🟡 PARTIAL | Frontend sends `filters` as object; backend reads individual query params |
| Excel export | ❌ BROKEN in cloud | `exportFinancialReportExcel` is IPC-only (uses Electron dialog) |
| Financial years API | ✅ | `GET /api/reports/financial-years` matches |

---

## 17-20. ELECTRON ↔ API ↔ IPC / WEB / LOADING / VALIDATION

### Electron ↔ API ↔ IPC

| Operation | Cloud Mode (HTTP) | Offline Mode (IPC) | Status |
|-----------|-------------------|-------------------|--------|
| Auth (login/logout/me) | ✅ apiClient | ✅ bypass | ✅ |
| Projects CRUD | ❌ NO HTTP adapter | ✅ IPC | P0 |
| Units CRUD | ❌ NO HTTP adapter | ✅ IPC | P0 |
| Letters CRUD | ❌ NO HTTP adapter | ✅ IPC | P0 |
| Rates CRUD | ❌ NO HTTP adapter | ✅ IPC | P0 |
| Payments CRUD | ❌ NO HTTP adapter | ✅ IPC | P0 |
| Reports | ❌ NO HTTP adapter | ✅ IPC | P0 |
| Settings | ❌ NO HTTP adapter | ✅ IPC | P0 |
| PDF generation | ❌ NOT POSSIBLE in browser | ✅ IPC (puppeteer) | P1 |
| Excel import/export | ❌ NOT POSSIBLE in browser | ✅ IPC (electron dialog) | P1 |
| File dialogs | ❌ NOT POSSIBLE in browser | ✅ IPC | P1 |
| Backup (local) | ❌ NOT POSSIBLE in browser | ✅ IPC | P1 |
| Cloud backup | ⚠️ Backend API exists, no UI | ✅ IPC | P1 |
| Payment links | ⚠️ Backend API exists, no UI | ❌ IPC | P1 |
| WhatsApp | ⚠️ Backend API exists, no UI | ❌ IPC | P1 |

### Web Mode

| Check | Status | Detail |
|-------|--------|--------|
| Routing | ✅ | HashRouter works in browser |
| Page refresh | ✅ | HashRouter preserves state |
| Authentication | ✅ | `apiClient.auth.*` works via HTTP |
| API URL | ✅ | `VITE_API_URL` env var or localStorage |
| CORS | ✅ | Backend sets `CORS_ORIGIN` env var |
| Assets | ✅ | Vite builds to `dist/` |
| PDF | ❌ | No browser PDF generation (needs backend service) |
| Downloads | ❌ | No file download mechanism (Electron shell) |
| File handling | ❌ | `window.api.dialog.*` undefined in browser |

### Loading / Error / Empty States

| Page | Loading | Empty | Error | Network | 401 | 403 | 500 |
|------|---------|-------|-------|---------|-----|-----|-----|
| Login | ✅ Button spinner | N/A | ✅ Alert | ✅ catch | N/A | N/A | ✅ |
| Dashboard | ✅ Skeleton | ⚠️ Shows zeros | ✅ useAsyncOperation | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |
| Projects | ✅ Table loading | ⚠️ Ant Design default | ✅ useAsyncOperation | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |
| Units | ✅ Table loading | ⚠️ Ant Design default | ✅ useAsyncOperation | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |
| Billing | ✅ Table loading | ⚠️ Ant Design default | ✅ useAsyncOperation | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |
| Payments | ✅ Table loading | ⚠️ Ant Design default | ✅ useAsyncOperation | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |
| Reports | ✅ Skeleton | ⚠️ Ant Design default | ✅ useAsyncOperation | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |
| Settings | ✅ Diagnostics loading | ✅ "No backups" | ✅ catch | ✅ | ✅ redirect | ⚠️ redirect to / | ✅ |

### Form Validation

| Area | Frontend Validation | Backend Validation | Match? |
|------|--------------------|--------------------|--------|
| Login email | `type: 'email'` Ant Design | `z.string().email()` | ✅ |
| Login password | `required: true` | `z.string().min(1)` | ✅ |
| New password | Ant Design required | `z.string().min(8)` | ✅ |
| User create email | N/A (no user management UI) | `z.string().email()` | N/A |
| Project name | Ant Design required | Manual check in service | ✅ |
| Unit fields | EntityFormModal | Service-level checks | ✅ |
| Payment amount | N/A (manual input) | `amount > 0` check | ✅ |

---

## 21. UI/UX REGRESSION AUDIT

### Phase 1 features still working (Electron offline mode)

| Feature | Status | Detail |
|---------|--------|--------|
| All CRUD operations | ✅ | IPC handlers unchanged |
| PDF generation | ✅ | Still local puppeteer |
| Excel import | ✅ | Still local ExcelJS |
| Excel export | ✅ | Still local |
| Database repair | ✅ | Still local SQLite |
| Local backup/restore | ✅ | Still local |
| Auto-backup | ✅ | Still local |
| File dialogs | ✅ | Still Electron |
| Shell operations | ✅ | Still Electron |
| Dry-run preview | ✅ | Still local |

### New Phase 2 additions

| Feature | Frontend | Backend | Connected? |
|---------|----------|---------|-----------|
| Cloud login | ✅ | ✅ | ✅ |
| JWT auth | ✅ | ✅ | ✅ |
| RBAC (backend) | N/A | ✅ | ✅ |
| RBAC (frontend) | ❌ NO UI | N/A | ❌ |
| Society isolation (backend) | N/A | ✅ | ✅ |
| Society isolation (frontend) | ❌ NO UI | N/A | ❌ |
| Payment gateway | N/A | ✅ | ⚠️ No UI |
| Payment links | N/A | ✅ | ⚠️ No UI |
| WhatsApp | N/A | ✅ | ⚠️ No UI |
| Cloud backup | N/A | ✅ | ⚠️ No UI |
| Cloud storage (R2) | N/A | ✅ | ⚠️ No UI integration |

---

## 22. TYPE CONTRACT

| Type | Frontend (`preload/types.ts`) | Backend (Prisma) | Match? |
|------|------------------------------|-------------------|--------|
| `Project.id` | `number?` | `Int @id` | ✅ |
| `Project.name` | `string` | `String` | ✅ |
| `Project.project_code` | `string?` | `String? @unique` | ✅ |
| `Unit.area_sqft` | `number` | `Decimal(12,2)` | 🟡 number vs Decimal |
| `Unit.unit_type` | `string?` | `String default("Bungalow")` | ✅ |
| `Unit.status` | `string?` ("Active"/"Inactive") | `String default("Sold")` ("Sold"/"Unsold"/"Vacant") | ❌ MISMATCH |
| `MaintenanceLetter.base_amount` | `number` | `Decimal(12,2)` | 🟡 number vs Decimal |
| `MaintenanceLetter.final_amount` | `number` | `Decimal(12,2)` | 🟡 number vs Decimal |
| `Payment.payment_amount` | `number` | `Decimal(12,2)` | 🟡 number vs Decimal |
| `Payment.payment_status` | `string?` | `String default("Received")` | ✅ |
| `Payment.financial_year` | `string?` | `String` (on Payment model) | ✅ |
| `AddOn.id` | `number` | `Int @id` | ✅ |
| `AddOn.unit_id` | NOT in schema | N/A | ❌ Frontend expects, DB doesn't have |
| `AddOn.financial_year` | NOT in schema | N/A | ❌ Frontend expects, DB doesn't have |
| `User.id` | `string` (in AuthUser) | `String @id @default(cuid())` | ✅ |
| `AuthUser.permissions` | `string[]` | Resolved via role → permission | ✅ |
| `AuthUser.projectIds` | `number[] \| null` | Resolved via UserProjectAccess | ✅ |

---

## 23. MONEY / DATE CONTRACT

### Money handling

| Layer | Representation | Risk |
|-------|---------------|------|
| Prisma schema | `Decimal(12,2)` | ✅ No floating point |
| Backend service | `Number()` conversion for calculations | 🟡 Precision loss on very large amounts |
| Backend `normalizeMoney()` | Rounds to whole rupees | ✅ Explicit rounding |
| Frontend types | `number` | 🟡 JS number precision (safe up to ~₹9 quadrillion) |
| Frontend display | `toLocaleString` with 2 decimals | ✅ |

### Date handling

| Date | Frontend | Backend | Match? |
|------|----------|---------|--------|
| `due_date` | `string` (YYYY-MM-DD) | `DateTime @db.Date` | ✅ Backend converts |
| `payment_date` | `string` (YYYY-MM-DD) | `DateTime @db.Date` | ✅ Backend converts |
| `generated_date` | `string` | `DateTime @default(now())` | ✅ |
| `financial_year` | `string` ("2025-26") | `String` | ✅ |
| `discount_expiry` | Not explicit — derived from `dueDate` + slab | Slab `dueDate` field | ✅ |

---

## 24. SECURITY CONTRACT

| Check | Frontend | Backend | Status |
|-------|----------|---------|--------|
| No secrets in frontend | ✅ — no R2/WhatsApp/Razorpay secrets in renderer | N/A | ✅ |
| Token storage | localStorage (accepted risk) | N/A | ⚠️ Accepted risk |
| CORS | N/A | `CORS_ORIGIN` env var, `credentials: true` | ✅ |
| CSP | `connect-src 'self' https: http://localhost:*` | N/A | ✅ |
| Helmet | N/A | `helmet()` middleware | ✅ |
| Rate limiting | N/A | 10/15min auth, 100/15min general | ✅ |
| Webhook security | N/A | HMAC-SHA256, fail-closed, idempotent | ✅ |
| Auth bypass in offline | `ProtectedRoute` bypasses when `!isCloudMode()` | N/A | ✅ Intentional |

---

## 25. UI FEATURE MATRIX

| Feature | UI Exists | API Exists | Connected | Auth | Permission | Error State | Tested |
|---------|-----------|------------|-----------|------|------------|-------------|--------|
| Login (cloud) | ✅ | ✅ | ✅ | N/A | N/A | ✅ | ✅ typecheck |
| Login (offline) | ✅ | IPC | ✅ | N/A | N/A | N/A | ✅ typecheck |
| Dashboard stats | ✅ | IPC + partial API | ❌ | ✅ | ❌ | ✅ | ❌ param mismatch |
| Projects CRUD | ✅ | IPC + API | ❌ no HTTP | ✅ | ✅ backend | ✅ | ❌ |
| Units CRUD | ✅ | IPC + API | ❌ no HTTP | ✅ | ✅ backend | ✅ | ❌ |
| Rates CRUD | ✅ | IPC + API | ❌ no HTTP | ✅ | ✅ backend | ✅ | ❌ |
| Letters batch | ✅ | IPC + API | ❌ no HTTP | ✅ | ✅ backend | ✅ | ❌ |
| Letters PDF | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Detailed letter modal | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Payments CRUD | ✅ | IPC + API | ❌ no HTTP | ✅ | ✅ backend | ✅ | ❌ |
| Batch payments | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Receipt PDF | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Financial report | ✅ | IPC + API | 🟡 partial | ✅ | ✅ backend | ✅ | ❌ |
| Excel export | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Settings CRUD | ✅ | IPC + API | ❌ no HTTP | ✅ | ✅ backend | ✅ | ❌ |
| DB export/import | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| DB repair | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Local backup | ✅ | IPC only | ❌ no API | N/A | N/A | ✅ | ❌ |
| Cloud backup | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |
| Payment gateway | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |
| Payment links | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |
| WhatsApp send | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |
| RBAC UI | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |
| Society selector | ❌ per-page | Partial | ❌ no global | N/A | N/A | N/A | N/A |
| Password change | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |
| Password reset | ❌ | API exists | ❌ no UI | N/A | N/A | N/A | N/A |

---

## 26. BROKEN CONTRACTS — PRIORITIZED

### P0 — Production Blockers

| # | Feature | Frontend File | Backend File | Problem | Impact | Fix Required |
|---|---------|---------------|-------------|---------|--------|-------------|
| 1 | **ALL pages use IPC** | ALL 7 pages | ALL routes | `window.api.*` undefined in browser. `apiClient` only covers auth. | Cloud mode: 100% page failure | Add HTTP adapters to `apiClient` for all 6 CRUD domains, OR create an `apiBridge.ts` that maps `window.api.*` calls to `apiClient.*` when in cloud mode |
| 2 | **Dashboard param mismatch** | `Dashboard.tsx:106` | `projectService.getDashboardStats` | Frontend sends 4 params (project, FY, type, status); backend only accepts `projectIds` | Dashboard shows wrong stats | Extend `getDashboardStats` to accept FY/type/status filters, OR remove filters from frontend |
| 3 | **No PDF in cloud** | `Billing.tsx:1036`, `Payments.tsx:926` | No API route | `generatePdf`/`generateReceiptPdf` are IPC-only (local puppeteer) | Can't generate PDFs in cloud mode | Add `POST /api/letters/:id/pdf` and `POST /api/payments/:id/receipt-pdf` backend routes using cloud storage |
| 4 | **No batch payment create** | `Payments.tsx:727` | No batch route | `batch.createPayments` has no backend equivalent | Bulk payment recording fails | Add `POST /api/payments/batch` route |

### P1 — Must Fix Before UAT

| # | Feature | Frontend File | Backend File | Problem | Impact | Fix Required |
|---|---------|---------------|-------------|---------|--------|-------------|
| 5 | **No RBAC in UI** | `Layout.tsx:104` | `rbac.ts` | Menu items hardcoded, no `hasPermission` filtering | Viewers see all pages | Filter menu items by `user.permissions` |
| 6 | **No permission on routes** | `App.tsx:103-118` | `rbac.ts` | `<ProtectedRoute>` never receives `permission` prop | All users can navigate to all routes | Add `permission` prop to each `<Route>` |
| 7 | **No global society selector** | `Layout.tsx` | `projectAccess.ts` | Each page loads projects independently | Inconsistent project context | Add global project selector to Layout, store in context |
| 8 | **`requireProjectAccess` dead code** | N/A | `middleware/projectAccess.ts:9` | Middleware defined but never used | Inline checks in services are inconsistent | Either use the middleware OR remove it |
| 9 | **Unit status mismatch** | `preload/types.ts:59` | `schema.prisma:73` | Frontend: "Active"/"Inactive"; DB: "Sold"/"Unsold"/"Vacant" | Filter mismatch, wrong data display | Align frontend type with DB values |
| 10 | **AddOn type mismatch** | `preload/types.ts:343-349` | `schema.prisma:211-221` | Frontend `LetterAddOn` has `unit_id`/`financial_year`; DB `AddOn` only has `letterId` | Frontend expects fields that don't exist | Add `unit_id`/`financial_year` to frontend type OR remove from display |
| 11 | **No setup summary in backend** | `Projects.tsx:225` | No route | `getSetupSummary`/`getSetupSummaries` — no backend equivalent | Projects page fails in cloud | Add backend route or refactor frontend |
| 12 | **No detailed letter API** | `DetailedMaintenanceLetterModal.tsx` | No route | `detailedLetters.generateLetter/Pdf` — IPC-only | Detailed letter modal fails in cloud | Add backend route or disable in cloud mode |

### P2 — Should Fix Before Release

| # | Feature | Frontend File | Backend File | Problem | Impact | Fix Required |
|---|---------|---------------|-------------|---------|--------|-------------|
| 13 | **No password change UI** | N/A | `auth.ts:43` | API exists but no UI | Users can't change passwords | Add settings page section |
| 14 | **No password reset UI** | N/A | `auth.ts:50,59` | API exists but no UI | Forgot password flow broken | Add forgot/reset password pages |
| 15 | **Dashboard "Collected This FY" not FY-scoped** | `Dashboard.tsx:280` | `projectService.getDashboardStats:166` | Backend sums ALL payments, not just current FY | Misleading stat | Add FY filter to query |
| 16 | **Reports filter shape partial** | `Reports.tsx:253` | `reportService.ts:3` | Frontend sends `filters` object; backend reads individual query params | May lose filter data | Standardize filter contract |
| 17 | **No cloud backup UI** | `Settings.tsx` | `backup.ts` | Settings uses IPC backup; cloud backup API has no UI | Can't trigger cloud backup from UI | Add cloud backup section to Settings |
| 18 | **No WhatsApp UI** | N/A | `whatsapp.ts` | Backend API ready but no buttons in Billing/Payments | Can't send WhatsApp messages | Add WhatsApp buttons to letter/payment rows |

### P3 — Future Improvement

| # | Feature | Problem | Fix |
|---|---------|---------|-----|
| 19 | No Excel export in cloud | `exportFinancialReportExcel` is IPC-only | Backend generates Excel, returns as download |
| 20 | No DB export/import in cloud | `backup.*` IPC-only for local SQLite | Cloud backup replaces this |
| 21 | No `dryRun` in cloud | IPC-only preview | Backend preview endpoints |
| 22 | No `worker` (batch PDF) in cloud | IPC-only background processing | Backend job queue |
| 23 | No `files.copyAssetFile` in cloud | Electron filesystem access | Cloud storage (R2) |
| 24 | No `shell.showItemInFolder` in cloud | Electron shell | Browser download |
| 25 | No `dialog.saveFile/selectLocalFile` in cloud | Electron dialog | Browser download/upload |

---

## 27. FINAL VERDICT

```
FRONTEND:                    NEEDS FIXES
BACKEND:                     READY (API complete for core features)
FRONTEND ↔ BACKEND CONTRACT: FAIL (IPC-only pages, no HTTP adapter)
UI:                          NEEDS FIXES (no RBAC, no society selector, no Phase 2 features)
AUTH:                        PASS (login/logout/refresh/401 handling works)
RBAC:                        FAIL (backend enforced, frontend has zero enforcement)
PAYMENT:                     PARTIAL (backend ready, no frontend UI, batch create missing)
WHATSAPP:                    PARTIAL (backend ready, no frontend UI)
BACKUP:                      PARTIAL (backend cloud ready, frontend only IPC)
ELECTRON:                    PASS (all Phase 1 features preserved)
WEB:                         FAIL (only auth works; all pages crash without window.api)
DATABASE CONTRACT:           PASS (Prisma schema matches SQLite migration)
PRODUCTION READINESS:        NOT READY
```

### What MUST happen before cloud deployment:

1. **Create `apiBridge.ts`** — a drop-in replacement that maps `window.api.*` calls to `apiClient.*` HTTP calls when in cloud mode. This is the single most critical fix. ~300-400 lines covering all 6 CRUD domains.

2. **Add missing backend routes** — `getSetupSummary`, `getDashboardStats` with filters, `generatePdf` (cloud PDF), batch payment create.

3. **Add RBAC to UI** — Filter Layout menu items by permissions, add `permission` prop to route definitions.

4. **Add global society selector** — Store selected project in context, propagate to all API calls.

5. **Align types** — Fix Unit status values, AddOn type shape.

### What does NOT need changing:
- Backend API structure (routes, services, middleware) — solid
- Prisma schema — correct
- Auth flow — works
- Phase 1 Electron functionality — preserved
- Billing/discount/payment calculation logic — correct

---

> This audit answers: **"Can the current Barkat frontend and backend be connected to the real infrastructure without discovering major contract or UI problems?"**
>
> **Answer: NO.** There are 4 P0 blockers and 8 P1 issues that must be fixed first. The #1 blocker is that all pages use `window.api.*` (IPC) which doesn't exist in browser/cloud mode. A `apiBridge.ts` translation layer is required.
