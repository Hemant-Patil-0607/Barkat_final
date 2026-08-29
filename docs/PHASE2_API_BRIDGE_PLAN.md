# Phase 2 — API Bridge Plan

> READ-ONLY planning document. No code modified.
> Date: 2026-08-29

---

## 1. Architecture

```
                    ┌→ window.api → IPC → SQLite       (Electron/offline)
UI → apiBridge.ts ──┤
                    └→ apiClient → HTTP → Backend → PG (Cloud/browser)
```

**File:** `src/renderer/src/services/apiBridge.ts`

The bridge exposes the same functional interface currently expected by all 114 page call sites. Internally routes to `window.api.*` (IPC) or `apiClient.*` (HTTP) based on `isCloudMode()`.

---

## 2. Field Name Contract

### Problem
- **Frontend types** (`preload/types.ts`): snake_case — `project_id`, `unit_number`, `area_sqft`, `owner_name`, `payment_amount`, `financial_year`, `is_paid`, `final_amount`, etc.
- **Backend Prisma** (`schema.prisma`): camelCase — `projectId`, `unitNumber`, `areaSqft`, `ownerName`, `paymentAmount`, `financialYear`, `isPaid`, `finalAmount`
- **Backend services** accept BOTH via manual mapping: `data.project_id ?? data.projectId`
- **Backend responses** return raw Prisma objects (camelCase)

### Solution
The `apiClient` HTTP response normalizer must convert camelCase → snake_case to match frontend types. One utility function:

```ts
function normalizeResponse<T>(data: unknown): T {
  // Convert camelCase keys to snake_case for frontend compatibility
}
```

This is applied inside `apiBridge` HTTP methods, NOT in pages.

---

## 3. Complete Method Mapping

### 3.1 `projects.*` (22 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `projects.getAll()` | `window.api.projects.getAll()` | `GET /api/projects/` | ✅ Backend returns all fields |
| `projects.getById(id)` | `window.api.projects.getById(id)` | `GET /api/projects/:id` | ✅ |
| `projects.create(data)` | `window.api.projects.create(data)` | `POST /api/projects/` | ✅ |
| `projects.update(id, data)` | `window.api.projects.update(id, data)` | `PATCH /api/projects/:id` | ✅ |
| `projects.delete(id)` | `window.api.projects.delete(id)` | `DELETE /api/projects/:id` | ✅ |
| `projects.bulkDelete(ids)` | `window.api.projects.bulkDelete(ids)` | POST bulk via loop or new endpoint | ⚠️ No bulk-delete route — use `DELETE /api/projects/:id` in loop, or add route |
| `projects.getDashboardStats(projectId, fy, type, status)` | IPC 4 params | `GET /api/projects/stats/dashboard` | ❌ P0 #2 — Backend only accepts projectIds. **Must extend backend.** |
| `projects.getSetupSummary(projectId, fy)` | IPC | NO ROUTE | ❌ Must add backend route |
| `projects.getSetupSummaries(fy)` | IPC | NO ROUTE | ❌ Must add backend route |
| `projects.getSectorPaymentConfigs(projectId)` | IPC | `GET /api/projects/:id/sector-configs` | ✅ |
| `projects.saveSectorPaymentConfigs(id, configs)` | IPC | `PUT /api/projects/:id/sector-configs` | ✅ |
| `projects.getChargesConfig(projectId)` | IPC | `GET /api/projects/:id/charges-config` | ✅ |
| `projects.saveChargesConfig(config)` | IPC | `PUT /api/projects/:id/charges-config` | ✅ |
| `projects.importStandardWorkbookProject(payload)` | IPC | NO ROUTE | ❌ Electron-only. Cloud: not supported (show error) |
| `projects.getAddonTemplates(projectId)` | IPC | NO ROUTE | ⚠️ IPC-only. Not used in pages directly (only in preload types) |
| `projects.getEnabledAddonTemplates(projectId)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `projects.createAddonTemplate(template)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `projects.updateAddonTemplate(id, template)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `projects.deleteAddonTemplate(id)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `projects.reorderAddonTemplates(templates)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `projects.initializeDefaultAddonTemplates(projectId)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `projects.migrateAddonTemplates(projectId)` | IPC | NO ROUTE | ⚠️ IPC-only |

### 3.2 `units.*` (7 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `units.getAll()` | `window.api.units.getAll()` | `GET /api/units/` | ✅ |
| `units.getByProject(projectId)` | `window.api.units.getByProject(id)` | `GET /api/units/?projectId=:id` | ✅ Backend accepts projectId query param |
| `units.create(unit)` | `window.api.units.create(unit)` | `POST /api/units/` | ✅ |
| `units.update(id, unit)` | `window.api.units.update(id, unit)` | `PATCH /api/units/:id` | ✅ |
| `units.delete(id)` | `window.api.units.delete(id)` | `DELETE /api/units/:id` | ✅ |
| `units.bulkDelete(ids)` | `window.api.units.bulkDelete(ids)` | `POST /api/units/bulk-delete` | ✅ |
| `units.bulkCreate(units)` | IPC | NO ROUTE | ⚠️ IPC-only (used in import) |
| `units.importUnits(units)` | IPC | NO ROUTE | ⚠️ IPC-only (used in import) |
| `units.importLedger(params)` | IPC | NO ROUTE | ⚠️ IPC-only |

### 3.3 `letters.*` (21 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `letters.getAll()` | `window.api.letters.getAll()` | `GET /api/letters/` | ✅ |
| `letters.getById(id)` | `window.api.letters.getById(id)` | `GET /api/letters/:id` | ✅ |
| `letters.getByProject(projectId)` | `window.api.letters.getByProject(id)` | `GET /api/letters/?projectId=:id` | ✅ |
| `letters.createBatch(params)` | `window.api.letters.createBatch(params)` | `POST /api/letters/batch` | ✅ |
| `letters.update(id, updates)` | `window.api.letters.update(id, updates)` | `PATCH /api/letters/:id` | ✅ |
| `letters.delete(id)` | `window.api.letters.delete(id)` | `DELETE /api/letters/:id` | ✅ |
| `letters.bulkDelete(ids)` | `window.api.letters.bulkDelete(ids)` | `POST /api/letters/bulk-delete` | ✅ |
| `letters.getAddOns(id)` | `window.api.letters.getAddOns(id)` | `GET /api/letters/:id/addons` | ✅ |
| `letters.addAddOn(params)` | `window.api.letters.addAddOn(params)` | `POST /api/letters/addons` | 🟡 Frontend sends `{unit_id, financial_year, addon_name, addon_amount}`. Backend resolves letter from these. Param names differ but backend handles both. |
| `letters.deleteAddOn(id)` | `window.api.letters.deleteAddOn(id)` | `DELETE /api/letters/addons/:id` | ✅ |
| `letters.generatePdf(id)` | `window.api.letters.generatePdf(id)` | NO ROUTE | ❌ P0 #3 — Must add backend route |
| `letters.getRecalculationContext(id)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `letters.recalculateFromCurrentRate(id)` | IPC | NO ROUTE | ⚠️ IPC-only |
| `letters.getAllAddOns()` | IPC | NO ROUTE | ⚠️ IPC-only |

### 3.4 `rates.*` (11 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `rates.getAll()` | `window.api.rates.getAll()` | `GET /api/rates/` | ✅ |
| `rates.getByProject(projectId)` | `window.api.rates.getByProject(id)` | `GET /api/rates/?projectId=:id` | ✅ |
| `rates.create(rate)` | `window.api.rates.create(rate)` | `POST /api/rates/` | ✅ |
| `rates.update(id, rate)` | `window.api.rates.update(id, rate)` | `PATCH /api/rates/:id` | ✅ |
| `rates.delete(id)` | `window.api.rates.delete(id)` | `DELETE /api/rates/:id` | ✅ |
| `rates.getSlabs(rateId)` | `window.api.rates.getSlabs(id)` | `GET /api/rates/:rateId/slabs` | ✅ |
| `rates.addSlab(slab)` | `window.api.rates.addSlab(slab)` | `POST /api/rates/:rateId/slabs` | ✅ |
| `rates.updateSlab(id, slab)` | `window.api.rates.updateSlab(id, slab)` | `PATCH /api/rates/slabs/:id` | ✅ |
| `rates.deleteSlab(id)` | `window.api.rates.deleteSlab(id)` | `DELETE /api/rates/slabs/:id` | ✅ |

### 3.5 `payments.*` (7 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `payments.getAll()` | `window.api.payments.getAll()` | `GET /api/payments/` | ✅ |
| `payments.create(payment)` | `window.api.payments.create(payment)` | `POST /api/payments/` | ✅ |
| `payments.update(id, payment)` | `window.api.payments.update(id, payment)` | `PATCH /api/payments/:id` | ✅ |
| `payments.delete(id)` | `window.api.payments.delete(id)` | `DELETE /api/payments/:id` | ✅ |
| `payments.generateReceiptPdf(id)` | `window.api.payments.generateReceiptPdf(id)` | NO ROUTE | ❌ P0 #3 — Must add backend route |

### 3.6 `reports.*` (3 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `reports.getFinancialSummary(projectId, filters)` | IPC | `GET /api/reports/financial?projectId=:id&...` | 🟡 Backend reads filters from query params individually. Need to serialize `filters` object to query string. |
| `reports.getAvailableFinancialYears(projectId)` | IPC | `GET /api/reports/financial-years?projectId=:id` | ✅ |
| `reports.exportFinancialReportExcel(payload)` | IPC | NO ROUTE | ❌ Electron-only. Cloud: return data, let browser handle download |

### 3.7 `batch.*` (2 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `batch.createPayments(payments)` | IPC | NO ROUTE | ❌ P0 #4 — Must add backend route |
| `batch.deletePayments(ids)` | IPC | `POST /api/payments/bulk-delete` | ✅ (map to existing endpoint) |

### 3.8 `backup.*` (7 call sites)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `backup.getConfig()` | IPC | N/A (no equivalent) | Cloud: return default config `{enabled: false, intervalDays: 7}` |
| `backup.listBackups()` | IPC | `GET /api/backups/` | 🟡 Response shape differs (BackupLog vs local format). Normalize. |
| `backup.getExportDefaultName()` | IPC | N/A | Cloud: return `"barkat-backup-{date}.json"` |
| `backup.exportBackup(path)` | IPC | `POST /api/backups/` | 🟡 Different flow — cloud creates backup on server, not to local path |
| `backup.restoreBackup(path)` | IPC | NO ROUTE | ⚠️ No cloud restore. Show error in cloud mode. |
| `backup.createBackup()` | IPC | `POST /api/backups/` | ✅ |
| `backup.startAutoBackup()` / `stopAutoBackup()` | IPC | N/A (Vercel Cron) | Cloud: managed by cron, not UI |

### 3.9 `settings.*` (3 call sites — currently via `window.api.settings`)

| Bridge Method | IPC Call | HTTP Method + Endpoint | Notes |
|---|---|---|---|
| `settings.getAll()` | `window.api.settings.getAll()` | `GET /api/settings/` | ✅ |
| `settings.update(key, value)` | `window.api.settings.update(key, value)` | `PUT /api/settings/:key` | ✅ |
| `settings.delete(key)` | `window.api.settings.delete(key)` | `DELETE /api/settings/:key` | ✅ |

### 3.10 Electron-Only (no cloud equivalent)

| Module | Methods | Cloud Behavior |
|---|---|---|
| `shell.*` | `showItemInFolder`, `openOutputFolder`, `exportOutputZip` | No-op / show "not available in cloud mode" |
| `dialog.*` | `saveFile`, `selectLocalFile` | No-op / show "not available in cloud mode" |
| `database.*` | `repair` | No-op / show "not available in cloud mode" |
| `files.*` | `copyAssetFile`, `validateAssetFile` | No-op / show "not available in cloud mode" |
| `system.*` | `getAppInfo` | Return `{ version, isPackaged: false, platform: 'web' }` |
| `worker.*` | `enqueueTask`, `onProgress`, `cancel` | No-op / show "not available in cloud mode" |
| `detailedLetters.*` | `generateLetter`, `generatePdf` | NO ROUTE — must add or disable |

---

## 4. Backend Routes to Add/Extend

### 4.1 P0 #2: Dashboard with Filters

**Current:** `GET /api/projects/stats/dashboard` accepts only `projectIds` from auth middleware.

**Required:** Support `financialYear`, `unitType`, `status` query params.

```
GET /api/projects/stats/dashboard?projectId=1&financialYear=2025-26&unitType=Bungalow&status=Sold
```

Backend changes:
- `routes/projects.ts` line 65: Extract query params
- `projectService.getDashboardStats`: Accept optional filters, apply to letter/payment queries

### 4.2 P0 #4: Batch Payment Create

**Current:** No endpoint.

**Required:**
```
POST /api/payments/batch
Body: { payments: [{ project_id, unit_id, payment_amount, financial_year, payment_mode, payment_date, cheque_number, remarks }] }
Response: { successful: number, failed: number, results: [{ index, paymentId?, error? }] }
```

Backend: `paymentService.createBatchPayments(payments, projectIds)` — iterate, create each, return results.

### 4.3 P0 #3: Letter PDF Generation (Cloud)

**Current:** IPC-only (Electron puppeteer).

**Required:**
```
POST /api/letters/:id/pdf
Response: { pdfUrl: string }  // R2 URL
```

Backend: Generate PDF server-side (HTML → PDF via `@react-pdf/renderer` or `pdf-lib`), upload to R2, return URL.

### 4.4 P0 #3: Receipt PDF Generation (Cloud)

**Current:** IPC-only.

**Required:**
```
POST /api/payments/:id/receipt-pdf
Response: { pdfUrl: string }  // R2 URL
```

### 4.5 Missing: getSetupSummary

**Current:** IPC-only. Used by Billing page to check project readiness.

**Required:**
```
GET /api/projects/:id/setup-summary?financialYear=2025-26
Response: { project_id, project_name, unit_count, sector_codes, configured_sector_codes, has_rate_for_financial_year, ready_for_letters, blockers[], warnings[], ... }
```

Backend: Replicate IPC handler logic in `projectService`.

### 4.6 Missing: detailedLetters

**Current:** IPC-only. Used by DetailedMaintenanceLetterModal.

**Required:**
```
GET /api/letters/detailed?projectId=:id&unitId=:id&financialYear=:fy
Response: LetterCalculation (complex nested object)
```

Backend: Replicate IPC handler logic in `letterService`.

---

## 5. Response Normalization Strategy

### Problem
Prisma returns camelCase. Frontend expects snake_case.

### Solution
One `camelToSnake()` utility applied in `apiClient` HTTP response path:

```ts
// In apiClient.ts httpFetch, after res.json():
const raw = await res.json()
return normalizeKeys(raw) as T
```

Field mapping (examples):
| Prisma (camelCase) | Frontend (snake_case) |
|---|---|
| `projectId` | `project_id` |
| `unitNumber` | `unit_number` |
| `ownerName` | `owner_name` |
| `areaSqft` | `area_sqft` |
| `unitType` | `unit_type` |
| `paymentAmount` | `payment_amount` |
| `paymentDate` | `payment_date` |
| `paymentMode` | `payment_mode` |
| `paymentStatus` | `payment_status` |
| `financialYear` | `financial_year` |
| `baseAmount` | `base_amount` |
| `finalAmount` | `final_amount` |
| `isPaid` | `is_paid` |
| `isSent` | `is_sent` |
| `dueDate` | `due_date` |
| `generatedDate` | `generated_date` |
| `projectName` (nested) | `project_name` |
| `unitNumber` (nested) | `unit_number` |
| `ownerName` (nested) | `owner_name` |
| `sectorCode` | `sector_code` |
| `addonName` | `addon_name` |
| `addonAmount` | `addon_amount` |
| `receiptNumber` | `receipt_number` |
| `receiptDate` | `receipt_date` |

**Exception:** `id` stays as `id` (both use `number` for most, `string` for User).

### Date Handling
Prisma returns `Date` objects (serialized as ISO strings in JSON). Frontend expects ISO string dates. No conversion needed — JSON serialization handles this.

### Decimal Handling
Prisma `Decimal` is serialized as string in JSON. Frontend expects `number`. Need to convert: `Number(value)` in the normalizer.

---

## 6. Migration Plan — Call Site by Call Site

### Phase A: Create `apiBridge.ts` (no page changes yet)
- Define all methods matching `window.api.*` interface
- Route to `window.api.*` or `apiClient.*` based on `isCloudMode()`
- Add response normalization for HTTP path

### Phase B: Add Missing Backend Routes
1. `GET /api/projects/:id/setup-summary`
2. `GET /api/projects/stats/dashboard` (extend with filters)
3. `POST /api/payments/batch`
4. `POST /api/letters/:id/pdf`
5. `POST /api/payments/:id/receipt-pdf`
6. `GET /api/letters/detailed` (calculation)
7. `POST /api/letters/detailed/pdf`

### Phase C: Migrate Pages (one at a time, test after each)
Order (least risk first):
1. `Dashboard.tsx` — 3 calls (test dashboard stats)
2. `Units.tsx` — 6 calls (simple CRUD)
3. `Reports.tsx` — 4 calls (read + export)
4. `Settings.tsx` — 7 calls (backup/system)
5. `Projects.tsx` — 19 calls (complex, includes import)
6. `Payments.tsx` — 21 calls (includes batch, receipt)
7. `Billing.tsx` — 38 calls (most complex, includes PDF, detailed letters)
8. `MaintenanceRateModal.tsx` — 11 calls
9. `DetailedMaintenanceLetterModal.tsx` — 5 calls

### Phase D: Verify
1. `npm run typecheck` PASS
2. `npx jest` PASS
3. Electron mode works (apiBridge → window.api → IPC)
4. Browser mode works (apiBridge → apiClient → HTTP)

---

## 7. Risk Assessment

| Risk | Impact | Mitigation |
|---|---|---|
| Response shape mismatch (camelCase vs snake_case) | HIGH — every page breaks | `normalizeKeys()` utility applied consistently |
| Decimal → number conversion loses precision | MEDIUM — financial amounts | Use `Number()` (safe for amounts < ₹9 quadrillion) |
| Date serialization differences | LOW — ISO strings work both ways | Test date-heavy pages (Billing, Reports) |
| Missing backend routes block migration | HIGH — can't test cloud mode | Add routes BEFORE migrating pages |
| Electron regression | HIGH — existing users affected | Test Electron mode after EVERY page migration |
| `batch.createPayments` complex response | MEDIUM — results array format | Match existing IPC response shape exactly |
| PDF generation in cloud | HIGH — different technology | May need to use `pdf-lib` or similar, not puppeteer |

---

## 8. What Does NOT Change

- All existing IPC handlers in `preload/index.ts` — untouched
- All existing IPC handler implementations in `main/ipcHandlers.ts` — untouched
- All existing page business logic (calculations, filtering, state management) — untouched
- `window.api` global — still injected by preload
- `isCloudMode()` logic — unchanged
- Auth flow — unchanged
- Backend route structure — only additions, no modifications to existing routes
- `barkat.db` — never touched
