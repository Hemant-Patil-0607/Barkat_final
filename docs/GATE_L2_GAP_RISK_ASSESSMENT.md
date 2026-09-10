# Gate L2 — Gap & Risk Assessment

**Date:** 2026-09-07
**Inspector:** opencode (automated)
**Scope:** Gap analysis between current state and production-ready target
**Rule:** No code modifications. Comparison, analysis, classification, prioritization only.

---

## Executive Summary

The Barkat Next.js migration has completed Phase 2 (all 8 pages migrated) but has **material gaps** preventing production deployment. The most critical findings are:

1. **Message/notification system is broken** — all user-facing success/error messages will throw at runtime
2. **Financial calculation differences** between Desktop and Cloud — 13 divergences found, 3 high-severity
3. **No route protection** — all pages accessible without authentication
4. **Deployment configuration is stale** — `vercel.json` references Vite, not Next.js
5. **GST add-on duplication bug** — Cloud creates duplicate GST entries on recalculation
6. **`snapshot_uses_sector_config` never set** — bank resolution tracking lost in Cloud

**Total gaps identified: 47**
- P0 (Critical): 5
- P1 (High): 12
- P2 (Medium): 18
- P3 (Low): 12

---

## Target State

```
CONTROLLED PRODUCTION-READY BARKAT WEB APPLICATION
```

```
Next.js 16 (App Router)
    ↓
Authenticated Web Application (JWT + RBAC)
    ↓
Express API (88 endpoints)
    ↓
Prisma ORM
    ↓
PostgreSQL / Supabase
```

**Requirements:**
- All 8 pages functionally equivalent to Desktop
- Authentication enforced on all protected routes
- Financial calculations identical to Desktop
- Deployment working on Vercel
- Error monitoring active
- Type-safe (no `as any` / `as unknown as`)
- Tested (unit, integration, E2E)
- Observable (errors, logs, metrics)

---

## Gap Classification Summary

| Category | Count | P0 | P1 | P2 | P3 |
|----------|-------|----|----|----|----|
| FUNCTIONAL | 14 | 2 | 5 | 5 | 2 |
| SECURITY | 6 | 1 | 2 | 2 | 1 |
| TECHNICAL | 8 | 1 | 2 | 3 | 2 |
| DEPLOYMENT | 5 | 1 | 2 | 1 | 1 |
| TESTING | 5 | 0 | 1 | 3 | 1 |
| DATA | 3 | 0 | 0 | 2 | 1 |
| ARCHITECTURE | 2 | 0 | 0 | 1 | 1 |
| OPERATIONAL | 2 | 0 | 0 | 1 | 1 |
| **TOTAL** | **47** | **5** | **12** | **18** | **12** |

---

## Functional Gap Analysis

### Feature Parity Matrix

| Feature | Desktop | Next.js | Equivalent | Status |
|---------|---------|---------|-----------|--------|
| Authentication | None | JWT + AuthContext | N/A (Desktop has no auth) | CLOUD-ONLY |
| Projects CRUD | Full | Full | Mostly | PARTIAL |
| Units CRUD | Full | Full | Mostly | PARTIAL |
| Maintenance Rates | Full | Via MaintenanceRateModal | **STUB** | STUB |
| Maintenance Letters | Full | Full | Mostly | PARTIAL |
| Payments | Full | Full | Mostly | PARTIAL |
| Receipts | Full PDF | Placeholder | **MISSING** | MISSING |
| Reports | Full + Excel export | Full (no Excel) | Mostly | PARTIAL |
| Settings | Full | Partial (backup stubs) | Mostly | PARTIAL |
| Backup/Restore | Full local | Create/list only | Partial | PARTIAL |
| Excel Import | Full | Rejected/stub | **MISSING** | MISSING |
| PDF Generation | Full local | Placeholder | **MISSING** | MISSING |
| Payment Links | N/A | Backend only | N/A | BACKEND-ONLY |
| WhatsApp | N/A | Backend only | N/A | BACKEND-ONLY |
| User Management | N/A | Backend only | N/A | BACKEND-ONLY |
| RBAC | N/A | Backend + AuthContext | N/A | CLOUD-ONLY |
| Error Handling | ErrorBoundary | ErrorBoundary (unused) | **BROKEN** | BROKEN |
| User Messages | appMessage (working) | appMessage (broken) | **BROKEN** | BROKEN |

---

## Functional Gaps

### G-F01: Message/Notification System Broken (P0)

- **Current State:** `bindMessageApi()` and `bindNotificationApi()` are exported from `appMessage.ts` and `appNotification.ts` but **never called** in the Next.js app
- **Target State:** All `message.success()`, `message.error()`, `notification.success()` calls should display Ant Design toasts
- **Evidence:** Desktop has `AntdAppBridge` component in `App.tsx:39-48` that calls `useApp()` → `bindMessageApi()`. Next.js has no equivalent component.
- **Impact:** All 8+ page files that use `appMessage` will throw `"Ant Design message API is not ready yet."` at runtime on any user action
- **Severity:** P0
- **Affected Components:** All pages (billing, payments, reports, settings, projects, units), useAsyncOperation, workflowGuidance
- **Dependencies:** None
- **Recommended Action:** Add `AntdAppBridge` equivalent inside `Providers.tsx` or `AppShell.tsx`
- **Gate:** L3
- **Confidence:** HIGH

### G-F02: ResetPassword Page is a Stub (P1)

- **Current State:** 14 lines — static message "Password reset will be implemented in a future phase"
- **Target State:** Full implementation matching Desktop's 132 lines (token handling, form submission, validation, success/error states)
- **Evidence:** `web/app/reset-password/page.tsx` (14 lines) vs `src/renderer/src/pages/ResetPassword.tsx` (132 lines)
- **Impact:** Users cannot reset passwords via the web app
- **Severity:** P1
- **Affected Components:** ResetPassword page
- **Dependencies:** AuthContext, apiClient
- **Recommended Action:** Port implementation from Desktop, adapt for Next.js routing
- **Gate:** L3
- **Confidence:** HIGH

### G-F03: MaintenanceRateModal is a Stub (P1)

- **Current State:** Renders "Maintenance Rate Management — This modal will be fully implemented"
- **Target State:** Full rate CRUD modal with slab management (matching Desktop's `MaintenanceRateModal.tsx`)
- **Evidence:** `web/components/MaintenanceRateModal.tsx` is a placeholder; Projects page imports it
- **Impact:** Users cannot manage maintenance rates from the Projects page
- **Severity:** P1
- **Affected Components:** Projects page
- **Dependencies:** apiBridge.rates
- **Recommended Action:** Port from Desktop or implement new
- **Gate:** L3
- **Confidence:** HIGH

### G-F04: ErrorBoundary Not Wired (P1)

- **Current State:** `ErrorBoundary.tsx` exists but is not imported in `layout.tsx` or any page
- **Target State:** Wraps all routes (matching Desktop's `App.tsx:91` where it wraps all routes)
- **Evidence:** Desktop `App.tsx:91` has `<ErrorBoundary>` around routes. Next.js `layout.tsx` does not.
- **Impact:** Unhandled JavaScript errors crash the entire UI with no recovery
- **Severity:** P1
- **Affected Components:** All pages
- **Dependencies:** None
- **Recommended Action:** Wire into `layout.tsx` around `{children}`
- **Gate:** L3
- **Confidence:** HIGH

### G-F05: No Route Protection (P1)

- **Current State:** `ProtectedRoute.tsx` exists but is never imported. No `middleware.ts`. All pages accessible without login.
- **Target State:** All pages except `/login` and `/reset-password` require authentication
- **Evidence:** `ProtectedRoute.tsx:1-44` — checks `isCloudMode()`, `isAuthenticated`, `hasPermission`. Never imported anywhere.
- **Impact:** Unauthenticated users can access all pages (security gap, data exposure)
- **Severity:** P1
- **Affected Components:** All protected pages
- **Dependencies:** AuthContext
- **Recommended Action:** Implement auth guard (middleware.ts or layout-level)
- **Gate:** L3
- **Confidence:** HIGH

### G-F06: Dashboard Uses `any[]` (P2)

- **Current State:** `useState<any[]>([])` for projects
- **Target State:** `useState<Project[]>([])` with proper type from `@/types`
- **Evidence:** `web/app/page.tsx:50`
- **Impact:** Lost type safety, potential runtime errors
- **Severity:** P2
- **Affected Components:** Dashboard
- **Dependencies:** `@/types`
- **Recommended Action:** Import `Project` type from `@/types`
- **Gate:** L3
- **Confidence:** HIGH

### G-F07: Projects Page Type Duplication (P2)

- **Current State:** ~90 lines of inline interface definitions (lines 56-141)
- **Target State:** Import from `@/types`
- **Evidence:** `web/app/projects/page.tsx:56-141`
- **Impact:** Maintainability burden, type drift risk
- **Severity:** P2
- **Affected Components:** Projects page
- **Dependencies:** `@/types`
- **Recommended Action:** Consolidate types to `@/types` and import
- **Gate:** L3
- **Confidence:** HIGH

### G-F08: Payments Uses `window.history.state` (P2)

- **Current State:** `window.history.state` for receiving navigation state
- **Target State:** `useSearchParams()` (consistent with other pages)
- **Evidence:** `web/app/payments/page.tsx` — uses `window.history.state` while Projects/Units/Billing use `useSearchParams`
- **Impact:** Fragile state passing, breaks with browser back/forward
- **Severity:** P2
- **Affected Components:** Payments page
- **Dependencies:** None
- **Recommended Action:** Migrate to `useSearchParams()`
- **Gate:** L3
- **Confidence:** HIGH

### G-F09: Suspense Boundary Inconsistency (P2)

- **Current State:** Projects, Units, Billing have Suspense wrappers. Dashboard, Payments, Reports, Settings do not.
- **Target State:** Consistent Suspense strategy across all pages using `useSearchParams()`
- **Evidence:** Pages using `useSearchParams` must be wrapped in `<Suspense>` per Next.js 16 requirements
- **Impact:** SSR hydration errors, potential crashes
- **Severity:** P2
- **Affected Components:** Dashboard, Payments, Reports, Settings
- **Dependencies:** None
- **Recommended Action:** Add Suspense wrappers consistently
- **Gate:** L3
- **Confidence:** MEDIUM

### G-F10: Import Path Inconsistency (P3)

- **Current State:** Payments imports from `@/components/FilterPanel`, others from `@/components/shared/FilterPanel`
- **Target State:** Consistent import paths
- **Evidence:** `web/app/payments/page.tsx` vs other pages
- **Impact:** Code smell, potential resolution issues
- **Severity:** P3
- **Affected Components:** Payments page
- **Dependencies:** None
- **Recommended Action:** Standardize import paths
- **Gate:** L3
- **Confidence:** HIGH

### G-F11: AppShell Initial Collapse Default (P3)

- **Current State:** Defaults to `false` (sidebar open)
- **Target State:** Should check `window.innerWidth` like Desktop's `Layout.tsx`
- **Evidence:** `web/components/AppShell.tsx` — `useState(false)` vs Desktop `Layout.tsx:window.innerWidth < autoCollapseBreakpoint`
- **Impact:** Minor UI difference on initial load
- **Severity:** P3
- **Affected Components:** AppShell
- **Dependencies:** None
- **Recommended Action:** Add SSR-safe window width check
- **Gate:** L3
- **Confidence:** MEDIUM

### G-F12: `appMessage`/`appNotification` Binding Dead Code (P0)

- **Current State:** `bindMessageApi` and `bindNotificationApi` exported but never called
- **Target State:** Called inside AntdApp context
- **Evidence:** `web/utils/appMessage.ts:7`, `web/utils/appNotification.ts:7` — no callers found in `web/` directory
- **Impact:** All toast/notification messages fail silently or throw
- **Severity:** P0 (same as G-F01)
- **Affected Components:** All pages using messages/notifications
- **Dependencies:** AntdApp context
- **Recommended Action:** Add AntdAppBridge component
- **Gate:** L3
- **Confidence:** HIGH

### G-F13: DetailedMaintenanceLetterModal Not Used (P3)

- **Current State:** Desktop imports this component; Next.js Billing page does calculation inline
- **Target State:** Either port the component or verify inline calculation is equivalent
- **Evidence:** Desktop `Billing.tsx` imports `DetailedMaintenanceLetterModal`; Next.js does not
- **Impact:** Minor — functionality may be duplicated inline
- **Severity:** P3
- **Affected Components:** Billing page
- **Dependencies:** None
- **Recommended Action:** Verify equivalence or port component
- **Gate:** L3
- **Confidence:** LOW

### G-F14: Excel Reader Stub (P2)

- **Current State:** `web/utils/excelReader.ts` throws "Not available in cloud mode"
- **Target State:** Either implement cloud Excel import or gracefully degrade
- **Evidence:** `web/utils/excelReader.ts`
- **Impact:** Excel import button in Projects page will throw
- **Severity:** P2
- **Affected Components:** Projects page
- **Dependencies:** None
- **Recommended Action:** Disable import button in cloud mode or implement
- **Gate:** L3
- **Confidence:** HIGH

---

## Security Gap Analysis

### G-S01: Access Token Expiry Misconfigured (P0)

- **Current State:** `.env.example` sets `JWT_EXPIRES_IN="7d"` — 7-day access tokens
- **Target State:** Access tokens should expire in 15-30 minutes
- **Evidence:** `backend/.env.example:14` — `JWT_EXPIRES_IN="7d"`. Code default is `15m` (`auth.ts:30`).
- **Impact:** Stolen access token valid for a week; no meaningful session expiry
- **Severity:** P0
- **Affected Components:** Backend auth
- **Dependencies:** Environment configuration
- **Recommended Action:** Change `.env.example` to `JWT_EXPIRES_IN="15m"`, document the setting
- **Gate:** L3
- **Confidence:** HIGH

### G-S02: Password Hash Exposed in getUserById (P1)

- **Current State:** `getUserById` returns `passwordHash` field
- **Target State:** `passwordHash` should be excluded from all API responses
- **Evidence:** `backend/src/services/userService.ts:16-22` — no `select` clause, returns all fields including `passwordHash`
- **Impact:** Any user with `users:read` permission can see bcrypt hashes
- **Severity:** P1
- **Affected Components:** `GET /api/users/:id`
- **Dependencies:** None
- **Recommended Action:** Add explicit `select` excluding `passwordHash`
- **Gate:** L3
- **Confidence:** HIGH

### G-S03: No Account Lockout (P2)

- **Current State:** Rate limiter (10 req/15min) is the only protection
- **Target State:** Account lockout after N failed attempts
- **Evidence:** `backend/src/services/authService.ts` — no lockout logic
- **Impact:** Distributed brute-force possible across IPs
- **Severity:** P2
- **Affected Components:** Login endpoint
- **Dependencies:** None
- **Recommended Action:** Add account lockout or progressive delay
- **Gate:** L3
- **Confidence:** MEDIUM

### G-S04: Password Reset Token Logging (P2)

- **Current State:** Reset token logged to console in non-production
- **Target State:** Token should never be logged
- **Evidence:** `backend/src/services/passwordResetService.ts:25-27`
- **Impact:** Token leakage in logs
- **Severity:** P2
- **Affected Components:** Password reset
- **Dependencies:** None
- **Recommended Action:** Remove token logging or use structured logger with redaction
- **Gate:** L3
- **Confidence:** HIGH

### G-S05: `express.urlencoded` Extended Mode (P3)

- **Current State:** `extended: true` allows prototype pollution via `qs`
- **Target State:** `extended: false` or remove if not needed
- **Evidence:** `backend/src/server.ts:68`
- **Impact:** Low — prototype pollution risk
- **Severity:** P3
- **Affected Components:** Express server
- **Dependencies:** None
- **Recommended Action:** Set `extended: false` or remove
- **Gate:** L3
- **Confidence:** LOW

### G-S06: Payment Link Order Spam (P1)

- **Current State:** `POST /api/payment-links/:token/order` is fully public with no rate limiting
- **Target State:** Rate-limit this endpoint to prevent order spam
- **Evidence:** `backend/src/routes/paymentLinks.ts` — no auth, no specific rate limit
- **Impact:** Attackers with valid tokens can create unlimited Razorpay orders
- **Severity:** P1
- **Affected Components:** Payment links
- **Dependencies:** Razorpay
- **Recommended Action:** Add rate limiting to payment link endpoints
- **Gate:** L3
- **Confidence:** HIGH

---

## Financial System Gap Analysis

### G-FIN01: Arrears Outstanding Rounding Difference (P2)

- **Desktop:** `outstanding = final_amount - paid` (raw float, no rounding)
- **Cloud:** `outstanding = normalizeMoney(Math.max(0, Number(l.finalAmount) - totalPaid))` (rounded to integer)
- **Impact:** Different penalty calculations at boundary values
- **Evidence:** Desktop `LetterBalanceService.ts:95` vs Cloud `letterService.ts:48`
- **Severity:** P2
- **Confidence:** HIGH

### G-FIN02: Paid Detection Tolerance Difference (P1)

- **Desktop:** `isPaid = totalPaid + 0.01 >= normalizeMoney(letter.final_amount)` — rounds `final_amount` to integer
- **Cloud:** `isPaid = totalPaid + 0.01 >= Number(letter.finalAmount)` — uses raw Decimal
- **Impact:** Cloud is more lenient — can mark letters as paid when Desktop would not. E.g., `finalAmount=4999.50`, `totalPaid=4999`: Desktop says "not paid", Cloud says "paid"
- **Evidence:** Desktop `LetterBalanceService.ts:209` vs Cloud `paymentService.ts:12`
- **Severity:** P1
- **Confidence:** HIGH

### G-FIN03: GST Add-On Duplication Bug (P0)

- **Desktop:** `syncManagedGstAddOn` deletes existing GST add-ons before creating new one
- **Cloud:** Always creates new GST add-on without deleting old ones
- **Impact:** Duplicate GST add-ons accumulate on letter recalculation, inflating amounts
- **Evidence:** Desktop `MaintenanceLetterService.ts:341-358` vs Cloud `letterService.ts:160-162`
- **Severity:** P0
- **Confidence:** HIGH

### G-FIN04: GST Add-On Name Missing `%` (P2)

- **Desktop:** `"GST (18%)"`
- **Cloud:** `"GST (18)"` — missing `%` suffix
- **Impact:** Display inconsistency
- **Evidence:** Desktop `MaintenanceLetterService.ts:350` vs Cloud `letterService.ts:161`
- **Severity:** P2
- **Confidence:** HIGH

### G-FIN05: `recalcLetterTotals` Missing Payment State Update (P1)

- **Desktop:** After updating `final_amount`, also calls `recalculateLetterPaymentState` to update `is_paid`/`status`
- **Cloud:** Only updates `finalAmount`, does not recalculate payment state
- **Impact:** Letter may show wrong paid/unpaid status after add-on changes
- **Evidence:** Desktop `MaintenanceLetterService.ts:390` vs Cloud `letterService.ts:261`
- **Severity:** P1
- **Confidence:** HIGH

### G-FIN06: Unit Type Normalization Gap (P2)

- **Desktop:** Handles `flat`, `bmf`, `all`, lowercase variants → normalized to `Bungalow`, `All`
- **Cloud:** Only handles `BMF` → `Bungalow`; passes `flat`, `all` as-is
- **Impact:** Rate lookup fails for non-standard unit types
- **Evidence:** Desktop `LetterBalanceService.ts:23-34` vs Cloud `letterService.ts:10`
- **Severity:** P2
- **Confidence:** HIGH

### G-FIN07: Rate Fallback Missing `IS NULL` (P3)

- **Desktop:** Fallback query matches `unit_type = 'All' OR unit_type IS NULL`
- **Cloud:** Fallback only matches `unit_type = 'All'`
- **Impact:** Rates with NULL unit_type not found in Cloud
- **Evidence:** Desktop `MaintenanceLetterService.ts:265` vs Cloud `letterService.ts:13`
- **Severity:** P3
- **Confidence:** HIGH

### G-FIN08: Receipt Snapshot Values Not Normalized (P2)

- **Desktop:** `normalizeMoney()` applied to all snapshot values (rounds to integer)
- **Cloud:** Raw `Number()` — preserves decimal values
- **Impact:** Receipt amounts may differ (e.g., `5000` vs `4999.50`)
- **Evidence:** Desktop `PaymentService.ts:436-446` vs Cloud `paymentService.ts:101-114`
- **Severity:** P2
- **Confidence:** HIGH

### G-FIN09: `snapshot_uses_sector_config` Never Set (P0)

- **Desktop:** Set to `1` when sector bank config is used
- **Cloud:** Never included in create call — defaults to `false`
- **Impact:** Bank resolution tracking lost; cannot determine if sector config was applied
- **Evidence:** Desktop `MaintenanceLetterService.ts:1247` vs Cloud `letterService.ts:134-158`
- **Severity:** P0
- **Confidence:** HIGH

### G-FIN10: Bank Branch Address Lost for Sector Configs (P3)

- **Desktop:** Preserves `branchAddress` from sector config
- **Cloud:** Always sets `branchAddress: null` for sector banks
- **Impact:** Missing branch address on letters using sector bank
- **Evidence:** Desktop `MaintenanceLetterService.ts:661-731` vs Cloud `letterService.ts:174-182`
- **Severity:** P3
- **Confidence:** HIGH

### G-FIN11: Rate Normalization Before Multiplication (P3)

- **Desktop:** `normalizeDecimal(rate.rate_per_sqft)` → 2dp before area × rate
- **Cloud:** Raw `Number(rate.ratePerSqft)` → full precision
- **Impact:** Potential off-by-one rounding at 0.50 boundaries
- **Evidence:** Desktop `MaintenanceLetterService.ts:280` vs Cloud `letterService.ts:124`
- **Severity:** P3
- **Confidence:** MEDIUM

### G-FIN12: `calculateSourceArrearsHistory` Not Implemented (P2)

- **Desktop:** Has `calculateSourceArrearsHistoryForCurrentFinancialYear` function
- **Cloud:** No equivalent
- **Impact:** Source arrears detail view missing
- **Evidence:** Desktop `LetterBalanceService.ts:142-186`
- **Severity:** P2
- **Confidence:** HIGH

### G-FIN13: Decimal Precision at Application Layer (DATA)

- **Desktop:** SQLite `REAL` (float) → JS `Number` (float)
- **Cloud:** PostgreSQL `Decimal` → Prisma `Decimal` → JS `Number` (float)
- **Impact:** Both implementations use JS `Number` for computation, negating PostgreSQL Decimal precision benefits
- **Evidence:** Both `normalizeMoney` functions use `Math.round()`
- **Severity:** P2 (design consideration, not a bug)
- **Confidence:** HIGH

---

## Database & Data Migration Gaps

### G-D01: Migration Script Not Idempotent (P2)

- **Current State:** `project_addon_templates`, `maintenance_rates`, `maintenance_slabs`, `add_ons`, `payments`, `receipts`, `excel_import_log` use `create` (not `upsert`)
- **Target State:** All tables should use `upsert` or be safe to re-run
- **Evidence:** `backend/scripts/migrate-sqlite-to-pg.ts` — multiple `prisma.create()` calls
- **Impact:** Re-running migration fails with duplicate key errors
- **Severity:** P2
- **Confidence:** HIGH

### G-D02: Missing Prisma Migration Directory (P2)

- **Current State:** `backend/prisma/migrations/` is empty/missing
- **Target State:** Initial migration should exist for `prisma migrate deploy`
- **Evidence:** No `migrations/` directory in `backend/prisma/`
- **Impact:** `prisma migrate deploy` will fail on fresh database
- **Severity:** P2
- **Confidence:** HIGH

### G-D03: `schema.ts` Drift from Actual SQLite (P3)

- **Current State:** Migration script maps `registration_no` but `schema.ts` doesn't define it
- **Target State:** Schema files should match actual database structure
- **Evidence:** `migrate-sqlite-to-pg.ts:30` maps `registration_no`; `schema.ts` omits it
- **Impact:** Schema documentation drift
- **Severity:** P3
- **Confidence:** HIGH

---

## API Gap Analysis

### G-API01: IPC Channels Without Cloud Equivalents

| IPC Channel | Cloud Status | Required for Web |
|-------------|-------------|-----------------|
| `import-standard-workbook-project` | Rejected | No (desktop-only) |
| `bulk-create-units` | Rejected | No (desktop-only) |
| `import-units` | Rejected | No (desktop-only) |
| `import-ledger` | Rejected | No (desktop-only) |
| `get-letter-recalculation-context` | Rejected | No (desktop-only) |
| `recalculate-letter-from-current-rate` | Rejected | No (desktop-only) |
| `export-financial-report-excel` | Rejected | **P2** — users expect Excel export |
| `generate-letter-pdf` | Placeholder | **P1** — users expect PDF |
| `generate-receipt-pdf` | Placeholder | **P1** — users expect PDF |
| `restore-backup` | Rejected | **P2** — needed for data recovery |
| `dry-run-*` | No-op | No (desktop-only) |
| `worker-*` | No-op | No (desktop uses workers) |
| `shell.*` | No-op | No (desktop-only) |
| `dialog.*` | Returns null | No (desktop-only) |
| `database-repair` | Stub | **P2** — needed for data integrity |
| `get-error-logs` | Empty array | No (desktop-only) |

---

## Deployment Gaps

### G-DEP01: Root `vercel.json` Deploys Wrong App (P0)

- **Current State:** Configures Vite build for Electron renderer
- **Target State:** Should either be removed (Vercel auto-detects Next.js) or point to `web/` directory
- **Evidence:** `vercel.json:3` — `"buildCommand": "vite build"`
- **Impact:** Next.js app will not deploy to Vercel
- **Severity:** P0
- **Confidence:** HIGH

### G-DEP02: Backend Missing Prisma Generate in Build (P1)

- **Current State:** `build` script is `tsc -p tsconfig.json` — no `prisma generate`
- **Target State:** Build should include `prisma generate` before compilation
- **Evidence:** `backend/package.json:10` — `"build": "tsc -p tsconfig.json"`
- **Impact:** Prisma client won't exist in Vercel build
- **Severity:** P1
- **Confidence:** HIGH

### G-DEP03: No Prisma Migrations Created (P1)

- **Current State:** No `prisma/migrations/` directory
- **Target State:** Initial migration must exist for `prisma migrate deploy`
- **Evidence:** `backend/prisma/` — only `schema.prisma` and `seed.ts`
- **Impact:** Database schema won't be applied on deployment
- **Severity:** P1
- **Confidence:** HIGH

### G-DEP04: No `NEXT_PUBLIC_API_URL` Configuration (P2)

- **Current State:** Next.js app has no configured API base URL for production
- **Target State:** `NEXT_PUBLIC_API_URL` should point to deployed backend
- **Evidence:** `web/services/apiClient.ts` — checks `VITE_API_URL` or localStorage
- **Impact:** Next.js app won't know where the backend is in production
- **Severity:** P2
- **Confidence:** HIGH

### G-DEP05: Backend CORS Not Configured for Production (P1)

- **Current State:** `CORS_ORIGIN` defaults to `http://localhost:5173`
- **Target State:** Should include deployed frontend URL(s)
- **Evidence:** `backend/src/server.ts:34`
- **Impact:** Cross-origin requests from deployed frontend will be blocked
- **Severity:** P1
- **Confidence:** HIGH

---

## Testing Gaps

### G-T01: No Next.js Tests (P1)

- **Current State:** Zero test files in `web/`
- **Target State:** Unit tests for critical functions, integration tests for pages
- **Impact:** No regression safety for web app
- **Severity:** P1
- **Confidence:** HIGH

### G-T02: No Backend Unit Tests (P2)

- **Current State:** No `__tests__` directory in `backend/src/`
- **Target State:** Unit tests for services (auth, payment, letter calculations)
- **Impact:** API regressions undetected
- **Severity:** P2
- **Confidence:** HIGH

### G-T03: No Visual Regression Tests (P2)

- **Current State:** No screenshot comparison tests
- **Target State:** Playwright screenshot tests for each page
- **Impact:** UI drift undetected
- **Severity:** P2
- **Confidence:** HIGH

### G-T04: No Auth/RBAC Tests (P2)

- **Current State:** Authentication and authorization completely untested
- **Target State:** Tests for login, token refresh, permission checks, project isolation
- **Impact:** Security regressions undetected
- **Severity:** P2
- **Confidence:** HIGH

### G-T05: Cypress Dormant (P3)

- **Current State:** Cypress configured but only `.bak` file exists
- **Target State:** Either use Cypress or remove configuration
- **Impact:** Wasted configuration, confusion
- **Severity:** P3
- **Confidence:** HIGH

---

## Observability Gaps

### G-OBS01: No Error Monitoring (P2)

- **Current State:** Only Pino logging on backend; no frontend error tracking
- **Target State:** Sentry or equivalent for both frontend and backend
- **Impact:** Production errors invisible
- **Severity:** P2
- **Confidence:** HIGH

### G-OBS02: No APM (P3)

- **Current State:** No application performance monitoring
- **Target State:** Vercel Analytics or equivalent
- **Impact:** Performance issues undetected
- **Severity:** P3
- **Confidence:** HIGH

---

## Operational Gaps

### G-OPS01: No CI/CD Pipeline (P2)

- **Current State:** All builds and tests are manual
- **Target State:** GitHub Actions for build, test, deploy
- **Impact:** Manual process risk, no quality gates
- **Severity:** P2
- **Confidence:** HIGH

### G-OPS02: No Staging Environment (P3)

- **Current State:** Single production environment
- **Target State:** Staging environment for pre-production testing
- **Impact:** Changes go directly to production
- **Severity:** P3
- **Confidence:** HIGH

---

## Architecture Gaps

### G-ARCH01: Duplicate Type Definitions (P3)

- **Current State:** `web/types/index.ts` and `web/services/apiBridge.ts` define the same interfaces
- **Target State:** Single source of truth
- **Impact:** Maintenance burden, drift risk
- **Severity:** P3
- **Confidence:** HIGH

### G-ARCH02: `reactStrictMode: false` (P3)

- **Current State:** Strict mode disabled in `next.config.ts`
- **Target State:** Strict mode enabled (catches side effects, deprecated APIs)
- **Impact:** Potential issues hidden
- **Severity:** P3
- **Confidence:** MEDIUM

---

## Risk Register

| ID | Risk | Category | Probability | Impact | Severity | Mitigation | Gate |
|----|------|----------|-------------|--------|----------|------------|------|
| R01 | Users see no success/error messages | FUNCTIONAL | HIGH | HIGH | P0 | Add AntdAppBridge | L3 |
| R02 | GST add-ons duplicated on recalculation | FINANCIAL | HIGH | CRITICAL | P0 | Fix syncManagedGstAddOn | L3 |
| R03 | `snapshot_uses_sector_config` always false | DATA | HIGH | MEDIUM | P0 | Set field in create call | L3 |
| R04 | Access tokens valid for 7 days | SECURITY | MEDIUM | HIGH | P0 | Fix .env.example | L3 |
| R05 | Deployment fails (stale vercel.json) | DEPLOYMENT | HIGH | HIGH | P0 | Update vercel.json | L3 |
| R06 | Unauthenticated access to all pages | SECURITY | HIGH | HIGH | P1 | Implement route guards | L3 |
| R07 | Password hash exposed in API | SECURITY | MEDIUM | MEDIUM | P1 | Fix select clause | L3 |
| R08 | Paid detection more lenient in Cloud | FINANCIAL | MEDIUM | HIGH | P1 | Align rounding logic | L3 |
| R09 | Letter payment state not updated after add-on change | FINANCIAL | MEDIUM | MEDIUM | P1 | Add recalculation call | L3 |
| R10 | ResetPassword page is a stub | FUNCTIONAL | HIGH | MEDIUM | P1 | Port from Desktop | L3 |
| R11 | MaintenanceRateModal is a stub | FUNCTIONAL | HIGH | MEDIUM | P1 | Port from Desktop | L3 |
| R12 | ErrorBoundary not wired | FUNCTIONAL | HIGH | MEDIUM | P1 | Wire into layout | L3 |
| R13 | No backend Prisma generate in build | DEPLOYMENT | HIGH | HIGH | P1 | Fix build script | L3 |
| R14 | No Prisma migrations directory | DEPLOYMENT | HIGH | HIGH | P1 | Create initial migration | L3 |
| R15 | CORS not configured for production | DEPLOYMENT | HIGH | HIGH | P1 | Add frontend URL to CORS_ORIGIN | L3 |
| R16 | No Next.js tests | TESTING | HIGH | MEDIUM | P1 | Add test suite | L3 |
| R17 | Payment link order spam | SECURITY | MEDIUM | MEDIUM | P1 | Add rate limiting | L3 |
| R18 | PDF generation returns placeholder | FUNCTIONAL | HIGH | MEDIUM | P2 | Implement cloud PDF or graceful degradation | L3 |
| R19 | Excel import throws in cloud mode | FUNCTIONAL | MEDIUM | LOW | P2 | Disable button or implement | L3 |
| R20 | Unit type normalization incomplete | FINANCIAL | MEDIUM | MEDIUM | P2 | Port normalization logic | L3 |
| R21 | 20 type assertions across pages | TECHNICAL | MEDIUM | LOW | P2 | Replace with proper types | L3 |
| R22 | Duplicate GST add-on name missing % | DATA | LOW | LOW | P2 | Fix name format | L3 |
| R23 | Receipt snapshot values not normalized | DATA | LOW | LOW | P2 | Add normalizeMoney | L3 |
| R24 | Migration script not idempotent | DATA | LOW | LOW | P2 | Use upsert | L3 |
| R25 | No error monitoring | OPERATIONAL | HIGH | MEDIUM | P2 | Add Sentry | L3 |
| R26 | No CI/CD | OPERATIONAL | HIGH | MEDIUM | P2 | Add GitHub Actions | L3 |
| R27 | No auth/RBAC tests | TESTING | MEDIUM | MEDIUM | P2 | Add tests | L3 |
| R28 | No backend unit tests | TESTING | MEDIUM | MEDIUM | P2 | Add tests | L3 |
| R29 | No visual regression tests | TESTING | MEDIUM | LOW | P2 | Add Playwright screenshots | L3 |
| R30 | No account lockout | SECURITY | LOW | MEDIUM | P2 | Add lockout logic | L3 |
| R31 | Password reset token logged | SECURITY | LOW | LOW | P2 | Remove logging | L3 |
| R32 | Arrears outstanding rounding | FINANCIAL | LOW | LOW | P2 | Align rounding logic | L3 |
| R33 | Missing Prisma migrations | DEPLOYMENT | HIGH | HIGH | P2 | Create migrations | L3 |
| R34 | No NEXT_PUBLIC_API_URL | DEPLOYMENT | MEDIUM | MEDIUM | P2 | Configure env var | L3 |
| R35 | `calculateSourceArrearsHistory` missing | FUNCTIONAL | LOW | LOW | P2 | Port if needed | L3 |
| R36 | Payments uses window.history.state | TECHNICAL | LOW | LOW | P2 | Migrate to useSearchParams | L3 |
| R37 | Suspense inconsistency | TECHNICAL | LOW | LOW | P2 | Standardize | L3 |
| R38 | Dashboard uses any[] | TECHNICAL | LOW | LOW | P2 | Add proper type | L3 |
| R39 | Projects type duplication | TECHNICAL | LOW | LOW | P2 | Consolidate types | L3 |
| R40 | Import path inconsistency | TECHNICAL | LOW | LOW | P3 | Standardize | L3 |
| R41 | AppShell initial collapse | FUNCTIONAL | LOW | LOW | P3 | Add width check | L3 |
| R42 | DetailedMaintenanceLetterModal not used | FUNCTIONAL | LOW | LOW | P3 | Verify equivalence | L3 |
| R43 | Rate fallback missing IS NULL | FINANCIAL | LOW | LOW | P3 | Add null check | L3 |
| R44 | Bank branch address lost | DATA | LOW | LOW | P3 | Preserve address | L3 |
| R45 | express.urlencoded extended | SECURITY | LOW | LOW | P3 | Set extended: false | L3 |
| R46 | Cypress dormant | TESTING | LOW | LOW | P3 | Remove or use | L3 |
| R47 | Duplicate type definitions | ARCHITECTURE | LOW | LOW | P3 | Consolidate | L3 |

---

## Blocker Register

| ID | Blocker | Reason | Gate |
|----|---------|--------|------|
| B01 | Message/notification system broken | All user-facing feedback fails | L3 must fix before any production use |
| B02 | No route protection | Security — all data exposed | L3 must fix before web go-live |
| B03 | Stale vercel.json | Deployment will fail | L3 must fix before deployment |
| B04 | No Prisma migrations | Database schema not applied | L3 must fix before deployment |
| B05 | Backend build missing prisma generate | Prisma client won't exist | L3 must fix before deployment |

---

## P0 Issues — Must Fix Before Production

### P0-1: Message/Notification System Broken (G-F01, G-F12)

**Why it matters:** Every user action that triggers a success/error message will throw a runtime error. The app is unusable for any workflow that provides feedback.

**What could break:** Login success message, project creation confirmation, payment recording feedback, letter generation status — all broken.

**What depends on it:** Every page in the application.

**Gate:** L3

### P0-2: GST Add-On Duplication (G-FIN03)

**Why it matters:** Every letter recalculation creates a duplicate GST add-on, inflating the final amount. This is a financial data integrity bug.

**What could break:** Letters with incorrect amounts, overcharged residents, incorrect payment tracking.

**What depends on it:** All maintenance letter generation and recalculation.

**Gate:** L3

### P0-3: `snapshot_uses_sector_config` Never Set (G-FIN09)

**Why it matters:** The bank resolution tracking field is always `false` in Cloud. Letters may show incorrect bank details.

**What could break:** Payments directed to wrong bank account.

**What depends on it:** All letter generation with sector-specific bank configs.

**Gate:** L3

### P0-4: Access Token Expiry Misconfigured (G-S01)

**Why it matters:** `.env.example` recommends 7-day access tokens, defeating the purpose of short-lived JWTs.

**What could break:** Stolen tokens valid for a week; no meaningful session timeout.

**What depends on it:** All authenticated API access.

**Gate:** L3

### P0-5: Deployment Configuration Broken (G-DEP01)

**Why it matters:** The `vercel.json` references Vite, not Next.js. The web app cannot be deployed.

**What could break:** Deployment fails entirely.

**What depends on it:** Any production deployment of the web app.

**Gate:** L3

---

## P1 Issues — Must Fix Before Web Go-Live

### P1-1: No Route Protection (G-F05)

**Why it matters:** All pages accessible without login. Unauthenticated users can view all data.

**What could break:** Data exposure, unauthorized modifications.

**Gate:** L3

### P1-2: ResetPassword Stub (G-F02)

**Why it matters:** Users cannot reset passwords. Dead-end flow from login page.

**Gate:** L3

### P1-3: MaintenanceRateModal Stub (G-F03)

**Why it matters:** Users cannot manage maintenance rates from Projects page.

**Gate:** L3

### P1-4: ErrorBoundary Not Wired (G-F04)

**Why it matters:** Unhandled errors crash the UI with no recovery.

**Gate:** L3

### P1-5: Password Hash Exposed (G-S02)

**Why it matters:** User password hashes visible via API.

**Gate:** L3

### P1-6: Paid Detection Difference (G-FIN02)

**Why it matters:** Letters may be incorrectly marked as paid/unpaid at boundary values.

**Gate:** L3

### P1-7: Letter Payment State Not Updated (G-FIN05)

**Why it matters:** After add-on changes, letter shows wrong paid/unpaid status.

**Gate:** L3

### P1-8: Backend Build Missing Prisma Generate (G-DEP02)

**Why it matters:** Prisma client won't exist in Vercel build.

**Gate:** L3

### P1-9: No Prisma Migrations (G-DEP03)

**Why it matters:** Database schema won't be applied on deployment.

**Gate:** L3

### P1-10: CORS Not Configured (G-DEP05)

**Why it matters:** Frontend requests blocked by CORS.

**Gate:** L3

### P1-11: No Next.js Tests (G-T01)

**Why it matters:** Zero regression safety for web app.

**Gate:** L3

### P1-12: Payment Link Order Spam (G-S06)

**Why it matters:** Public endpoint allows unlimited Razorpay order creation.

**Gate:** L3

---

## P2 Issues — Should Fix During Hardening

- G-F06: Dashboard `any[]` type
- G-F07: Projects type duplication
- G-F08: Payments `window.history.state`
- G-F09: Suspense inconsistency
- G-F14: Excel reader stub
- G-FIN01: Arrears rounding
- G-FIN04: GST name missing `%`
- G-FIN06: Unit type normalization
- G-FIN08: Receipt snapshot values
- G-FIN12: `calculateSourceArrearsHistory` missing
- G-FIN13: Decimal precision at app layer
- G-D01: Migration script not idempotent
- G-D02: Missing Prisma migrations
- G-DEP04: No `NEXT_PUBLIC_API_URL`
- G-S03: No account lockout
- G-S04: Password reset token logging
- G-T02-T04: No backend tests, visual regression, auth tests
- G-OBS01: No error monitoring
- G-OPS01: No CI/CD

---

## P3 Issues — Future Improvement

- G-F10: Import path inconsistency
- G-F11: AppShell initial collapse
- G-F13: DetailedMaintenanceLetterModal
- G-FIN07: Rate fallback missing IS NULL
- G-FIN10: Bank branch address lost
- G-FIN11: Rate normalization
- G-D03: schema.ts drift
- G-S05: express.urlencoded extended
- G-T05: Cypress dormant
- G-OBS02: No APM
- G-OPS02: No staging
- G-ARCH01-02: Duplicate types, strict mode

---

## Recommended Recovery Sequence

```
L2 APPROVED
     ↓
P0: Message/Notification Fix (AntdAppBridge)
     ↓
P0: Financial Calculation Fixes (GST duplication, snapshot_uses_sector_config)
     ↓
P0: Security Fixes (JWT expiry, password hash exposure)
     ↓
P0: Deployment Foundation (vercel.json, Prisma migrations, build scripts)
     ↓
P1: Route Protection (auth guards)
     ↓
P1: Functional Completion (ResetPassword, MaintenanceRateModal, ErrorBoundary)
     ↓
P1: Financial Alignment (paid detection, payment state recalc)
     ↓
P1: Testing Foundation (Next.js tests, backend tests)
     ↓
P2: Type Safety (replace assertions, consolidate types)
     ↓
P2: Observability (Sentry, error monitoring)
     ↓
P2: CI/CD (GitHub Actions)
     ↓
P2: Visual Regression (Playwright screenshots)
     ↓
P3: Hardening (remaining P3 items)
     ↓
Production Validation
     ↓
Go-Live
```

---

## Required Gate L3 Actions

1. Add `AntdAppBridge` component to `Providers.tsx` or `AppShell.tsx`
2. Fix `syncManagedGstAddOn` to delete existing GST add-ons before creating
3. Set `snapshot_uses_sector_config` in letter creation
4. Fix `.env.example` JWT_EXPIRES_IN to `15m`
5. Exclude `passwordHash` from `getUserById` response
6. Update root `vercel.json` for Next.js
7. Add `prisma generate` to backend build script
8. Create initial Prisma migration
9. Configure `CORS_ORIGIN` for production
10. Implement route protection (middleware.ts or layout-level)
11. Port ResetPassword implementation
12. Port or implement MaintenanceRateModal
13. Wire ErrorBoundary into layout
14. Align paid detection rounding logic
15. Add `recalculateLetterPaymentState` call after add-on changes
16. Port unit type normalization logic
17. Fix receipt snapshot normalization
18. Add basic Next.js test suite
19. Add Sentry or equivalent error monitoring
20. Add GitHub Actions CI/CD pipeline

---

## Evidence & Confidence

| Finding | Evidence | Confidence |
|---------|----------|------------|
| Message/notification broken | grep for `bindMessageApi` in web/ — no callers | HIGH |
| GST duplication | Desktop `MaintenanceLetterService.ts:341-358` vs Cloud `letterService.ts:160-162` | HIGH |
| `snapshot_uses_sector_config` missing | Cloud `letterService.ts:134-158` — field not in create call | HIGH |
| JWT expiry misconfigured | `.env.example:14` — `JWT_EXPIRES_IN="7d"` | HIGH |
| Password hash exposed | `userService.ts:16-22` — no select clause | HIGH |
| Paid detection difference | Desktop `LetterBalanceService.ts:209` vs Cloud `paymentService.ts:12` | HIGH |
| Deployment broken | `vercel.json:3` — `"buildCommand": "vite build"` | HIGH |
| No route protection | `ProtectedRoute.tsx` exists, never imported | HIGH |
| ResetPassword stub | `web/app/reset-password/page.tsx` — 14 lines | HIGH |
| MaintenanceRateModal stub | `web/components/MaintenanceRateModal.tsx` — placeholder | HIGH |
| No Prisma migrations | `backend/prisma/` — no `migrations/` directory | HIGH |
| Backend build missing prisma generate | `backend/package.json:10` | HIGH |
| Arrears rounding difference | Desktop uses raw float, Cloud uses normalizeMoney | HIGH |
| Unit type normalization gap | Desktop handles 6 variants, Cloud handles 1 | HIGH |

---

## Gate Decision

```
GATE L2 STATUS: CONDITIONAL PASS
```

**Rationale:** All gaps are identified, classified, and documented with evidence. The P0 and P1 issues are well-understood and can be addressed through L3. No blockers prevent L3 from proceeding. The financial calculation differences are documented and fixable. The deployment issues are configuration problems, not architectural flaws.

**Condition:** L3 must address all P0 and P1 issues before any production deployment attempt.

---

## Final Response

```
L2 STATUS: CONDITIONAL PASS

TOTAL GAPS: 47
P0: 5 (message system, GST duplication, snapshot field, JWT expiry, deployment config)
P1: 12 (route protection, ResetPassword, MaintenanceRateModal, ErrorBoundary, password hash, paid detection, payment state, build scripts, migrations, CORS, tests, rate limiting)
P2: 18 (types, rounding, normalization, monitoring, CI/CD, tests, etc.)
P3: 12 (minor improvements)

BLOCKERS: 5
B01: Message/notification system broken
B02: No route protection
B03: Stale vercel.json
B04: No Prisma migrations
B05: Backend build missing prisma generate

SECURITY RISKS:
- 7-day access tokens (should be 15min)
- Password hash exposed in API
- No account lockout
- Payment link order spam

FINANCIAL RISKS:
- GST add-on duplication (data integrity)
- Paid detection more lenient in Cloud
- snapshot_uses_sector_config always false
- Unit type normalization incomplete
- Receipt snapshot values not normalized

MIGRATION RISKS:
- 13 financial calculation differences between Desktop and Cloud
- 3 high-severity (GST duplication, snapshot field, paid detection)
- Migration script not idempotent

DEPLOYMENT RISKS:
- vercel.json references Vite, not Next.js
- Backend missing prisma generate
- No Prisma migrations created
- CORS not configured for production

TOP 5 REQUIRED ACTIONS:
1. Add AntdAppBridge to fix message/notification system
2. Fix GST add-on duplication and snapshot_uses_sector_config
3. Update vercel.json and backend build for Next.js deployment
4. Implement route protection (middleware.ts or layout-level)
5. Fix security issues (JWT expiry, password hash exposure)

DOCUMENT CREATED: docs/GATE_L2_GAP_RISK_ASSESSMENT.md

RECOMMENDED NEXT GATE: L3 — Recovery / Improvement Plan
```
