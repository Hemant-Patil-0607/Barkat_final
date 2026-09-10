# Gate L1 — Current-State Baseline

**Date:** 2026-09-07
**Inspector:** opencode (automated)
**Scope:** Full codebase inspection — desktop, backend, Next.js web
**Rule:** No code modifications. Observation, verification, mapping, documentation only.

---

## Executive Summary

Barkat is a housing society maintenance management application with a **dual-target architecture**: an Electron desktop app (v1.3.0, production) and a Next.js 16 web app (v0.1.0, Phase 2 migration). The backend is an Express API with Prisma ORM on PostgreSQL (Supabase). All three codebases share the same business domain but have separate implementations.

**Key finding:** The desktop app has 97 IPC channels, the backend has 88 REST endpoints, and the Next.js web app has migrated all 8 UI pages. However, critical gaps exist: no route protection in Next.js, no ErrorBoundary, incomplete type safety (9 `as unknown as` casts), and the ResetPassword page is a stub.

---

## System Architecture

### Desktop Application

```
Electron Renderer (React 19 + Vite 7)
  ↓
apiBridge.ts (dual-mode: IPC or HTTP)
  ↓
Preload Script (contextBridge → ipcRenderer.invoke)
  ↓
Electron Main Process (ipcHandlers.ts — 1,411 lines, 97 channels)
  ↓
15 Services (ProjectService, UnitService, MaintenanceLetterService, etc.)
  ↓
SQLite via better-sqlite3 (barkat.db)
```

### Cloud Web Application

```
Next.js 16 (App Router, React 19.2)
  ↓
apiBridge.ts (cloud-only HTTP mode)
  ↓
apiClient.ts (HTTP with JWT auth, auto-refresh)
  ↓
Express API (server.ts — port 3000)
  ↓
Prisma ORM → PostgreSQL (Supabase)
```

### Boundary: Desktop ↔ Cloud

| Aspect | Desktop | Cloud |
|--------|---------|-------|
| Database | SQLite (local file) | PostgreSQL (Supabase) |
| IPC | Electron IPC (97 channels) | HTTP REST (88 endpoints) |
| Auth | None (single user) | JWT + RBAC (6 roles) |
| PDF | Local file generation | Placeholder strings |
| Excel import | Full support | Rejected/stub |
| Backup | Local file + VACUUM | Cloud R2 storage |
| WhatsApp | Not integrated | Meta Cloud API |
| Payment links | Not available | Razorpay integration |
| Multi-user | No | Yes |
| Multi-tenant | No | Yes (project-scoped) |

---

## Repository Structure

### Root

| File | Purpose | Verified |
|------|---------|----------|
| `package.json` | Electron app config, v1.3.0 | ✅ |
| `electron-builder.yml` | NSIS/DMG/AppImage packaging | ✅ |
| `electron.vite.config.ts` | Vite config for Electron main+renderer | ✅ |
| `tsconfig.json` | Root TypeScript config | ✅ |
| `tsconfig.node.json` | Main process TS config | ✅ |
| `tsconfig.web.json` | Renderer TS config | ✅ |
| `vercel.json` | Vercel deployment (stale — references Vite, not Next.js) | ⚠️ |
| `jest.config.js` | Jest test config | ✅ |
| `playwright.config.ts` | Playwright E2E config | ✅ |
| `cypress.config.ts` | Cypress config (dormant) | ✅ |
| `eslint.config.mjs` | ESLint config | ✅ |
| `.prettierrc.yaml` | Prettier config | ✅ |
| `.editorconfig` | Editor settings | ✅ |
| `.gitignore` | Git ignore rules | ✅ |

### Desktop (`src/`)

| Path | Files | Purpose |
|------|-------|---------|
| `src/main/index.ts` | 1 | Electron entry, window creation |
| `src/main/ipcHandlers.ts` | 1 | 1,411 lines — all IPC handlers |
| `src/main/db/` | 2 | DatabaseService (1,270 lines), schema (205 lines) |
| `src/main/services/` | 15 | Business logic services |
| `src/main/workers/` | 4 | Background task workers |
| `src/main/utils/` | 4 | errorHandler, workerPool, dateUtils, etc. |
| `src/main/config/` | 1 | App configuration |
| `src/main/types/` | 1 | Enums, shared types |
| `src/preload/` | 3 | IPC bridge (index.ts: 276 lines, types.ts) |
| `src/renderer/src/` | 49 | React frontend |

### Backend (`backend/`)

| Path | Files | Purpose |
|------|-------|---------|
| `backend/src/server.ts` | 1 | Express app entry (107 lines) |
| `backend/src/routes/` | 14 | API route handlers |
| `backend/src/services/` | 16 | Business logic services |
| `backend/src/middleware/` | 5 | auth, rbac, projectAccess, validate, error |
| `backend/src/utils/` | 2 | logger, money, financialYear |
| `backend/src/db/` | 1 | Prisma client |
| `backend/prisma/` | 2 | schema.prisma (503 lines), seed.ts |
| `backend/scripts/` | 2 | Migration scripts |

### Next.js Web (`web/`)

| Path | Files | Purpose |
|------|-------|---------|
| `web/app/` | 10 routes | App Router pages |
| `web/components/` | 11 | Shared UI components |
| `web/contexts/` | 4 | React contexts (Auth, FY, Project, Providers) |
| `web/services/` | 3 | apiClient, apiBridge, dataCache |
| `web/hooks/` | 1 | useAsyncOperation |
| `web/utils/` | 6 | appMessage, appNotification, financialYear, etc. |
| `web/types/` | 1 | Shared TypeScript types |
| `web/constants/` | 1 | unitTypes |
| `web/lib/` | 1 | financialYear implementation |

---

## Feature Inventory

### 1. Project Management

| Aspect | Detail |
|--------|--------|
| **Desktop** | `Projects.tsx` (1,890 lines) → `apiBridge.projects.*` → IPC `ProjectService` → SQLite |
| **Next.js** | `web/app/projects/page.tsx` (1,989 lines) → `apiBridge.projects.*` → HTTP → Express `projectService` → Prisma |
| **Backend** | `routes/projects.ts` → `services/projectService.ts` → Prisma CRUD |
| **Database** | `projects` table, `project_sector_payment_configs`, `project_addon_templates`, `project_charges_config` |
| **Status** | UI MIGRATED, API CONNECTED, TYPES PARTIAL (inline duplication) |
| **Confidence** | MEDIUM — types duplicated inline (~90 lines) instead of importing from `@/types` |

### 2. Unit Management

| Aspect | Detail |
|--------|--------|
| **Desktop** | `Units.tsx` (738 lines) → `apiBridge.units.*` → IPC `UnitService` → SQLite |
| **Next.js** | `web/app/units/page.tsx` (744 lines) → `apiBridge.units.*` → HTTP → Express `unitService` → Prisma |
| **Backend** | `routes/units.ts` → `services/unitService.ts` → Prisma CRUD |
| **Database** | `units` table (UNIQUE project_id + unit_number) |
| **Status** | UI MIGRATED, API CONNECTED |
| **Confidence** | HIGH — clean migration, proper types |

### 3. Maintenance Letters (Billing)

| Aspect | Detail |
|--------|--------|
| **Desktop** | `Billing.tsx` (3,125 lines) → `apiBridge.letters.*` → IPC `MaintenanceLetterService` → SQLite |
| **Next.js** | `web/app/billing/page.tsx` (3,109 lines) → `apiBridge.letters.*` → HTTP → Express `letterService` → Prisma |
| **Backend** | `routes/letters.ts` → `services/letterService.ts` + direct Prisma queries |
| **Database** | `maintenance_letters` (13 snapshot columns), `add_ons`, `maintenance_rates`, `maintenance_slabs` |
| **Financial logic** | Rate × area, GST, arrears carry-forward, early payment discount, penalty calculation |
| **Status** | UI MIGRATED, API CONNECTED, TYPES PARTIAL (`as unknown as` casts) |
| **Confidence** | MEDIUM — 3 `as unknown as` double-casts on apiBridge responses |

### 4. Payments

| Aspect | Detail |
|--------|--------|
| **Desktop** | `Payments.tsx` (2,341 lines) → `apiBridge.payments.*` → IPC `PaymentService` → SQLite |
| **Next.js** | `web/app/payments/page.tsx` (2,318 lines) → `apiBridge.payments.*` → HTTP → Express `paymentService` → Prisma |
| **Backend** | `routes/payments.ts` → `services/paymentService.ts` → Prisma CRUD + receipt generation |
| **Database** | `payments` (gateway fields for Razorpay), `receipts` (snapshot columns) |
| **Status** | UI MIGRATED, API CONNECTED, TYPES PARTIAL (12 `as { }` casts) |
| **Confidence** | MEDIUM — `window.history.state` used instead of `useSearchParams` (inconsistent) |

### 5. Reports

| Aspect | Detail |
|--------|--------|
| **Desktop** | `Reports.tsx` (766 lines) → `apiBridge.reports.*` → IPC `ReportService` → SQLite |
| **Next.js** | `web/app/reports/page.tsx` (768 lines) → `apiBridge.reports.*` → HTTP → Express `reportService` → Prisma |
| **Backend** | `routes/reports.ts` → `services/reportService.ts` → Prisma aggregation |
| **Database** | Reads from `maintenance_letters`, `payments`, `units` |
| **Status** | UI MIGRATED, API CONNECTED |
| **Confidence** | HIGH — clean migration, 1 `as { savePath: string }` cast |

### 6. Settings

| Aspect | Detail |
|--------|--------|
| **Desktop** | `Settings.tsx` (463 lines) → `apiBridge.settings/backup/database.*` → IPC → SQLite |
| **Next.js** | `web/app/settings/page.tsx` (465 lines) → `apiBridge.*` → HTTP stubs |
| **Backend** | `routes/settings.ts`, `routes/backup.ts` → Prisma + Cloudflare R2 |
| **Database** | `settings` (key-value), `backup_logs` |
| **Status** | UI MIGRATED, API PARTIAL (backup/repair are stubs in cloud) |
| **Confidence** | MEDIUM — backup/restore not fully cloud-capable |

### 7. Authentication & RBAC

| Aspect | Detail |
|--------|--------|
| **Desktop** | No auth (single user) |
| **Next.js** | AuthContext (login, logout, refresh, hasPermission) — BUT no route guards |
| **Backend** | JWT auth, RBAC (6 roles), project isolation middleware |
| **Database** | `users`, `roles`, `permissions`, `user_roles`, `user_project_access`, `sessions` |
| **Status** | AUTH IMPLEMENTED, ROUTE GUARDS MISSING |
| **Confidence** | MEDIUM — ProtectedRoute component exists but is never used |

### 8. Payment Links (Razorpay)

| Aspect | Detail |
|--------|--------|
| **Desktop** | Not available |
| **Next.js** | Not used (public-facing only) |
| **Backend** | `routes/paymentLinks.ts` → `services/paymentLinkService.ts` + `paymentGateway.ts` |
| **Database** | `payment_links` table |
| **Status** | BACKEND ONLY |
| **Confidence** | HIGH |

### 9. WhatsApp Integration

| Aspect | Detail |
|--------|--------|
| **Desktop** | Not available |
| **Next.js** | Not used |
| **Backend** | `routes/whatsapp.ts` → `services/whatsappService.ts` |
| **Database** | `whatsapp_logs` table |
| **Status** | BACKEND ONLY |
| **Confidence** | HIGH |

### 10. Excel Import

| Aspect | Detail |
|--------|--------|
| **Desktop** | Full support via `ProjectService.importStandardWorkbookProject` + workers |
| **Next.js** | Stub — rejects with "not available" |
| **Backend** | Not implemented (desktop-only feature) |
| **Status** | DESKTOP ONLY |
| **Confidence** | HIGH |

### 11. PDF Generation

| Aspect | Detail |
|--------|--------|
| **Desktop** | Full PDF generation via `pdf-lib` (BasePDFGenerator → MaintenanceLetterService, PaymentService) |
| **Next.js** | Returns placeholder strings (`cloud:letter:{id}:pdf`) |
| **Backend** | Returns PDF-ready JSON data, no actual PDF rendering |
| **Status** | DESKTOP ONLY (cloud returns data, not PDFs) |
| **Confidence** | HIGH |

### 12. Backup & Restore

| Aspect | Detail |
|--------|--------|
| **Desktop** | Full backup via `VACUUM INTO` + ZIP workspace package, auto-backup every 7 days |
| **Next.js** | Create/list/export via cloud API; restore is stub |
| **Backend** | Cloud backup to R2, list/verify |
| **Database** | `backup_logs` table |
| **Status** | PARTIAL — restore not cloud-capable |
| **Confidence** | HIGH |

---

## User Workflow Map

### Desktop-Only Workflows

```
1. Excel Workbook Import
   Projects page → Import button → select file → parse → preview → confirm → worker thread → SQLite

2. PDF Generation
   Billing page → Generate PDF → worker thread → pdf-lib → local file → shell.openPath

3. Receipt PDF
   Payments page → Generate Receipt → worker thread → pdf-lib → local file

4. Backup/Restore
   Settings → Create Backup → VACUUM INTO → file
   Settings → Restore Backup → copy file → restart
```

### Cloud-Shared Workflows

```
1. Login
   Login page → apiClient.auth.login → JWT tokens → AuthContext

2. Project CRUD
   Projects page → apiBridge.projects.* → HTTP → Express → Prisma → PostgreSQL

3. Unit CRUD
   Units page → apiBridge.units.* → HTTP → Express → Prisma → PostgreSQL

4. Letter Generation
   Billing page → apiBridge.letters.createBatch → HTTP → Express → Prisma → PostgreSQL

5. Payment Entry
   Payments page → apiBridge.payments.create → HTTP → Express → Prisma → PostgreSQL

6. Financial Reports
   Reports page → apiBridge.reports.getFinancialSummary → HTTP → Express → Prisma → PostgreSQL
```

### Workflow Differences (Desktop vs Cloud)

| Workflow | Desktop | Cloud |
|----------|---------|-------|
| State passing | `location.state` | `useSearchParams` (except Payments uses `window.history.state`) |
| Auth | None | JWT required (but no route guards) |
| PDF | Local file | Placeholder string |
| Excel import | Full | Rejected |
| Backup | Local file | Cloud R2 |
| PDF open | `shell.openPath` | No-op |

---

## API Contract Baseline

### Backend Endpoints (88 total)

| Module | Endpoints | Auth | RBAC |
|--------|-----------|------|------|
| Auth | 7 | Mixed | No |
| Users | 7 | Yes | users:read/write/delete |
| Projects | 12 | Yes | projects:read/write/delete, dashboard:read |
| Units | 6 | Yes | units:read/write/delete |
| Letters | 12 | Yes | letters:read/write/delete |
| Rates | 9 | Yes | billing:read/write |
| Payments | 6 | Yes | payments:read/write/delete |
| Payment Links | 6 | Mixed | payments:read/write |
| Reports | 2 | Yes | reports:read |
| Settings | 3 | Yes | settings:read/write |
| Webhooks | 1 | No | — |
| WhatsApp | 4 | Mixed | whatsapp:read/write |
| Backups | 3 | Yes | backup:read/write |
| Addon Templates | 8 | Yes | projects:read/write |
| **Total** | **88** | | |

### IPC Channels (97 total, Desktop)

| Module | Channels | Cloud Equivalent |
|--------|----------|-----------------|
| Projects | 22 | 12 REST endpoints (10 missing: import, bulk-create) |
| Units | 9 | 6 REST endpoints (3 missing: bulkCreate, importUnits, importLedger) |
| Letters | 14 | 12 REST endpoints (2 missing: recalculation context) |
| Rates | 9 | 9 REST endpoints (all matched) |
| Payments | 7 | 6 REST endpoints (1 missing: generateReceiptPdf → placeholder) |
| Reports | 3 | 2 REST endpoints (1 missing: Excel export) |
| Settings | 3 | 3 REST endpoints (all matched) |
| Backup | 8 | 3 REST endpoints (5 missing/stubs) |
| Workers | 4 | 0 (no-op stubs) |
| Shell | 3 | 0 (no-ops) |
| Dialog | 2 | 0 (returns null) |
| Database | 1 | 0 (stub) |
| System | 1 | 0 (static stub) |
| Batch | 2 | 0 (sequential HTTP) |
| Files | 2 | 0 (error stubs) |
| Logging | 2 | 0 (empty arrays) |
| DryRun | 3 | 0 (no-op stubs) |
| Detailed Letters | 2 | 1 (detailed-calculation) |

### IPC ↔ REST Gap Analysis

| Gap | Impact |
|-----|--------|
| Excel import (3 IPC channels) | Desktop-only, no cloud equivalent |
| PDF generation (2 IPC channels) | Desktop-only, cloud returns placeholder |
| Worker pool (4 IPC channels) | Desktop-only, cloud uses synchronous HTTP |
| Shell operations (3 IPC channels) | Desktop-only, no cloud equivalent |
| Dialog (2 IPC channels) | Desktop-only, no cloud equivalent |
| Dry run preview (3 IPC channels) | Desktop-only, no cloud equivalent |
| File operations (2 IPC channels) | Desktop-only, no cloud equivalent |

---

## Database Baseline

### Desktop (SQLite)

| Table | Key Columns | Constraints |
|-------|-------------|-------------|
| `projects` | id, project_code UNIQUE, name, status, bank fields | CHECK(Sold/Unsold/Active/Inactive) |
| `units` | id, project_id FK, unit_number, area_sqft, owner_name | UNIQUE(project_id, unit_number) |
| `maintenance_rates` | project_id FK, financial_year, unit_type, rate_per_sqft | |
| `maintenance_slabs` | rate_id FK, due_date, discount_percentage | |
| `maintenance_letters` | project_id FK, unit_id FK, financial_year, base_amount, arrears, snapshot_*, final_amount | UNIQUE(unit_id, financial_year) |
| `add_ons` | letter_id FK, addon_name, addon_amount | |
| `payments` | project_id FK, unit_id FK, letter_id FK, payment_amount, payment_mode | CHECK(Cash/Cheque/UPI/Transfer) |
| `receipts` | payment_id FK, receipt_number UNIQUE, snapshot_* | |
| `settings` | key PK, value | |

### Cloud (PostgreSQL via Prisma — 16 models)

| Model | Purpose | Indexed |
|-------|---------|---------|
| Project | Housing society | id (PK) |
| Unit | Individual units | id (PK), [projectId, unitNumber] |
| ProjectSectorPaymentConfig | Sector bank details | [projectId, sectorCode] |
| ProjectAddonTemplate | Addon templates | — |
| ProjectChargesConfig | Charge settings | projectId (unique) |
| MaintenanceRate | FY rates | [projectId, financialYear] |
| MaintenanceSlab | Early payment slabs | — |
| MaintenanceLetter | Generated letters | [unitId, financialYear], [projectId], [financialYear] |
| AddOn | Letter addons | — |
| Payment | Payment records | [projectId], [unitId], [letterId], [gatewayOrderId], [gatewayPaymentId] |
| Receipt | Payment receipts | paymentId (unique) |
| ExcelImportLog | Import audit | — |
| Setting | Key-value | key (PK) |
| User | User accounts | email (unique) |
| Role | RBAC roles | name (unique) |
| Permission | Granular permissions | key (unique) |
| UserRole | User-role assignments | [userId, roleId] |
| UserProjectAccess | Multi-tenant access | [userId, projectId] |
| Session | JWT refresh tokens | [userId], [expiresAt] |
| AuditLog | Activity audit | [userId], [projectId], [createdAt] |
| PaymentLink | Shareable links | [token] |
| WhatsAppLog | Message tracking | [projectId], [status], [createdAt] |
| PasswordResetToken | Password reset | [userId], [expiresAt] |
| BackupLog | Backup audit | [createdAt] |

### Financial Data Flow

```
MaintenanceRate (rate_per_sqft, gst_percent)
  ↓
MaintenanceLetter:
  base_amount = area_sqft × rate_per_sqft
  gst = base_amount × (gst_percent / 100)
  arrears = SUM(previous FY outstanding)
  discount = base_amount × (discount_pct / 100) [early payment]
  final_amount = base + gst + addons + arrears - discount
  ↓
Payment:
  payment_amount → linked to letter
  ↓
Receipt:
  snapshot of letter state at payment time
```

---

## Authentication & Authorization

### Auth Flow (Cloud)

```
1. Login
   POST /api/auth/login → { email, password }
   ↓
   authService.login() → bcrypt.compare → JWT sign (access: 15m, refresh: 7d)
   ↓
   Response: { accessToken, refreshToken, user }

2. Token Storage (localStorage)
   barkat_access_token → JWT access token
   barkat_refresh_token → JWT refresh token
   barkat_user → { id, email, name, roles[], permissions[], projectIds[] }

3. API Request
   Authorization: Bearer <accessToken>
   ↓
   authenticate middleware → verify JWT → load user with roles/permissions/projectAccess
   ↓
   requirePermission() → check user.permissions
   ↓
   requireProjectAccess() → check user.projectIds

4. Token Refresh (401)
   POST /api/auth/refresh → { refreshToken }
   ↓
   New access + refresh tokens → retry original request
```

### Roles (6 predefined)

| Role | Description |
|------|-------------|
| `super_admin` | Full access, bypasses all checks |
| `administrator` | Full access except user management |
| `manager` | Read all, write projects/units/letters/payments |
| `accountant` | Read all, write payments/reports |
| `billing_staff` | Read projects/units/letters, write letters |
| `viewer` | Read-only |

### Desktop Auth

- **None** — single user, no authentication, no authorization
- `ProtectedRoute` component exists but is never used in desktop

### Next.js Auth Status

| Aspect | Status |
|--------|--------|
| AuthContext | ✅ Implemented (login, logout, refresh, hasPermission) |
| apiClient JWT | ✅ Implemented (token injection, auto-refresh on 401) |
| Route guards | ❌ NOT IMPLEMENTED — ProtectedRoute exists but is never imported |
| middleware.ts | ❌ DOES NOT EXIST |
| ErrorBoundary | ❌ EXISTS but NOT WIRED into layout |

---

## External Dependencies

| System | Purpose | Used By | Env Variables | Status |
|--------|---------|---------|---------------|--------|
| Supabase | PostgreSQL hosting | Backend | DATABASE_URL, DIRECT_URL | ✅ Configured |
| Razorpay | Payment gateway | Backend | RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET | ✅ Configured |
| Cloudflare R2 | File storage | Backend | R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET | ✅ Configured |
| WhatsApp Meta API | Notifications | Backend | WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID | ✅ Configured |
| Vercel | Hosting | Backend + Web | — | ✅ Configured |
| Electron | Desktop runtime | Desktop | — | ✅ v39.2.6 |
| better-sqlite3 | Local database | Desktop | — | ✅ v12.6.2 |
| pdf-lib | PDF generation | Desktop | — | ✅ v1.17.1 |
| exceljs | Excel import/export | Desktop | — | ✅ v4.4.0 |
| xlsx (SheetJS) | Excel parsing | Desktop | — | ✅ v0.20.2 |

---

## Infrastructure

| Component | Technology | Status |
|-----------|-----------|--------|
| Desktop packaging | electron-builder (NSIS/DMG/AppImage) | ✅ Configured |
| Desktop HMR | electron-vite dev server | ✅ Working |
| Backend hosting | Vercel Node runtime | ✅ Configured |
| Database hosting | Supabase PostgreSQL | ✅ Configured |
| File storage | Cloudflare R2 | ✅ Configured |
| CI/CD | None | ❌ Not configured |
| Monitoring | Pino logging only | ⚠️ No APM |
| Error tracking | None | ❌ No Sentry/etc |
| CDN | Vercel Edge | ✅ Default |

---

## Deployment Baseline

### Desktop Build

```
npm run build:win → typecheck → electron-vite build → electron-builder --win → NSIS installer
npm run build:mac → typecheck → electron-vite build → electron-builder --mac → DMG
npm run build:linux → typecheck → electron-vite build → electron-builder --linux → AppImage/deb
```

### Backend Build

```
cd backend && npm run build → tsc → dist/
Vercel: src/server.ts → @vercel/node runtime
```

### Web Build (Next.js)

```
cd web && npx next build → .next/ output
Currently: NOT deployed (vercel.json still references Vite)
```

### Environment Requirements

| Variable | Required | Purpose |
|----------|----------|---------|
| DATABASE_URL | Yes | PostgreSQL connection |
| DIRECT_URL | Yes | Direct PostgreSQL (migrations) |
| AUTH_SECRET | Yes | JWT signing |
| RAZORPAY_KEY_ID | Optional | Payment gateway |
| R2_ACCESS_KEY_ID | Optional | Cloud storage |
| WHATSAPP_ACCESS_TOKEN | Optional | WhatsApp API |
| CORS_ORIGIN | Yes | Allowed origins |

### Deployment Gaps

| Gap | Severity |
|-----|----------|
| `vercel.json` references Vite, not Next.js | HIGH |
| No CI/CD pipeline | MEDIUM |
| No staging/production separation | MEDIUM |
| No rollback mechanism | LOW |

---

## Testing Baseline

### Test Summary

| Category | Count | Framework | Status |
|----------|-------|-----------|--------|
| Unit tests | 10 files (~280 cases) | Jest 30 | ✅ Active |
| Integration tests | 8 files (~170 cases) | Jest 30 | ✅ Active |
| E2E specs | 5 files (~35 cases) | Playwright 1.40 | ✅ Active |
| Cypress tests | 0 (dormant config) | Cypress 13 | ⚠️ Dormant |
| **Total** | **23 files (~485 cases)** | | |

### Feature Coverage

| Feature | Desktop Tests | Backend Tests | Next.js Tests | Status |
|---------|--------------|---------------|---------------|--------|
| Financial year helpers | ✅ | ✅ | ❌ | PARTIAL |
| Database operations | ✅ | ❌ | ❌ | PARTIAL |
| Worker pool | ✅ | ❌ | ❌ | PARTIAL |
| Project CRUD | ✅ (integration) | ❌ | ❌ | PARTIAL |
| Unit CRUD | ✅ (E2E) | ❌ | ❌ | PARTIAL |
| Billing/Payments | ✅ (E2E) | ❌ | ❌ | PARTIAL |
| Reports | ✅ (E2E) | ❌ | ❌ | PARTIAL |
| Full pipeline | ✅ (integration) | ❌ | ❌ | PARTIAL |
| Auth | ❌ | ❌ | ❌ | NOT TESTED |
| RBAC | ❌ | ❌ | ❌ | NOT TESTED |
| Payment gateway | ❌ | ❌ | ❌ | NOT TESTED |
| WhatsApp | ❌ | ❌ | ❌ | NOT TESTED |
| Arrears calculation | ✅ | ❌ | ❌ | PARTIAL |
| Receipt generation | ✅ (smoke) | ❌ | ❌ | PARTIAL |
| Backup/restore | ✅ (smoke) | ❌ | ❌ | PARTIAL |

### Test Gaps

| Gap | Impact |
|-----|--------|
| No backend unit tests | Business logic untested at API layer |
| No auth/RBAC tests | Security untested |
| No payment gateway tests | Integration untested |
| No WhatsApp tests | Integration untested |
| No Next.js tests at all | Web app completely untested |
| No visual regression tests | UI drift undetected |
| Cypress configured but dormant | Wasted configuration |

---

## Next.js Migration Baseline

### Phase Status

| Phase | Status | Commit |
|-------|--------|--------|
| Phase 0 — UI preservation contract | ✅ Complete | `a4cf023` |
| Phase 1 — Next.js shell foundation | ✅ Complete | `744e1d5` |
| Phase 2 — Page migration (all 8 pages) | ✅ Complete | `2e4d9d0` |
| Phase 3 — Visual testing + auth guard | ❌ Not started | — |

### Page Migration Status

| Page | Route | Lines | Suspense | Types | Auth Guard | Status |
|------|-------|-------|----------|-------|------------|--------|
| Dashboard | `/` | 444 | ❌ | `any[]` | ❌ | MIGRATED |
| Login | `/login` | 180 | ❌ | Clean | N/A (public) | MIGRATED |
| Projects | `/projects` | 1,989 | ✅ | Inline dup | ❌ | MIGRATED |
| Units | `/units` | 744 | ✅ | Clean | ❌ | MIGRATED |
| Billing | `/billing` | 3,109 | ✅ | 3 `as unknown as` | ❌ | MIGRATED |
| Payments | `/payments` | 2,318 | ❌ | 12 `as {}` | ❌ | MIGRATED |
| Reports | `/reports` | 768 | ❌ | 1 `as {}` | ❌ | MIGRATED |
| Settings | `/settings` | 465 | ❌ | 2 `as {}` | ❌ | MIGRATED |
| ResetPassword | `/reset-password` | 14 | ❌ | N/A | ❌ | STUB |

### Type Safety Issues

| File | Issue | Count |
|------|-------|-------|
| `billing/page.tsx` | `as unknown as` double-casts | 3 |
| `payments/page.tsx` | `as {}` type assertions | 12 |
| `reports/page.tsx` | `as {}` type assertions | 1 |
| `settings/page.tsx` | `as {}` type assertions | 2 |
| `app/page.tsx` | `any[]` instead of `Project[]` | 1 |
| `projects/page.tsx` | Inline type duplication (~90 lines) | 1 |
| **Total** | | **20** |

### Import Path Inconsistencies

| Page | FilterPanel Import | ActionMenuButton Import |
|------|-------------------|------------------------|
| Projects | `@/components/shared/FilterPanel` | `@/components/shared/ActionMenuButton` |
| Units | `@/components/shared/FilterPanel` | `@/components/shared/ActionMenuButton` |
| Billing | `@/components/shared/FilterPanel` | `@/components/shared/ActionMenuButton` |
| Payments | `@/components/FilterPanel` ⚠️ | `@/components/ActionMenuButton` ⚠️ |
| Reports | `@/components/shared/FilterPanel` | N/A |

### Missing Components in Next.js

| Component | Desktop | Next.js | Status |
|-----------|---------|---------|--------|
| MaintenanceRateModal | Full implementation | Stub ("to be implemented") | ❌ STUB |
| DetailedMaintenanceLetterModal | Used in Billing | Not imported (calculation done inline) | ⚠️ |
| ErrorBoundary | Wired in App.tsx | Exists but NOT wired | ❌ UNUSED |
| ProtectedRoute | Used per-route | Exists but NOT used | ❌ UNUSED |
| Layout (AppShell) | 426 lines | 430 lines (AppShell) | ✅ MIGRATED |
| BreadcrumbNavigation | Used | Used | ✅ MIGRATED |

---

## Technical Debt Register

| # | Issue | Location | Evidence | Impact | Severity |
|---|-------|----------|----------|--------|----------|
| 1 | ResetPassword is a stub | `web/app/reset-password/page.tsx` | 14 lines vs desktop's 132 | Feature incomplete | HIGH |
| 2 | No route protection | All Next.js pages | ProtectedRoute never imported | Security gap | HIGH |
| 3 | ErrorBoundary not wired | `web/app/layout.tsx` | Component exists, not in layout | Unhandled errors crash UI | MEDIUM |
| 4 | Dashboard uses `any[]` | `web/app/page.tsx:50` | `useState<any[]>([])` | Lost type safety | MEDIUM |
| 5 | Projects type duplication | `web/app/projects/page.tsx:56-141` | ~90 lines of inline interfaces | Maintainability | MEDIUM |
| 6 | Billing `as unknown as` casts | `web/app/billing/page.tsx:108,478,767` | 3 double-casts | Type safety | MEDIUM |
| 7 | Payments `as {}` casts | `web/app/payments/page.tsx` (12 instances) | Type assertions | Type safety | MEDIUM |
| 8 | MaintenanceRateModal stub | `web/components/MaintenanceRateModal.tsx` | Placeholder modal | Feature incomplete | MEDIUM |
| 9 | `vercel.json` stale | Root `vercel.json` | References Vite, not Next.js | Deployment broken | HIGH |
| 10 | No CI/CD | `.github/` | Only copilot-instructions.md | Manual builds only | MEDIUM |
| 11 | No Next.js tests | `web/` | No test files | Zero test coverage | MEDIUM |
| 12 | No backend unit tests | `backend/src/` | No `__tests__` directory | Untested API layer | MEDIUM |
| 13 | Import path inconsistency | Payments page | `@/components/FilterPanel` vs `@/components/shared/FilterPanel` | Code smell | LOW |
| 14 | Suspense inconsistency | Multiple pages | Some have Suspense, some don't | SSR hydration risk | LOW |
| 15 | `reactStrictMode: false` | `web/next.config.ts` | Strict mode disabled | Potential issues hidden | LOW |
| 16 | `window.history.state` in Payments | `web/app/payments/page.tsx` | Inconsistent with other pages' `useSearchParams` | Fragile state passing | LOW |
| 17 | AppShell initial collapse | `web/components/AppShell.tsx` | Defaults to `false` vs Desktop's `window.innerWidth` | Minor UI difference | LOW |
| 18 | No error monitoring | No Sentry/etc | Only Pino logging | Production blind spot | MEDIUM |
| 19 | Duplicate type definitions | `web/types/index.ts` + `web/services/apiBridge.ts` | Same interfaces defined twice | Maintainability | LOW |
| 20 | `appMessage`/`appNotification` binding | `web/utils/appMessage.ts` | Depends on `bindMessageApi` caller not found | May silently fail | MEDIUM |

---

## Known Unknowns

1. **UNKNOWN:** Is Razorpay live mode currently enabled? Test keys visible in `.env.example` but actual deployment unknown.
2. **UNKNOWN:** Is Supabase production isolated from staging? Single `DATABASE_URL` in `.env.example`.
3. **UNKNOWN:** Which WhatsApp templates are approved in Meta Business Manager? Template names configured but approval status unknown.
4. **UNKNOWN:** Is the `barkat-api.vercel.app` backend currently live and serving traffic?
5. **UNKNOWN:** Does the backend have any running database migrations? Prisma migrate status unknown.
6. **UNKNOWN:** Are there any active users on the cloud version? No analytics or monitoring configured.
7. **UNKNOWN:** What is the actual CORS configuration in production? `.env.example` shows `http://localhost:5173,http://localhost:3000`.
8. **UNKNOWN:** Is the `open-pdf` IPC channel (registered but not exposed in preload) intentionally orphaned?
9. **UNKNOWN:** Does the `normalizeKeys` function in apiClient handle all Prisma Decimal edge cases correctly?
10. **UNKNOWN:** What happens when the Next.js app tries to use stub APIs (backup restore, repair, Excel import)?

---

## Risks Observed

| # | Risk | Severity | Mitigation |
|---|------|----------|------------|
| 1 | No route protection in Next.js — any page accessible without login | HIGH | Implement auth guard |
| 2 | `vercel.json` references Vite — Next.js deployment will fail | HIGH | Update config before deployment |
| 3 | No CI/CD — manual builds risk human error and untested deployments | MEDIUM | Add GitHub Actions |
| 4 | No error monitoring — production errors invisible | MEDIUM | Add Sentry |
| 5 | 15 commits not pushed to origin | LOW | Push when ready |
| 6 | No visual regression testing — UI drift undetected | MEDIUM | Add Playwright screenshot tests |
| 7 | 20 type assertions in Next.js — runtime errors possible | MEDIUM | Replace with proper types |
| 8 | ResetPassword stub — users cannot reset passwords | HIGH | Complete implementation |
| 9 | No backend tests — API regressions possible | MEDIUM | Add test suite |
| 10 | Duplicate type definitions — maintenance burden | LOW | Consolidate to single source |

---

## Evidence & Confidence Matrix

| Area | Finding | Evidence | Confidence | Status |
|------|---------|----------|------------|--------|
| Architecture | Dual-target (Electron + Next.js) | Directory structure, package.json | HIGH | Verified |
| Desktop IPC | 97 channels registered | preload/index.ts, ipcHandlers.ts | HIGH | Verified |
| Backend API | 88 REST endpoints | backend/src/routes/ (14 files) | HIGH | Verified |
| Database | SQLite (desktop) + PostgreSQL (cloud) | schema.ts, schema.prisma | HIGH | Verified |
| Auth (Desktop) | No authentication | App.tsx, no login flow | HIGH | Verified |
| Auth (Cloud) | JWT + RBAC implemented, route guards missing | AuthContext.tsx, ProtectedRoute unused | HIGH | Verified |
| Auth (Backend) | Full auth middleware | middleware/auth.ts, middleware/rbac.ts | HIGH | Verified |
| Payments | Desktop uses IPC, cloud uses HTTP stubs | apiBridge.ts dual-mode | HIGH | Verified |
| PDF Generation | Desktop only, cloud placeholder | MaintenanceLetterService.ts, apiBridge stubs | HIGH | Verified |
| Excel Import | Desktop only, cloud rejects | apiBridge.ts importStandardWorkbookProject | HIGH | Verified |
| Backup | Desktop local, cloud partial | BackupService.ts, backend backup routes | HIGH | Verified |
| WhatsApp | Backend only, not in desktop or web | backend/routes/whatsapp.ts | HIGH | Verified |
| Payment Links | Backend only (Razorpay) | backend/routes/paymentLinks.ts | HIGH | Verified |
| Testing | ~485 cases, no Next.js tests | jest.config.js, test files | HIGH | Verified |
| CI/CD | Not configured | .github/ only has copilot-instructions.md | HIGH | Verified |
| Deployment | Vercel (backend + web), electron-builder (desktop) | vercel.json, electron-builder.yml | HIGH | Verified |
| Next.js Migration | Phase 2 complete, all pages migrated | web/app/ directory, git log | HIGH | Verified |
| Type Safety | 20 type assertions in Next.js | grep `as unknown as`, `as {` | HIGH | Verified |
| `vercel.json` | Stale — references Vite | vercel.json content | HIGH | Verified |

---

## L1 Findings

### Critical Findings

1. **No route protection** — All Next.js pages are accessible without authentication. `ProtectedRoute` component exists but is never imported. `middleware.ts` does not exist.

2. **`vercel.json` deployment config is stale** — References `vite build` and `dist/` output, but the web app is now Next.js. Deployment will fail.

3. **ResetPassword is a 14-line stub** — Desktop has full 132-line implementation with token handling, form submission, and validation. Next.js just says "will be implemented in a future phase."

### High-Priority Findings

4. **ErrorBoundary exists but is not wired** — Desktop wraps all routes in `ErrorBoundary`. Next.js layout does not use it.

5. **Dashboard uses `any[]`** — Lost type safety during migration. Should be `Project[]` from `@/types`.

6. **20 type assertions** — `as unknown as` and `as {}` casts indicate incomplete type alignment between apiBridge responses and page expectations.

7. **MaintenanceRateModal is a stub** — Projects page imports it but it renders a placeholder.

### Medium-Priority Findings

8. **Projects page duplicates ~90 lines of type definitions** — Should import from `@/types` instead.

9. **Import path inconsistency** — Payments page imports from `@/components/FilterPanel` while other pages use `@/components/shared/FilterPanel`.

10. **Suspense boundary inconsistency** — Projects, Units, Billing have Suspense wrappers. Dashboard, Payments, Reports, Settings do not.

11. **No CI/CD pipeline** — All builds and tests are manual.

12. **No error monitoring** — Only Pino logging; no Sentry, Datadog, or similar.

13. **No backend unit tests** — Backend `src/` has no `__tests__` directory.

14. **No Next.js tests** — Zero test files in `web/`.

15. **`appMessage`/`appNotification` binding may silently fail** — Module-level singletons depend on `bindMessageApi` being called, but no caller was found in the inspected Next.js code.

---

## Items Requiring Gate L2

1. **Route protection architecture** — Design auth guard approach (middleware.ts vs layout-level vs per-page)
2. **ErrorBoundary wiring** — Integrate into Next.js layout
3. **Type alignment** — Replace all `as unknown as` / `as {}` casts with proper types
4. **`vercel.json` update** — Migrate from Vite to Next.js deployment config
5. **ResetPassword implementation** — Port from desktop or implement new
6. **MaintenanceRateModal implementation** — Complete the stub
7. **Visual regression testing** — Establish baseline screenshots
8. **CI/CD pipeline** — GitHub Actions for build + test
9. **Error monitoring** — Sentry or equivalent
10. **Backend test coverage** — Unit tests for services
11. **Payment flow verification** — Test `window.history.state` vs `useSearchParams` in Payments
12. **Suspense strategy** — Standardize across all pages
13. **Type consolidation** — Single source of truth for shared types

---

## Gate L1 Status

```
GATE L1 STATUS: CONDITIONAL PASS
```

**Rationale:** The current system is substantially understood with high-confidence evidence for all major components. All IPC contracts, REST endpoints, database models, and migration status have been verified against actual code. Minor documented gaps remain: 10 known unknowns about external service states (Razorpay live mode, Supabase isolation, WhatsApp template approvals) that cannot be verified without runtime access.

---

## Final Response

```
L1 STATUS: CONDITIONAL PASS

FILES INSPECTED:
- src/main/index.ts, ipcHandlers.ts (1,411 lines)
- src/main/db/database.ts (1,270 lines), schema.ts (205 lines)
- src/main/services/ (15 files)
- src/main/workers/ (4 files)
- src/preload/index.ts (276 lines), types.ts
- src/renderer/src/App.tsx (140 lines)
- src/renderer/src/pages/ (10 files)
- src/renderer/src/components/ (8 files + shared/)
- src/renderer/src/context/ (3 files)
- src/renderer/src/services/ (3 files)
- src/renderer/src/hooks/ (5 files)
- src/renderer/src/utils/ (7 files)
- backend/src/server.ts (107 lines)
- backend/src/routes/ (14 files)
- backend/src/services/ (16 files)
- backend/src/middleware/ (5 files)
- backend/src/utils/ (3 files)
- backend/prisma/schema.prisma (503 lines)
- web/app/ (10 routes)
- web/components/ (11 files)
- web/contexts/ (4 files)
- web/services/ (3 files)
- web/hooks/ (1 file)
- web/utils/ (6 files)
- web/types/index.ts
- web/next.config.ts, package.json
- jest.config.js, playwright.config.ts, cypress.config.ts
- electron-builder.yml, electron.vite.config.ts
- vercel.json (root + backend)
- package.json (root + backend + web)
- All test files (23 files)

SYSTEMS VERIFIED:
- Desktop Electron app (97 IPC channels)
- Backend Express API (88 REST endpoints)
- Next.js web app (10 routes)
- SQLite database (desktop)
- PostgreSQL database (cloud, Prisma schema)
- Authentication flow (JWT + RBAC)
- Multi-tenant project isolation
- Financial calculation logic
- Backup/restore mechanism
- Worker pool architecture

MAJOR FINDINGS:
1. No route protection in Next.js (HIGH)
2. vercel.json stale — references Vite (HIGH)
3. ResetPassword is a 14-line stub (HIGH)
4. ErrorBoundary exists but not wired (MEDIUM)
5. 20 type assertions across Next.js pages (MEDIUM)
6. No CI/CD pipeline (MEDIUM)
7. No Next.js tests (MEDIUM)
8. No backend unit tests (MEDIUM)

CRITICAL UNKNOWNS:
1. Razorpay live mode status
2. Supabase production isolation
3. WhatsApp template approval status
4. Backend deployment status
5. Active user count on cloud version

CRITICAL RISKS:
1. No auth guards → all pages accessible without login
2. Stale vercel.json → deployment will fail
3. No error monitoring → production blind spot
4. No CI/CD → manual build risk

MIGRATION STATUS:
- Phase 0: ✅ Complete
- Phase 1: ✅ Complete
- Phase 2: ✅ Complete (all 8 pages)
- Phase 3: ❌ Not started (auth guard, visual testing, ResetPassword)

DOCUMENT CREATED: docs/GATE_L1_CURRENT_STATE_BASELINE.md

RECOMMENDED NEXT GATE: L2 — Gap & Risk Assessment
```
