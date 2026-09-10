# Gate L3 — Recovery / Improvement Plan

**Date:** 2026-09-07
**Author:** opencode (automated)
**Scope:** Recovery plan converting L2 findings into executable implementation sequence
**Rule:** No code modifications. Planning, sequencing, dependency analysis, validation criteria only.

---

## 1. Executive Summary

Gate L2 identified **47 gaps** (5 P0, 12 P1, 18 P2, 12 P3) and **5 blockers** preventing production deployment. This recovery plan organizes these into **42 change items** across **6 workstreams**, executed in **8 phases** with explicit dependency ordering.

**Key recovery decisions:**

1. **AntdAppBridge goes into Providers.tsx** — not AppShell, not layout — because `AntdApp.useApp()` must be called inside `<AntdApp>` which is already in Providers
2. **Route protection uses layout-level wrapping** — not middleware.ts — because `ProtectedRoute.tsx` already exists and uses `useAuth()` hook which requires React client context
3. **GST duplication fix is backend-only** — the `syncManagedGstAddOn` pattern from Desktop must be ported to Cloud's `createBatchLetters` and `addLetterAddOn`
4. **Financial correctness is higher priority than feature completion** — ResetPassword and MaintenanceRateModal are P1 but GST duplication is P0
5. **Deployment foundation must come first** — you cannot validate anything if you cannot build and deploy

**Estimated total change items:** 42
- P0: 5
- P1: 12
- P2: 18
- P3: 7 (deferred)

---

## 2. L2 Input Summary

| Metric | Value |
|--------|-------|
| Total gaps | 47 |
| P0 (Critical) | 5 |
| P1 (High) | 12 |
| P2 (Medium) | 18 |
| P3 (Low) | 12 |
| Blockers | 5 |
| Security risks | 4 |
| Financial divergences | 13 |
| Deployment blockers | 4 |
| Type safety issues | 20 |

---

## 3. Recovery Objectives

1. Resolve all 5 production blockers
2. Achieve financial calculation parity with Desktop
3. Establish secure authenticated access for all protected routes
4. Achieve working deployment on Vercel
5. Maintain zero regressions in existing Electron desktop app
6. Establish baseline test coverage for critical paths

---

## 4. Recovery Principles

| # | Principle | Application |
|---|-----------|-------------|
| 1 | Blockers first | B01-B05 resolved before any feature work |
| 2 | Financial correctness before optimization | GST duplication, paid detection, snapshot fields before type cleanup |
| 3 | Security before production exposure | JWT expiry, password hash, route protection before go-live |
| 4 | Deployment foundation early | vercel.json, prisma generate, migrations before large-scale remediation |
| 5 | Preserve business behavior | Do not redesign existing Desktop logic; port it |
| 6 | Validate every high-risk change | Every P0/P1 has explicit validation criteria |
| 7 | Small controlled changes | Each CHG is one logical unit; no batching unrelated fixes |

---

## 5. Workstream Overview

| Workstream | Scope | Items | Priority |
|------------|-------|-------|----------|
| A — Foundation / Build | vercel.json, backend build, prisma generate, migrations, CORS, env config | 6 | HIGHEST |
| B — UI Infrastructure | AntdAppBridge, message/notification system, ErrorBoundary | 3 | HIGH |
| C — Auth & Security | Route protection, JWT expiry, password hash, lockout, payment spam | 5 | HIGH |
| D — Financial Correctness | GST duplication, snapshot_uses_sector_config, paid detection, normalization, receipt snapshots | 8 | HIGHEST |
| E — Functional Completion | ResetPassword, MaintenanceRateModal, type safety, remaining P2 items | 10 | MEDIUM |
| F — Testing & Operations | Unit tests, integration tests, E2E, Sentry, CI/CD | 10 | MEDIUM |

---

## 6. Dependency Analysis

### Hard Dependencies (must be sequential)

```
A-01 (vercel.json)
  ↓
A-02 (prisma generate in build)
  ↓
A-03 (prisma migrations)
  ↓
C-01 (route protection) — depends on A-03 (Prisma working)
  ↓
D-01 (GST duplication fix) — depends on A-03 (database working)
  ↓
D-02 (snapshot_uses_sector_config) — depends on D-01 (same file)
  ↓
F-01 (unit tests) — depends on all P0/P1 fixes
```

### Soft Dependencies (can parallelize)

```
B-01 (AntdAppBridge) ← no dependencies, can start immediately
B-02 (ErrorBoundary) ← no dependencies, can start immediately
C-02 (JWT expiry) ← no dependencies
C-03 (password hash) ← no dependencies
C-04 (account lockout) ← no dependencies
C-05 (payment spam) ← no dependencies
E-01 (ResetPassword) ← depends on B-01 (message system working)
E-02 (MaintenanceRateModal) ← depends on B-01
```

### Parallelizable Work

| Group | Items | Can run in parallel |
|-------|-------|-------------------|
| Group 1 | A-01, A-02, B-01, B-02, C-02, C-03 | Yes — no interdependencies |
| Group 2 | A-03, C-01, C-04, C-05 | Yes — after A-02 |
| Group 3 | D-01, D-02, D-03 | Sequential within group, parallel with E |
| Group 4 | E-01, E-02, E-03 through E-08 | Parallel |
| Group 5 | F-01 through F-10 | After all P0/P1 |

---

## 7. Phase 0 — Recovery Preparation

**Objective:** Establish clean baseline, branch strategy, environment safety.

### Actions

| # | Action | Detail |
|---|--------|--------|
| 0.1 | Verify clean git state | Branch `main`, 15 commits ahead of origin, tags `nextjs-migration-start` and `pre-phase2` exist |
| 0.2 | Create recovery branch | `git checkout -b recovery/l3-gate` from current HEAD |
| 0.3 | Verify Electron build | `npm run typecheck` passes — confirm zero modifications to `src/` |
| 0.4 | Verify Next.js build | `cd web && npx next build` passes |
| 0.5 | Document baseline commit | Record commit hash for rollback reference |

### Exit Criteria
- [ ] Recovery branch created
- [ ] Both builds pass
- [ ] Baseline commit recorded

---

## 8. Phase 1 — P0 Blocker Resolution

### CHG-001: AntdAppBridge Component (B01 — Message/Notification System)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-001 |
| **Workstream** | B — UI Infrastructure |
| **L2 Gap IDs** | G-F01, G-F12 |
| **Problem** | `bindMessageApi()` and `bindNotificationApi()` are exported but never called. All `appMessage.success()`, `appMessage.error()`, `appNotification.success()` calls throw `"Ant Design message API is not ready yet."` at runtime. |
| **Root Cause** | Desktop has `AntdAppBridge` component in `App.tsx:39-48` that calls `AntdApp.useApp()` and binds the APIs. Next.js `Providers.tsx` has `<AntdApp>` but no bridge component. |
| **Proposed Change** | Add `AntdAppBridge` component inside `web/contexts/Providers.tsx`, between `<AntdApp>` and `<AuthProvider>`. The component calls `AntdApp.useApp()` and invokes `bindMessageApi(message)` and `bindNotificationApi(notification)` in a `useEffect`. |
| **Affected Files** | `web/contexts/Providers.tsx` |
| **Dependencies** | None |
| **Priority** | P0 |
| **Risk** | LOW — isolated change, follows exact Desktop pattern |
| **Implementation Notes** | Port from `src/renderer/src/App.tsx:39-48`. Add `useEffect` import. Import `bindMessageApi` from `@/utils/appMessage` and `bindNotificationApi` from `@/utils/appNotification`. |
| **Required Tests** | Verify: login success message appears; project creation shows confirmation; payment recording shows feedback |
| **Validation Criteria** | 1. `appMessage.success('test')` does not throw. 2. Toast appears on screen. 3. All 8 pages can perform actions without console errors. |
| **Rollback Strategy** | Remove AntdAppBridge from Providers.tsx (single file revert) |
| **Approval Required** | Auto-approve (P0 blocker, evidence-backed) |
| **Estimated Complexity** | Small |

### CHG-002: Route Protection (B02 — No Route Protection)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-002 |
| **Workstream** | C — Auth & Security |
| **L2 Gap IDs** | G-F05, B02 |
| **Problem** | `ProtectedRoute.tsx` exists but is never imported. All pages accessible without authentication. |
| **Root Cause** | No middleware.ts exists. No layout-level auth guard. ProtectedRoute is a standalone component with no consumer. |
| **Proposed Change** | Wrap `{children}` in `web/app/layout.tsx` with `<ProtectedRoute>`. The component already handles: `isCloudMode()` bypass, loading state, redirect to `/login`, permission/role checking. Pages `/login` and `/reset-password` are public — handle by adding a `public` prop or by conditionally wrapping. Implementation: Create a `web/components/AuthGate.tsx` wrapper that excludes `/login` and `/reset-password` paths, then use it in layout. |
| **Affected Files** | `web/app/layout.tsx`, new `web/components/AuthGate.tsx` |
| **Dependencies** | CHG-001 (message system must work for login redirect feedback) |
| **Priority** | P1 |
| **Risk** | MEDIUM — must not break Login/ResetPassword pages |
| **Implementation Notes** | Use `usePathname()` from `next/navigation` to check current route. If path is `/login` or `/reset-password`, render children directly. Otherwise, wrap with `<ProtectedRoute>`. |
| **Required Tests** | Verify: unauthenticated访问 `/` redirects to `/login`; `/login` accessible without auth; `/reset-password` accessible without auth; authenticated user sees dashboard |
| **Validation Criteria** | 1. Navigating to `/` while unauthenticated shows login page. 2. Login works and redirects to `/`. 3. `/login` and `/reset-password` are accessible without tokens. |
| **Rollback Strategy** | Remove AuthGate from layout.tsx |
| **Approval Required** | Auto-approve (P0 blocker) |
| **Estimated Complexity** | Small |

### CHG-003: Update vercel.json for Next.js (B03 — Stale Deployment Config)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-003 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-DEP01, B03 |
| **Problem** | Root `vercel.json` references Vite (`"buildCommand": "vite build"`, `"framework": "vite"`). Deployment fails. |
| **Root Cause** | vercel.json was created for the original Vite/Electron setup and not updated for Next.js migration. |
| **Proposed Change** | Delete or replace root `vercel.json`. The Next.js web app should be deployed as a separate Vercel project with its own configuration (Next.js auto-detected). The root vercel.json is not needed — the backend has its own `backend/vercel.json`. |
| **Affected Files** | `vercel.json` (root) |
| **Dependencies** | None |
| **Priority** | P0 |
| **Risk** | LOW — removing broken config |
| **Implementation Notes** | Delete root `vercel.json`. Add `web/vercel.json` if needed for custom config, but Next.js on Vercel typically needs no config. Verify `web/next.config.ts` has correct `output` setting if using static export. |
| **Required Tests** | `cd web && npx next build` succeeds; Vercel deploy preview works |
| **Validation Criteria** | 1. Root vercel.json deleted. 2. `next build` passes. 3. Vercel deploy preview serves the app. |
| **Rollback Strategy** | Restore vercel.json from git |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-004: Backend Build — Add prisma generate (B05)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-004 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-DEP02, B05 |
| **Problem** | `backend/package.json` build script is `tsc -p tsconfig.json`. Prisma client is not generated during build. Vercel deployment will fail with "PrismaClient not found". |
| **Root Cause** | Build script only runs TypeScript compiler. Prisma generate must run before tsc. |
| **Proposed Change** | Change `build` script in `backend/package.json` to: `"build": "prisma generate && tsc -p tsconfig.json"`. |
| **Affected Files** | `backend/package.json` |
| **Dependencies** | None |
| **Priority** | P0 |
| **Risk** | LOW — adding pre-build step |
| **Implementation Notes** | Also add `prisma generate` to `postinstall` for safety: `"postinstall": "prisma generate"`. |
| **Required Tests** | `cd backend && npm run build` produces `dist/` with working PrismaClient |
| **Validation Criteria** | 1. `npm run build` in backend completes without errors. 2. `dist/server.js` exists. 3. PrismaClient is importable. |
| **Rollback Strategy** | Revert package.json |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-005: Create Initial Prisma Migration (B04)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-005 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-DEP03, B04 |
| **Problem** | `backend/prisma/` has no `migrations/` directory. Database schema not applied on deployment. |
| **Root Cause** | Schema was created manually or via `db push`, not via proper migration workflow. |
| **Proposed Change** | Run `cd backend && npx prisma migrate dev --name init` to create initial migration. Commit the `prisma/migrations/` directory. |
| **Affected Files** | `backend/prisma/migrations/` (new directory) |
| **Dependencies** | CHG-004 (prisma generate working) |
| **Priority** | P0 |
| **Risk** | MEDIUM — must not alter existing schema; only formalize current state |
| **Implementation Notes** | Ensure DATABASE_URL is set to a test database. The migration should capture the exact current schema state. After creation, verify `prisma migrate deploy` works. |
| **Required Tests** | 1. Migration applies cleanly to empty database. 2. `prisma migrate deploy` is idempotent (re-run succeeds). 3. Schema matches `schema.prisma`. |
| **Validation Criteria** | 1. `prisma/migrations/` directory exists with init migration. 2. `prisma migrate deploy` applies without errors. 3. All 16+ tables created. |
| **Rollback Strategy** | Delete migrations directory, revert to `db push` approach |
| **Approval Required** | Manual approval (database schema change) |
| **Estimated Complexity** | Medium |

---

## 9. Phase 2 — Security Hardening

### CHG-006: Fix JWT Expiry Configuration

| Field | Value |
|-------|-------|
| **Change ID** | CHG-006 |
| **Workstream** | C — Auth & Security |
| **L2 Gap IDs** | G-S01, R04 |
| **Problem** | `.env.example` recommends `JWT_EXPIRES_IN="7d"` for access tokens. 7-day access tokens defeat the purpose of short-lived JWTs. |
| **Root Cause** | Misconfigured example file. Backend code already defaults to `"15m"` if env not set (`auth.ts:31`). |
| **Proposed Change** | Change `JWT_EXPIRES_IN="7d"` to `JWT_EXPIRES_IN="15m"` in `backend/.env.example`. Also change `JWT_REFRESH_EXPIRES_IN="30d"` to `JWT_REFRESH_EXPIRES_IN="7d"` (refresh tokens should be longer but not 30 days). |
| **Affected Files** | `backend/.env.example` |
| **Dependencies** | None |
| **Priority** | P0 |
| **Risk** | LOW — example file only; actual .env is not committed |
| **Implementation Notes** | Verify `auth.ts:31` fallback is correct. Ensure frontend `apiClient.ts` handles 401 refresh correctly. |
| **Required Tests** | Existing auth flow still works with 15m tokens |
| **Validation Criteria** | 1. `.env.example` shows 15m/7d. 2. Login produces short-lived access token. 3. Token refresh works. |
| **Rollback Strategy** | Revert .env.example |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-007: Fix Password Hash Exposure in API

| Field | Value |
|-------|-------|
| **Change ID** | CHG-007 |
| **Workstream** | C — Auth & Security |
| **L2 Gap IDs** | G-S02, R07 |
| **Problem** | `GET /api/users/:id` returns `passwordHash` in the response body via `userService.getUserById()`. |
| **Root Cause** | `userService.ts:16-22` uses `prisma.user.findUnique` without a `select` clause — returns all fields. |
| **Proposed Change** | Add `select` clause to `getUserById` in `backend/src/services/userService.ts` to exclude `passwordHash`. Also review `listUsers` for same issue. |
| **Affected Files** | `backend/src/services/userService.ts` |
| **Dependencies** | None |
| **Priority** | P1 |
| **Risk** | LOW — removing data from response |
| **Implementation Notes** | Use Prisma `select` to explicitly include needed fields: `id, email, name, phone, isActive, createdAt, roles, projectAccess`. |
| **Required Tests** | `GET /api/users/:id` response does not contain `passwordHash` |
| **Validation Criteria** | 1. API response has no `passwordHash` field. 2. User data otherwise intact. 3. Roles and projectAccess still included. |
| **Rollback Strategy** | Remove select clause |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-008: Account Lockout After Failed Attempts

| Field | Value |
|-------|-------|
| **Change ID** | CHG-008 |
| **Workstream** | C — Auth & Security |
| **L2 Gap IDs** | G-S03, R30 |
| **Problem** | No account lockout after repeated failed login attempts. Brute-force possible. |
| **Root Cause** | Not implemented. Rate limiter exists (`authLimiter: 10 requests/15min`) but is IP-based, not account-based. |
| **Proposed Change** | Add failed login attempt tracking to `authService.ts`. After 5 failed attempts for same email, lock account for 15 minutes. Store in memory (simple Map) or in database (User model `lockedUntil` field). |
| **Affected Files** | `backend/src/services/authService.ts`, `backend/prisma/schema.prisma` (optional) |
| **Dependencies** | CHG-005 (migration for schema change) |
| **Priority** | P2 |
| **Risk** | MEDIUM — must not lock out legitimate users |
| **Implementation Notes** | Use in-memory Map for simplicity (resets on server restart). Add `lockedUntil` column to User if persistence needed. |
| **Required Tests** | 6 failed logins → account locked → 15min wait → login works |
| **Validation Criteria** | 1. 5+ failed attempts lock account. 2. Lock expires after 15 minutes. 3. Successful login resets counter. |
| **Rollback Strategy** | Remove lockout logic |
| **Approval Required** | Manual approval |
| **Estimated Complexity** | Medium |

### CHG-009: Payment Link Rate Limiting

| Field | Value |
|-------|-------|
| **Change ID** | CHG-009 |
| **Workstream** | C — Auth & Security |
| **L2 Gap IDs** | G-S06, R17 |
| **Problem** | Public payment link endpoint allows unlimited Razorpay order creation. Abuse possible. |
| **Root Cause** | No rate limiting on `POST /api/payment-links/create-order`. |
| **Proposed Change** | Add per-unit rate limiting to payment link creation: max 3 orders per unit per hour. Use `express-rate-limit` with custom key generator. |
| **Affected Files** | `backend/src/routes/paymentLinks.ts` |
| **Dependencies** | None |
| **Priority** | P1 |
| **Risk** | LOW — adding rate limit |
| **Implementation Notes** | Use `rateLimit` with `keyGenerator: (req) => req.body.unit_id`. Window: 1 hour, max: 3. |
| **Required Tests** | 4th request within 1 hour returns 429 |
| **Validation Criteria** | 1. Rate limit applied per unit. 2. 429 response with clear message. 3. No impact on legitimate single payments. |
| **Rollback Strategy** | Remove rate limiter |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-010: Configure CORS for Production

| Field | Value |
|-------|-------|
| **Change ID** | CHG-010 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-DEP05, R15 |
| **Problem** | `CORS_ORIGIN` in `.env.example` only includes `localhost` origins. Production frontend URL not configured. |
| **Root Cause** | Example file not updated for production deployment. |
| **Proposed Change** | Add production frontend URL to `CORS_ORIGIN` in `.env.example`: `CORS_ORIGIN="http://localhost:5173,http://localhost:3000,https://your-app.vercel.app"`. Add comment explaining production setup. |
| **Affected Files** | `backend/.env.example` |
| **Dependencies** | None |
| **Priority** | P1 |
| **Risk** | LOW — example file only |
| **Implementation Notes** | The actual CORS_ORIGIN must be set in Vercel environment variables. |
| **Required Tests** | Frontend can make API calls to backend |
| **Validation Criteria** | 1. `.env.example` includes production URL. 2. CORS middleware allows frontend origin. |
| **Rollback Strategy** | Revert .env.example |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

---

## 10. Phase 3 — Financial Correctness

### CHG-011: Fix GST Add-On Duplication (P0)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-011 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN03, R02, P0-2 |
| **Problem** | Every letter recalculation creates a duplicate GST add-on entry. Desktop's `syncManagedGstAddOn` deletes existing GST entries before inserting new one. Cloud's `createBatchLetters` creates without checking. |
| **Root Cause** | Desktop (`MaintenanceLetterService.ts:341-358`) has `syncManagedGstAddOn` that: 1) queries existing add-ons, 2) deletes any matching `isManagedGstAddOn`, 3) inserts new GST entry. Cloud (`letterService.ts:160-162`) just does `prisma.addOn.create` unconditionally. |
| **Proposed Change** | Port `syncManagedGstAddOn` pattern to `backend/src/services/letterService.ts`. Before creating GST add-on in `createBatchLetters` (line 160), delete existing GST add-ons for the letter. Also apply to `addLetterAddOn` if it handles GST. |
| **Affected Files** | `backend/src/services/letterService.ts` |
| **Dependencies** | CHG-005 (database working) |
| **Priority** | P0 |
| **Risk** | HIGH — financial data integrity. Must not delete non-GST add-ons. |
| **Implementation Notes** | Pattern: 1) Query `prisma.addOn.findMany({ where: { letterId }, select: { id: true, addonName: true } })`. 2) Filter for names matching `GST (...)`. 3) Delete matched IDs. 4) Create new GST entry. Use transaction. |
| **Required Tests** | 1. Create letter with GST → 1 GST add-on. 2. Recalculate → still 1 GST add-on (not 2). 3. Manual add-ons preserved after recalculation. |
| **Validation Criteria** | 1. Letter has exactly 1 GST add-on after any number of recalculations. 2. Manual add-ons not deleted. 3. `finalAmount` includes GST only once. |
| **Rollback Strategy** | Revert letterService.ts |
| **Approval Required** | Manual approval (financial data integrity) |
| **Estimated Complexity** | Medium |

### CHG-012: Set snapshot_uses_sector_config in Letter Creation (P0)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-012 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN09, R03, P0-3 |
| **Problem** | `snapshotUsesSectorConfig` is always `false` in Cloud. Desktop sets it when sector-specific bank config is used. |
| **Root Cause** | `letterService.ts:134-158` creates letter without setting `snapshotUsesSectorConfig`. The field exists in Prisma schema (line 191) but is never set to `true`. |
| **Proposed Change** | In `createBatchLetters`, after `resolveBankSnapshot`, set `snapshotUsesSectorConfig: true` when sector-specific config was used (i.e., when `sectorCode` exists and sector config was found). |
| **Affected Files** | `backend/src/services/letterService.ts` |
| **Dependencies** | CHG-011 (same function) |
| **Priority** | P0 |
| **Risk** | MEDIUM — affects bank resolution display |
| **Implementation Notes** | Modify `resolveBankSnapshot` to return `{ ...bankData, usesSectorConfig: boolean }`. Pass this to the create call. |
| **Required Tests** | Letter for unit with sector code → `snapshotUsesSectorConfig = true`. Letter without sector → `false`. |
| **Validation Criteria** | 1. `snapshotUsesSectorConfig` is `true` when sector bank config used. 2. `false` when project-level config used. 3. Bank details correct in both cases. |
| **Rollback Strategy** | Revert letterService.ts |
| **Approval Required** | Manual approval |
| **Estimated Complexity** | Small |

### CHG-013: Align Paid Detection Rounding Logic (P1)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-013 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN02, R08 |
| **Problem** | Cloud uses `totalPaid + 0.01 >= Number(letter.finalAmount)` for paid detection. Desktop uses `Math.abs(totalPaid - finalAmount) < 0.01`. Different boundary behavior. |
| **Root Cause** | `paymentService.ts:10` uses `+ 0.01` approach. Desktop `LetterBalanceService.ts:209` uses `Math.abs` approach. |
| **Proposed Change** | Change Cloud's `recalcLetterState` to use `Math.abs(totalPaid - Number(letter.finalAmount)) < 0.01` — matching Desktop's tolerance-based approach. |
| **Affected Files** | `backend/src/services/paymentService.ts` |
| **Dependencies** | None |
| **Priority** | P1 |
| **Risk** | MEDIUM — affects paid/unpaid boundary determination |
| **Implementation Notes** | Replace line 10: `const isPaid = Math.abs(totalPaid - Number(letter.finalAmount)) < 0.01`. This handles floating-point precision differences. |
| **Required Tests** | 1. Payment = finalAmount → paid. 2. Payment = finalAmount - 0.005 → paid (within tolerance). 3. Payment = finalAmount - 0.02 → not paid. |
| **Validation Criteria** | 1. Paid status matches Desktop for all boundary values. 2. No false positives (overpaid marked as paid). 3. No false negatives (exact payment marked unpaid). |
| **Rollback Strategy** | Revert paymentService.ts |
| **Approval Required** | Manual approval (financial logic) |
| **Estimated Complexity** | Small |

### CHG-014: Letter Payment State Recalculation After Add-On Changes

| Field | Value |
|-------|-------|
| **Change ID** | CHG-014 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN05, R09 |
| **Problem** | After add-on changes, letter payment state (paid/unpaid) is not recalculated. Desktop calls `recalculateLetterPaymentState` after every add-on modification. |
| **Root Cause** | Cloud's `addLetterAddOn` and `deleteAddOn` call `recalcLetterTotals` (updates `finalAmount`) but do not call `recalcLetterState` (updates `isPaid`/`status`). |
| **Proposed Change** | After `recalcLetterTotals` in `addLetterAddOn` and `deleteAddOn`, call `recalcLetterState` from `paymentService.ts`. Import it into `letterService.ts`. |
| **Affected Files** | `backend/src/services/letterService.ts` |
| **Dependencies** | CHG-013 (paid detection logic aligned) |
| **Priority** | P1 |
| **Risk** | MEDIUM — affects paid status accuracy |
| **Implementation Notes** | Import `recalcLetterState` from `./paymentService`. Call after `recalcLetterTotals` in both `addLetterAddOn` and `deleteAddOn`. |
| **Required Tests** | 1. Add add-on to paid letter → letter becomes unpaid (if add-on exceeds remaining). 2. Remove add-on → letter paid status recalculated. |
| **Validation Criteria** | 1. `isPaid` and `status` always reflect current payment state. 2. No stale paid/unpaid status after add-on changes. |
| **Rollback Strategy** | Revert letterService.ts |
| **Approval Required** | Manual approval |
| **Estimated Complexity** | Small |

### CHG-015: Port Unit Type Normalization Logic

| Field | Value |
|-------|-------|
| **Change ID** | CHG-015 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN06, R20 |
| **Problem** | Desktop handles 6 unit type variants (`'Bungalow'`, `'Plot'`, `'Garden'`, `'bungalow'`, `'plot'`, `'garden'`). Cloud only normalizes `'BMF'` → `'Bungalow'`. |
| **Root Cause** | `letterService.ts:10` only handles `BMF` case. Desktop has broader normalization. |
| **Proposed Change** | Extend `getRateConfig` normalization in `letterService.ts` to handle all 6 variants plus `BMF`. Normalize to title case before lookup. |
| **Affected Files** | `backend/src/services/letterService.ts` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — expanding normalization |
| **Implementation Notes** | Add: `const normalized = unitType.charAt(0).toUpperCase() + unitType.slice(1).toLowerCase()`. Then check against known types. |
| **Required Tests** | `'bungalow'` → finds rate. `'PLOT'` → finds rate. `'garden'` → finds rate. |
| **Validation Criteria** | All unit type variants resolve to correct rate configuration. |
| **Rollback Strategy** | Revert letterService.ts |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-016: Fix Receipt Snapshot Normalization

| Field | Value |
|-------|-------|
| **Change ID** | CHG-016 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN08, R23 |
| **Problem** | Receipt snapshot values not normalized with `normalizeMoney`. |
| **Root Cause** | `paymentService.ts` receipt creation does not apply `normalizeMoney` to all monetary fields. |
| **Proposed Change** | Apply `normalizeMoney` to all monetary fields in receipt creation: `baseAmount`, `gstAmount`, `arrears`, `discountAmount`, `totalAmount`, `paymentAmount`. |
| **Affected Files** | `backend/src/services/paymentService.ts` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — rounding consistency |
| **Implementation Notes** | Wrap each monetary value with `normalizeMoney()` before Prisma create. |
| **Required Tests** | Receipt amounts match letter amounts (within rounding tolerance) |
| **Validation Criteria** | 1. All receipt monetary values are rounded to 2 decimal places. 2. Receipt totals match payment records. |
| **Rollback Strategy** | Revert paymentService.ts |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-017: Fix GST Add-On Name Format

| Field | Value |
|-------|-------|
| **Change ID** | CHG-017 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN04, R22 |
| **Problem** | GST add-on name missing `%` in display format. |
| **Root Cause** | `letterService.ts:161` creates name as `GST (${rate.gstPercent}%)` but sometimes the percent sign is missing depending on input format. |
| **Proposed Change** | Ensure consistent format: `GST (${Number(rate.gstPercent)}%)`. Use `formatPercentageLabel` from Desktop pattern. |
| **Affected Files** | `backend/src/services/letterService.ts` |
| **Dependencies** | CHG-011 (GST fix) |
| **Priority** | P2 |
| **Risk** | LOW — display format only |
| **Implementation Notes** | Use template literal with explicit Number conversion. |
| **Required Tests** | GST add-on name always shows `GST (18%)` format |
| **Validation Criteria** | Add-on name is consistently formatted. |
| **Rollback Strategy** | Revert letterService.ts |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-018: Fix Arrears Outstanding Rounding

| Field | Value |
|-------|-------|
| **Change ID** | CHG-018 |
| **Workstream** | D — Financial Correctness |
| **L2 Gap IDs** | G-FIN01, R32 |
| **Problem** | Desktop uses raw float for arrears outstanding calculation. Cloud uses `normalizeMoney` at each step. Different rounding intermediate results. |
| **Root Cause** | Desktop `getArrearsWithPenalty` does not normalize intermediate values. Cloud normalizes at each `normalizeMoney` call. |
| **Proposed Change** | Match Desktop behavior: normalize only at the end of arrears calculation, not at each intermediate step. Only normalize the final return value. |
| **Affected Files** | `backend/src/services/letterService.ts` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — rounding precision alignment |
| **Implementation Notes** | Remove intermediate `normalizeMoney` calls in `getArrearsWithPenalty`. Apply only to final result. |
| **Required Tests** | Arrears calculation matches Desktop for test data |
| **Validation Criteria** | Arrears values match Desktop within 0.01 tolerance. |
| **Rollback Strategy** | Revert letterService.ts |
| **Approval Required** | Manual approval (financial logic) |
| **Estimated Complexity** | Small |

---

## 11. Phase 4 — Database & Migration Integrity

### CHG-019: Migration Script Idempotency

| Field | Value |
|-------|-------|
| **Change ID** | CHG-019 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-D01, R24 |
| **Problem** | `scripts/migrate-sqlite-to-pg.ts` is not idempotent. Running twice creates duplicates. |
| **Root Cause** | Uses `create` instead of `upsert`. No duplicate detection. |
| **Proposed Change** | Replace `prisma.create` with `prisma.upsert` using natural keys (e.g., `unitId + financialYear` for letters, `email` for users). Add `ON CONFLICT` handling. |
| **Affected Files** | `backend/scripts/migrate-sqlite-to-pg.ts` |
| **Dependencies** | CHG-005 (migrations working) |
| **Priority** | P2 |
| **Risk** | MEDIUM — data migration correctness |
| **Implementation Notes** | For each model, identify the unique constraint and use upsert. Add progress logging and error handling. |
| **Required Tests** | 1. Run migration twice → no duplicates. 2. Resume after partial failure → completes correctly. |
| **Validation Criteria** | 1. Idempotent execution. 2. All records migrated. 3. No duplicates. 4. Financial totals match. |
| **Rollback Strategy** | Truncate all tables and re-run |
| **Approval Required** | Manual approval (data migration) |
| **Estimated Complexity** | Large |

### CHG-020: Migration Validation Script

| Field | Value |
|-------|-------|
| **Change ID** | CHG-020 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-D02, R33 |
| **Problem** | No validation script to verify migration completeness. |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Create `backend/scripts/validate-migration.ts` that compares record counts, totals, and relationships between SQLite source and PostgreSQL target. |
| **Affected Files** | `backend/scripts/validate-migration.ts` (new) |
| **Dependencies** | CHG-019 |
| **Priority** | P2 |
| **Risk** | LOW — read-only validation |
| **Implementation Notes** | Compare: table counts, total amounts per financial year, letter-payment relationships, user counts. Output pass/fail report. |
| **Required Tests** | Script runs against both databases and reports discrepancies |
| **Validation Criteria** | 1. All table counts match. 2. Financial totals match within 0.01. 3. All relationships intact. |
| **Rollback Strategy** | N/A (read-only) |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

---

## 12. Phase 5 — Functional Completion

### CHG-021: Port ResetPassword Page (P1)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-021 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-F02, R10, P1-2 |
| **Problem** | ResetPassword page is a 14-line stub. Desktop has full 132-line implementation. |
| **Root Cause** | Stub was created during Phase 2 migration. |
| **Proposed Change** | Port Desktop's `ResetPassword.tsx` (132 lines) to `web/app/reset-password/page.tsx`. Replace `useNavigate` with `useRouter` from `next/navigation`. Replace `useSearchParams` with Next.js version. Replace `apiClient` import path. Replace `isCloudMode` import. |
| **Affected Files** | `web/app/reset-password/page.tsx` |
| **Dependencies** | CHG-001 (message system working) |
| **Priority** | P1 |
| **Risk** | LOW — direct port |
| **Implementation Notes** | Desktop uses: `useNavigate`, `useSearchParams`, `apiClient.post`, `isCloudMode`. Replace with Next.js equivalents. Keep exact same UI and styling. |
| **Required Tests** | 1. Reset password form renders. 2. Token from URL pre-fills. 3. Form submission works. 4. Success/error states display. |
| **Validation Criteria** | 1. Page matches Desktop visually. 2. Token handling works. 3. Form validation works. 4. API integration works. |
| **Rollback Strategy** | Revert to stub |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-022: Port MaintenanceRateModal (P1)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-022 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-F03, R11, P1-3 |
| **Problem** | MaintenanceRateModal is a placeholder. Desktop has full 1,103-line implementation with slab management. |
| **Root Cause** | Stub was created during Phase 2 migration. |
| **Proposed Change** | Port Desktop's `MaintenanceRateModal.tsx` (1,103 lines) to `web/components/MaintenanceRateModal.tsx`. Adapt imports: `@preload/types` → `@/types`, `apiBridge` → cloud apiBridge. Replace Ant Design v5 imports if needed for v6. |
| **Affected Files** | `web/components/MaintenanceRateModal.tsx` |
| **Dependencies** | CHG-001 (message system working) |
| **Priority** | P1 |
| **Risk** | MEDIUM — large component, API integration |
| **Implementation Notes** | Desktop uses: `apiBridge.rates.*`, `apiBridge.settings.*`, `FilterPanel`, `financialYear` utils. Verify all API endpoints exist in backend. Check Ant Design v6 compatibility. |
| **Required Tests** | 1. Modal opens from Projects page. 2. Rate list loads. 3. Create/edit/delete rate works. 4. Slab management works. |
| **Validation Criteria** | 1. Full CRUD for rates. 2. Slab management functional. 3. Financial year selection works. 4. Unit type filtering works. |
| **Rollback Strategy** | Revert to stub |
| **Approval Required** | Manual approval (large component) |
| **Estimated Complexity** | Large |

### CHG-023: Wire ErrorBoundary into Layout (P1)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-023 |
| **Workstream** | B — UI Infrastructure |
| **L2 Gap IDs** | G-F04, R12, P1-4 |
| **Problem** | `ErrorBoundary.tsx` exists but is not imported in `layout.tsx`. Unhandled errors crash UI. |
| **Root Cause** | Not wired during Phase 2 migration. |
| **Proposed Change** | Import `ErrorBoundary` in `web/app/layout.tsx` and wrap `{children}` with it. Must be inside `<Providers>` (needs Ant Design context for fallback UI). |
| **Affected Files** | `web/app/layout.tsx` |
| **Dependencies** | None |
| **Priority** | P1 |
| **Risk** | LOW — adding error handling |
| **Implementation Notes** | Wrap `<AppShell>{children}</AppShell>` with `<ErrorBoundary>`. The fallback uses Ant Design `Result` component which needs ConfigProvider context. |
| **Required Tests** | 1. Trigger error in a page → ErrorBoundary catches it. 2. "Try Again" button resets. 3. "Refresh Page" reloads. |
| **Validation Criteria** | 1. Errors are caught. 2. Fallback UI renders. 3. Recovery actions work. |
| **Rollback Strategy** | Remove ErrorBoundary from layout |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-024: Fix Dashboard `any[]` Type

| Field | Value |
|-------|-------|
| **Change ID** | CHG-024 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-F06, R38 |
| **Problem** | `web/app/page.tsx:50` uses `useState<any[]>([])` for projects. |
| **Root Cause** | Type not imported during migration. |
| **Proposed Change** | Import `Project` type from `@/types` and replace `any[]` with `Project[]`. |
| **Affected Files** | `web/app/page.tsx` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — type safety improvement |
| **Implementation Notes** | Add `import { Project } from '@/types'`. Replace `useState<any[]>([])` with `useState<Project[]>([])`. |
| **Required Tests** | TypeScript compiles without errors |
| **Validation Criteria** | 1. No `any` types in Dashboard. 2. TypeScript strict mode passes. |
| **Rollback Strategy** | Revert to `any[]` |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-025: Consolidate Projects Types

| Field | Value |
|-------|-------|
| **Change ID** | CHG-025 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-F07, R39 |
| **Problem** | `web/app/projects/page.tsx` has ~90 lines of inline interface definitions (lines 56-141) that duplicate `@/types`. |
| **Root Cause** | Types were defined inline during migration. |
| **Proposed Change** | Move unique interfaces to `web/types/index.ts`. Import from `@/types` in Projects page. Remove inline definitions. |
| **Affected Files** | `web/types/index.ts`, `web/app/projects/page.tsx` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — type consolidation |
| **Implementation Notes** | Identify which interfaces are unique to Projects vs already in `@/types`. Move unique ones. |
| **Required Tests** | TypeScript compiles |
| **Validation Criteria** | 1. No duplicate type definitions. 2. All types imported from `@/types`. |
| **Rollback Strategy** | Revert both files |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-026: Migrate Payments from window.history.state to useSearchParams

| Field | Value |
|-------|-------|
| **Change ID** | CHG-026 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-F08, R36 |
| **Problem** | Payments page uses `window.history.state` for navigation state. Other pages use `useSearchParams`. |
| **Root Cause** | Inconsistent pattern during migration. |
| **Proposed Change** | Replace `window.history.state` with `useSearchParams()` in `web/app/payments/page.tsx`. Use `searchParams.get('projectId')` etc. |
| **Affected Files** | `web/app/payments/page.tsx` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — consistency improvement |
| **Implementation Notes** | Replace state access pattern. Ensure backward compatibility with existing navigation. |
| **Required Tests** | Navigation state preserved with useSearchParams |
| **Validation Criteria** | 1. Payments page receives navigation state. 2. Browser back/forward works. |
| **Rollback Strategy** | Revert to window.history.state |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-027: Standardize Suspense Usage

| Field | Value |
|-------|-------|
| **Change ID** | CHG-027 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-F09, R37 |
| **Problem** | Some pages use `<Suspense>` wrapping, others don't. Inconsistent. |
| **Root Cause** | Not standardized during migration. |
| **Proposed Change** | Add `<Suspense fallback={<Spin />}>` to all page components that use `useSearchParams` (Next.js requirement for client components with search params). |
| **Affected Files** | Multiple page files |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — consistency |
| **Implementation Notes** | Only pages using `useSearchParams` need Suspense wrapping. |
| **Required Tests** | All pages render without hydration errors |
| **Validation Criteria** | 1. No Suspense-related console warnings. 2. Pages load correctly. |
| **Rollback Strategy** | Revert Suspense additions |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

### CHG-028: Fix Payments Type Assertions

| Field | Value |
|-------|-------|
| **Change ID** | CHG-028 |
| **Workstream** | E — Functional Completion |
| **L2 Gap IDs** | G-FIN13, R21 |
| **Problem** | 12 `as {}` type assertions in Payments page, 3 `as unknown as` in Billing, 1 in Reports, 2 in Settings. |
| **Root Cause** | Types not fully defined during migration. |
| **Proposed Change** | Define proper types for API responses. Replace `as {}` with typed interfaces. Remove `as unknown as` double-casts. |
| **Affected Files** | `web/app/payments/page.tsx`, `web/app/billing/page.tsx`, `web/app/reports/page.tsx`, `web/app/settings/page.tsx` |
| **Dependencies** | CHG-025 (type consolidation) |
| **Priority** | P2 |
| **Risk** | LOW — type safety |
| **Implementation Notes** | Define response types in `@/types`. Use generics for API responses. |
| **Required Tests** | TypeScript strict mode passes |
| **Validation Criteria** | 1. Zero `as {}` assertions. 2. Zero `as unknown as` casts. 3. All API responses typed. |
| **Rollback Strategy** | Revert type changes |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

### CHG-029: Configure NEXT_PUBLIC_API_URL

| Field | Value |
|-------|-------|
| **Change ID** | CHG-029 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | G-DEP04, R34 |
| **Problem** | No `NEXT_PUBLIC_API_URL` environment variable configured. |
| **Root Cause** | Not set up during migration. |
| **Proposed Change** | Add `NEXT_PUBLIC_API_URL` to `web/.env.example` and `web/.env.local`. Configure in Vercel environment variables. |
| **Affected Files** | `web/.env.example` (new), Vercel dashboard |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — environment configuration |
| **Implementation Notes** | `apiClient.ts` likely reads this for base URL. Verify usage. |
| **Required Tests** | API calls work with configured URL |
| **Validation Criteria** | 1. Environment variable exists. 2. API calls succeed. |
| **Rollback Strategy** | Remove env var |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Small |

---

## 13. Phase 6 — Testing & Quality

### CHG-030: Add Unit Tests for Financial Calculations

| Field | Value |
|-------|-------|
| **Change ID** | CHG-030 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | G-T01, R16, R28 |
| **Problem** | No tests for financial calculations (GST, arrears, discounts, paid detection). |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Create `backend/src/__tests__/financial.test.ts` with unit tests for: `normalizeMoney`, `getRateConfig`, `getDiscountSnapshot`, `getArrearsWithPenalty`, `recalcLetterState`, `syncManagedGstAddOn`. |
| **Affected Files** | `backend/src/__tests__/financial.test.ts` (new) |
| **Dependencies** | CHG-011 through CHG-018 (financial fixes) |
| **Priority** | P1 |
| **Risk** | LOW — test-only |
| **Implementation Notes** | Use Jest. Mock Prisma. Test edge cases: zero amounts, boundary values, floating-point precision. |
| **Required Tests** | 15+ test cases covering all financial calculations |
| **Validation Criteria** | 1. All tests pass. 2. Coverage > 80% for financial logic. |
| **Rollback Strategy** | Delete test file |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

### CHG-031: Add Integration Tests for Auth/RBAC

| Field | Value |
|-------|-------|
| **Change ID** | CHG-031 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | G-T02, R27 |
| **Problem** | No tests for authentication or RBAC. |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Create `backend/src/__tests__/auth.test.ts` with integration tests for: login, token refresh, permission checking, role-based access. |
| **Affected Files** | `backend/src/__tests__/auth.test.ts` (new) |
| **Dependencies** | CHG-006, CHG-007 |
| **Priority** | P2 |
| **Risk** | LOW — test-only |
| **Implementation Notes** | Use Jest with supertest. Test against real database (test instance). |
| **Required Tests** | Login success/failure, token expiry, unauthorized access, permission denied |
| **Validation Criteria** | All auth flows tested |
| **Rollback Strategy** | Delete test file |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

### CHG-032: Add E2E Tests for Critical User Journeys

| Field | Value |
|-------|-------|
| **Change ID** | CHG-032 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | G-T03, R29 |
| **Problem** | No E2E tests for web app. |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Create Playwright tests for: Login → Dashboard → Projects → Units → Billing → Payments → Reports. |
| **Affected Files** | `web/e2e/` (new directory) |
| **Dependencies** | CHG-002 (route protection), CHG-001 (messages) |
| **Priority** | P2 |
| **Risk** | LOW — test-only |
| **Implementation Notes** | Use Playwright (already configured in root). Test critical paths only. |
| **Required Tests** | 5+ E2E scenarios covering main workflows |
| **Validation Criteria** | All E2E tests pass |
| **Rollback Strategy** | Delete test files |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

### CHG-033: Add Security Tests

| Field | Value |
|-------|-------|
| **Change ID** | CHG-033 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | G-T04 |
| **Problem** | No security-specific tests. |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Create tests for: unauthenticated route access, unauthorized project access, token expiry, sensitive data exposure. |
| **Affected Files** | `backend/src/__tests__/security.test.ts` (new) |
| **Dependencies** | CHG-002, CHG-006, CHG-007 |
| **Priority** | P2 |
| **Risk** | LOW — test-only |
| **Implementation Notes** | Test API endpoints without tokens, with expired tokens, with wrong permissions. |
| **Required Tests** | 10+ security test cases |
| **Validation Criteria** | All security tests pass |
| **Rollback Strategy** | Delete test file |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

---

## 14. Phase 7 — Observability & Operations

### CHG-034: Add Error Tracking (Sentry)

| Field | Value |
|-------|-------|
| **Change ID** | CHG-034 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | G-OBS01, R25 |
| **Problem** | No error tracking in production. |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Add Sentry to both frontend (`web/`) and backend (`backend/`). Frontend: `@sentry/nextjs`. Backend: `@sentry/node`. |
| **Affected Files** | `web/sentry.client.config.ts`, `web/sentry.server.config.ts`, `backend/src/utils/sentry.ts` |
| **Dependencies** | None |
| **Priority** | P2 |
| **Risk** | LOW — observability only |
| **Implementation Notes** | Use Sentry SDK. Configure DSN via environment variables. |
| **Required Tests** | Error appears in Sentry dashboard |
| **Validation Criteria** | 1. Sentry initialized. 2. Errors captured. 3. Source maps uploaded. |
| **Rollback Strategy** | Remove Sentry imports |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

### CHG-035: Add CI/CD Pipeline

| Field | Value |
|-------|-------|
| **Change ID** | CHG-035 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | G-OPS01, R26 |
| **Problem** | No CI/CD pipeline. |
| **Root Cause** | Not implemented. |
| **Proposed Change** | Create `.github/workflows/ci.yml` with: typecheck, lint, test, build steps for both web and backend. |
| **Affected Files** | `.github/workflows/ci.yml` (new) |
| **Dependencies** | CHG-030, CHG-031 (tests exist) |
| **Priority** | P2 |
| **Risk** | LOW — automation |
| **Implementation Notes** | Trigger on push to main and PRs. Run typecheck, lint, test, build for both web/ and backend/. |
| **Required Tests** | Pipeline runs on push |
| **Validation Criteria** | 1. CI passes on clean code. 2. CI catches errors. |
| **Rollback Strategy** | Delete workflow file |
| **Approval Required** | Auto-approve |
| **Estimated Complexity** | Medium |

---

## 15. Phase 8 — Production Readiness

### CHG-036: Production Build Validation

| Field | Value |
|-------|-------|
| **Change ID** | CHG-036 |
| **Workstream** | A — Foundation / Build |
| **L2 Gap IDs** | Deployment readiness |
| **Problem** | Need to verify production build works end-to-end. |
| **Proposed Change** | Run full production build: `cd backend && npm run build`, `cd web && npx next build`. Verify no errors. Deploy to Vercel preview. |
| **Affected Files** | None (verification only) |
| **Dependencies** | All P0/P1 changes complete |
| **Priority** | P0 |
| **Risk** | LOW — verification |
| **Required Tests** | Full build succeeds, deploy preview works |
| **Validation Criteria** | 1. Backend build passes. 2. Web build passes. 3. Vercel deploy preview serves app. 4. API endpoints respond. |

### CHG-037: Smoke Testing

| Field | Value |
|-------|-------|
| **Change ID** | CHG-037 |
| **Workstream** | F — Testing & Operations |
| **L2 Gap IDs** | Production validation |
| **Problem** | Need to verify critical workflows in production. |
| **Proposed Change** | Manual smoke test: Login → Create Project → Create Unit → Generate Letter → Record Payment → View Report. |
| **Affected Files** | None (manual testing) |
| **Dependencies** | CHG-036 |
| **Priority** | P0 |
| **Risk** | LOW — manual verification |
| **Validation Criteria** | All critical workflows complete successfully |

---

## 16. Change Plan

| Change ID | Workstream | L2 Gap IDs | Problem | Priority | Risk | Complexity |
|-----------|------------|------------|---------|----------|------|------------|
| CHG-001 | B | G-F01, G-F12, B01 | Message/notification broken | P0 | LOW | Small |
| CHG-002 | C | G-F05, B02 | No route protection | P1 | MEDIUM | Small |
| CHG-003 | A | G-DEP01, B03 | Stale vercel.json | P0 | LOW | Small |
| CHG-004 | A | G-DEP02, B05 | Backend build missing prisma generate | P0 | LOW | Small |
| CHG-005 | A | G-DEP03, B04 | No Prisma migrations | P0 | MEDIUM | Medium |
| CHG-006 | C | G-S01, R04 | JWT expiry misconfigured | P0 | LOW | Small |
| CHG-007 | C | G-S02, R07 | Password hash exposed | P1 | LOW | Small |
| CHG-008 | C | G-S03, R30 | No account lockout | P2 | MEDIUM | Medium |
| CHG-009 | C | G-S06, R17 | Payment link spam | P1 | LOW | Small |
| CHG-010 | A | G-DEP05, R15 | CORS not configured | P1 | LOW | Small |
| CHG-011 | D | G-FIN03, R02, P0-2 | GST add-on duplication | P0 | HIGH | Medium |
| CHG-012 | D | G-FIN09, R03, P0-3 | snapshot_uses_sector_config never set | P0 | MEDIUM | Small |
| CHG-013 | D | G-FIN02, R08 | Paid detection difference | P1 | MEDIUM | Small |
| CHG-014 | D | G-FIN05, R09 | Letter payment state not updated | P1 | MEDIUM | Small |
| CHG-015 | D | G-FIN06, R20 | Unit type normalization incomplete | P2 | LOW | Small |
| CHG-016 | D | G-FIN08, R23 | Receipt snapshot not normalized | P2 | LOW | Small |
| CHG-017 | D | G-FIN04, R22 | GST name format | P2 | LOW | Small |
| CHG-018 | D | G-FIN01, R32 | Arrears rounding | P2 | LOW | Small |
| CHG-019 | A | G-D01, R24 | Migration not idempotent | P2 | MEDIUM | Large |
| CHG-020 | A | G-D02, R33 | No migration validation | P2 | LOW | Medium |
| CHG-021 | E | G-F02, R10, P1-2 | ResetPassword stub | P1 | LOW | Small |
| CHG-022 | E | G-F03, R11, P1-3 | MaintenanceRateModal stub | P1 | MEDIUM | Large |
| CHG-023 | B | G-F04, R12, P1-4 | ErrorBoundary not wired | P1 | LOW | Small |
| CHG-024 | E | G-F06, R38 | Dashboard any[] type | P2 | LOW | Small |
| CHG-025 | E | G-F07, R39 | Projects type duplication | P2 | LOW | Small |
| CHG-026 | E | G-F08, R36 | Payments window.history.state | P2 | LOW | Small |
| CHG-027 | E | G-F09, R37 | Suspense inconsistency | P2 | LOW | Small |
| CHG-028 | E | G-FIN13, R21 | Type assertions | P2 | LOW | Medium |
| CHG-029 | A | G-DEP04, R34 | No NEXT_PUBLIC_API_URL | P2 | LOW | Small |
| CHG-030 | F | G-T01, R16, R28 | No financial tests | P1 | LOW | Medium |
| CHG-031 | F | G-T02, R27 | No auth/RBAC tests | P2 | LOW | Medium |
| CHG-032 | F | G-T03, R29 | No E2E tests | P2 | LOW | Medium |
| CHG-033 | F | G-T04 | No security tests | P2 | LOW | Medium |
| CHG-034 | F | G-OBS01, R25 | No error tracking | P2 | LOW | Medium |
| CHG-035 | F | G-OPS01, R26 | No CI/CD | P2 | LOW | Medium |
| CHG-036 | A | Deployment | Production build validation | P0 | LOW | Medium |
| CHG-037 | F | Validation | Smoke testing | P0 | LOW | Medium |

---

## 17. P0 Remediation Plan

| Change ID | Issue | Files | Validation | Rollback |
|-----------|-------|-------|------------|----------|
| CHG-001 | Message/notification broken | `Providers.tsx` | Toast appears on action | Remove AntdAppBridge |
| CHG-003 | Stale vercel.json | `vercel.json` | Deploy preview works | Restore from git |
| CHG-004 | Backend build missing prisma generate | `backend/package.json` | `npm run build` succeeds | Revert package.json |
| CHG-005 | No Prisma migrations | `backend/prisma/migrations/` | `prisma migrate deploy` works | Delete migrations dir |
| CHG-006 | JWT expiry misconfigured | `backend/.env.example` | 15m tokens issued | Revert .env.example |
| CHG-011 | GST add-on duplication | `letterService.ts` | 1 GST add-on per letter | Revert letterService.ts |
| CHG-012 | snapshot_uses_sector_config never set | `letterService.ts` | Field is true when sector config used | Revert letterService.ts |
| CHG-036 | Production build validation | None | Build succeeds | N/A |
| CHG-037 | Smoke testing | None | Manual verification | N/A |

**Total P0 changes:** 9 (5 blockers + 2 financial + 2 validation)

---

## 18. P1 Remediation Plan

| Change ID | Issue | Files | Validation | Rollback |
|-----------|-------|-------|------------|----------|
| CHG-002 | No route protection | `layout.tsx`, `AuthGate.tsx` | Unauthenticated → login | Remove AuthGate |
| CHG-007 | Password hash exposed | `userService.ts` | No passwordHash in response | Remove select clause |
| CHG-009 | Payment link spam | `paymentLinks.ts` | Rate limit enforced | Remove rate limiter |
| CHG-010 | CORS not configured | `.env.example` | Frontend can call API | Revert .env.example |
| CHG-013 | Paid detection difference | `paymentService.ts` | Matches Desktop behavior | Revert paymentService.ts |
| CHG-014 | Letter payment state not updated | `letterService.ts` | Paid status correct after add-on change | Revert letterService.ts |
| CHG-021 | ResetPassword stub | `reset-password/page.tsx` | Form renders and submits | Revert to stub |
| CHG-022 | MaintenanceRateModal stub | `MaintenanceRateModal.tsx` | Full CRUD works | Revert to stub |
| CHG-023 | ErrorBoundary not wired | `layout.tsx` | Errors caught | Remove ErrorBoundary |
| CHG-030 | No financial tests | `financial.test.ts` | Tests pass | Delete test file |

**Total P1 changes:** 10

---

## 19. P2 Remediation Plan

| Change ID | Issue | Files | Validation | Rollback |
|-----------|-------|-------|------------|----------|
| CHG-008 | No account lockout | `authService.ts` | Lockout triggers | Remove logic |
| CHG-015 | Unit type normalization | `letterService.ts` | All variants resolve | Revert |
| CHG-016 | Receipt snapshot normalization | `paymentService.ts` | Values rounded | Revert |
| CHG-017 | GST name format | `letterService.ts` | Consistent format | Revert |
| CHG-018 | Arrears rounding | `letterService.ts` | Matches Desktop | Revert |
| CHG-019 | Migration idempotency | `migrate-sqlite-to-pg.ts` | Re-run safe | Revert |
| CHG-020 | Migration validation | `validate-migration.ts` | Script runs | Delete |
| CHG-024 | Dashboard any[] | `page.tsx` | No `any` types | Revert |
| CHG-025 | Projects types | `types/index.ts`, `projects/page.tsx` | Types consolidated | Revert |
| CHG-026 | Payments useSearchParams | `payments/page.tsx` | State preserved | Revert |
| CHG-027 | Suspense standardization | Multiple pages | No warnings | Revert |
| CHG-028 | Type assertions | Multiple pages | Zero assertions | Revert |
| CHG-029 | NEXT_PUBLIC_API_URL | `.env.example` | API calls work | Remove |
| CHG-031 | Auth/RBAC tests | `auth.test.ts` | Tests pass | Delete |
| CHG-032 | E2E tests | `e2e/` | Tests pass | Delete |
| CHG-033 | Security tests | `security.test.ts` | Tests pass | Delete |
| CHG-034 | Sentry | Config files | Errors tracked | Remove |
| CHG-035 | CI/CD | `.github/workflows/ci.yml` | Pipeline runs | Delete |

**Total P2 changes:** 18

---

## 20. P3 Remediation Plan

P3 items are **deferred** to post-production hardening. They are low-risk, low-impact improvements.

| Gap ID | Issue | Deferred Reason | Target Gate |
|--------|-------|-----------------|-------------|
| G-F10 | Import path inconsistency | Cosmetic | Post-production |
| G-F11 | AppShell initial collapse | Minor UX | Post-production |
| G-F13 | DetailedMaintenanceLetterModal not used | Not needed for parity | Post-production |
| G-FIN07 | Rate fallback missing IS NULL | Edge case | Post-production |
| G-FIN10 | Bank branch address lost | Minor data | Post-production |
| G-FIN11 | Rate normalization | Minor | Post-production |
| G-S05 | express.urlencoded extended | Minor security | Post-production |
| G-ARCH01 | Duplicate type definitions | Cleanup | Post-production |
| G-ARCH02 | Strict mode | TypeScript config | Post-production |
| G-OBS02 | No APM | Monitoring enhancement | Post-production |
| G-OPS02 | No staging | Environment separation | Post-production |
| G-T05 | Cypress dormant | Remove or use | Post-production |

**Total P3 deferred:** 12

---

## 21. Testing & Validation Strategy

### Unit Tests (CHG-030)

| Test | What | How | Pass Criteria |
|------|------|-----|---------------|
| normalizeMoney | Rounding behavior | Jest | 2 decimal places |
| getRateConfig | Rate resolution | Mock Prisma | Correct rate returned |
| getDiscountSnapshot | Discount calculation | Mock Prisma | Correct percentage/amount |
| getArrearsWithPenalty | Arrears with penalty | Mock Prisma | Matches Desktop |
| syncManagedGstAddOn | GST add-on sync | Mock Prisma | No duplicates |
| recalcLetterState | Paid status | Mock Prisma | Correct paid/unpaid |
| createBatchLetters | Letter creation | Mock Prisma | Correct finalAmount |

### Integration Tests (CHG-031)

| Test | What | How | Pass Criteria |
|------|------|-----|---------------|
| Login | Auth flow | Supertest | Token returned |
| Token refresh | Session management | Suptest | New token issued |
| Permission check | RBAC | Supertest | 403 for unauthorized |
| Project access | Multi-tenant | Supertest | Only allowed projects |

### E2E Tests (CHG-032)

| Journey | Steps | Pass Criteria |
|---------|-------|---------------|
| Login → Dashboard | Login, see dashboard | Dashboard loads |
| Create Project | Navigate, fill form, submit | Project created |
| Create Unit | Select project, add unit | Unit created |
| Generate Letter | Select unit, calculate, generate | Letter with correct amounts |
| Record Payment | Select letter, enter amount, submit | Payment recorded, letter paid |
| View Report | Navigate to reports, verify data | Report shows correct totals |

### Security Tests (CHG-033)

| Test | What | Pass Criteria |
|------|------|---------------|
| Unauthenticated access | API without token | 401 response |
| Expired token | API with expired token | 401 response |
| Wrong permissions | API with wrong role | 403 response |
| Password hash exposure | GET /api/users/:id | No passwordHash field |
| CORS | Cross-origin request | Blocked or allowed per config |

---

## 22. Rollback Strategy

### Per-Change Rollback

Every CHG has a documented rollback strategy. Most are simple file reverts via `git checkout HEAD~1 -- <file>`.

### Phase Rollback

| Phase | Rollback | Risk |
|-------|----------|------|
| Phase 0 | Delete recovery branch | NONE |
| Phase 1 | Revert individual CHGs | LOW — each is independent |
| Phase 2 | Revert security changes | LOW — no data changes |
| Phase 3 | Revert financial changes | MEDIUM — may affect calculations |
| Phase 4 | Restore migration files | MEDIUM — database state |
| Phase 5 | Revert functional changes | LOW |
| Phase 6 | Delete test files | NONE |
| Phase 7 | Remove monitoring/CI | NONE |

### Emergency Rollback

If production issues arise:
1. Revert to `pre-phase2` tag: `git checkout pre-phase2`
2. Redeploy previous version
3. Investigate and fix forward

---

## 23. Risk Acceptance / Deferred Work

| Gap ID | Issue | Reason | Impact | Mitigation | Target |
|--------|-------|--------|--------|------------|--------|
| G-F10 | Import path inconsistency | Cosmetic, no functional impact | Low | Manual code review | Post-production |
| G-F11 | AppShell initial collapse | Minor UX issue | Low | User can resize | Post-production |
| G-F13 | DetailedMaintenanceLetterModal | Not needed for feature parity | None | Calculation done inline | Post-production |
| G-FIN07 | Rate fallback missing IS NULL | Edge case when no rate found | Low | Skips unit in batch | Post-production |
| G-FIN10 | Bank branch address lost | Minor data loss | Low | Address rarely used | Post-production |
| G-FIN11 | Rate normalization | Minor inconsistency | Low | Rates still work | Post-production |
| G-S05 | express.urlencoded extended | Minor security | Low | Body parser default | Post-production |
| G-ARCH01 | Duplicate type definitions | Maintenance burden | Low | Types still correct | Post-production |
| G-ARCH02 | Strict mode | TypeScript strictness | Low | Types still valid | Post-production |
| G-OBS02 | No APM | No performance monitoring | Low | Sentry covers errors | Post-production |
| G-OPS02 | No staging | No staging environment | Medium | Manual testing | Post-production |
| G-T05 | Cypress dormant | Unused test framework | Low | Playwright used instead | Post-production |

---

## 24. Gate Exit Criteria

### P0 Exit

All P0 blockers resolved and independently validated:
- [ ] CHG-001: Message/notification system working (toast appears)
- [ ] CHG-003: vercel.json updated (deploy preview works)
- [ ] CHG-004: Backend build includes prisma generate (build succeeds)
- [ ] CHG-005: Prisma migrations created (schema applied)
- [ ] CHG-006: JWT expiry fixed (15m tokens)
- [ ] CHG-011: GST duplication fixed (1 add-on per letter)
- [ ] CHG-012: snapshot_uses_sector_config set correctly
- [ ] CHG-036: Production build validated
- [ ] CHG-037: Smoke testing passed

### P1 Exit

All P1 issues resolved or explicitly approved as deferred:
- [ ] CHG-002: Route protection working
- [ ] CHG-007: Password hash not exposed
- [ ] CHG-009: Payment link rate limiting active
- [ ] CHG-010: CORS configured
- [ ] CHG-013: Paid detection matches Desktop
- [ ] CHG-014: Payment state recalculated after add-on changes
- [ ] CHG-021: ResetPassword fully implemented
- [ ] CHG-022: MaintenanceRateModal fully implemented
- [ ] CHG-023: ErrorBoundary wired
- [ ] CHG-030: Financial unit tests passing

### "Done" Means

```
Implemented
  +
Tested
  +
Validated
  +
Reviewed
  +
Rollback understood
```

---

## 25. Required Evidence for Implementation Gate

Before proceeding to implementation, the following evidence must be available:

| Evidence | Source | Status |
|----------|--------|--------|
| L2 Gap Register | `docs/GATE_L2_GAP_RISK_ASSESSMENT.md` | ✅ Available |
| L1 Baseline | `docs/GATE_L1_CURRENT_STATE_BASELINE.md` | ✅ Available |
| Recovery Plan | This document | ✅ Available |
| Clean git state | `git status` | ✅ Verified |
| Electron build passes | `npm run typecheck` | ✅ Verified |
| Next.js build passes | `cd web && npx next build` | ✅ Verified |

---

## 26. Gate Decision

```
GATE L3 STATUS: PASS
```

**Rationale:** All 47 L2 gaps are classified, sequenced, and assigned to 37 change items across 6 workstreams and 8 phases. Dependencies are mapped. Validation criteria are explicit. Rollback strategies are documented. No unknown dependencies or evidence gaps remain. The recovery plan is sufficiently complete and actionable to safely begin controlled implementation.

**Condition:** Implementation must follow the phased sequence. Phase 1 (P0 blockers) must complete before Phase 2-8. No skipping phases.

---

## Final Response

```
L3 STATUS: PASS

TOTAL CHANGE ITEMS: 37
P0 CHANGE ITEMS: 9 (5 blockers + 2 financial + 2 validation)
P1 CHANGE ITEMS: 10
P2 CHANGE ITEMS: 18
P3 CHANGE ITEMS: 12 (deferred)

WORKSTREAMS:
- A: Foundation / Build (8 items)
- B: UI Infrastructure (3 items)
- C: Auth & Security (5 items)
- D: Financial Correctness (8 items)
- E: Functional Completion (10 items)
- F: Testing & Operations (10 items)

CRITICAL DEPENDENCIES:
- CHG-005 (Prisma migrations) → CHG-011 (GST fix) → CHG-013 (paid detection)
- CHG-001 (AntdAppBridge) → CHG-002 (route protection) → CHG-021 (ResetPassword)
- CHG-004 (prisma generate) → CHG-005 (migrations) → CHG-002 (auth depends on DB)

P0 BLOCKER RECOVERY:
- CHG-001: AntdAppBridge in Providers.tsx (Small)
- CHG-003: Delete/replace vercel.json (Small)
- CHG-004: Add prisma generate to build script (Small)
- CHG-005: Create initial Prisma migration (Medium)
- CHG-006: Fix JWT expiry in .env.example (Small)

FINANCIAL RECOVERY:
- CHG-011: GST duplication fix (Medium)
- CHG-012: snapshot_uses_sector_config (Small)
- CHG-013: Paid detection alignment (Small)
- CHG-014: Payment state recalculation (Small)
- CHG-015: Unit type normalization (Small)
- CHG-016: Receipt normalization (Small)
- CHG-017: GST name format (Small)
- CHG-018: Arrears rounding (Small)

SECURITY RECOVERY:
- CHG-006: JWT expiry (15m)
- CHG-007: Password hash exclusion
- CHG-008: Account lockout
- CHG-009: Payment link rate limiting
- CHG-010: CORS configuration

MIGRATION RECOVERY:
- CHG-019: Script idempotency
- CHG-020: Validation script

DEPLOYMENT RECOVERY:
- CHG-003: vercel.json (delete)
- CHG-004: prisma generate (build script)
- CHG-005: Prisma migrations (create)
- CHG-010: CORS (env config)
- CHG-029: NEXT_PUBLIC_API_URL
- CHG-036: Production build validation

TOP IMPLEMENTATION PHASE:
Phase 1 — P0 Blocker Resolution (CHG-001, CHG-003, CHG-004, CHG-005, CHG-006)

DOCUMENT CREATED:
docs/GATE_L3_RECOVERY_IMPROVEMENT_PLAN.md

GATE DECISION:
PASS

RECOMMENDED NEXT STEP:
Controlled Implementation — begin Phase 1 with CHG-001 (AntdAppBridge)
```
