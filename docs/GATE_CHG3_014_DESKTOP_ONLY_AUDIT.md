# CHG3-014 — Desktop-Only Capability Audit

**Gate type:** AUDIT / CLASSIFICATION — no application changes.
**Baseline:** `aaf2cad` (CHG3-013 checkpoint). Electron is the behavioral reference.
**Status key:** A = web parity complete · B = implemented in earlier CHG · C = required before cutover ·
D = desktop-only · E = operator/infrastructure only · F = deferred with reason · G = out of scope.

---

## 1. Data / database / local operations

| Electron capability | Electron location | Web equivalent | Status | Reason / action |
|---|---|---|---|---|
| Scheduled + manual SQLite backup (`VACUUM INTO`, format v2, 10/90d retention) | `src/main/services/BackupService.ts:583` | `backend/src/services/backupService.ts:10` JSON dump → R2 + `BackupLog`, keep-30 | B | CHG3-011 |
| Workspace ZIP export (DB + assets + receipts + manifest, Win-only) | `BackupService.ts:298` | Download model (`GET /:id/download`, browser blob) — no ZIP, assets via Files API | D | Local paths meaningless in cloud; ZIP streaming only if bulk-ZIP gap (row below) is built |
| Legacy/Workspace restore with safety backup + rollback + restart | `BackupService.ts:362,434,637` | Validated transactional restore + preview + audit (`backupService.ts:247,294`, `routes/backup.ts:40,54`) | B | CHG3-011 |
| `database-repair` (FK check, orphan DELETEs, deep cleanup) | `ipcHandlers.ts:966` | Read-only integrity + confirmed transactional repair + audit (`routes/database.ts:10,18`) | B | CHG3-011 |
| `cleanupOldTables` / `fixBrokenForeignKeys` (`%_old`, `societies` refs) | `database.ts:237,251` | None | D | SQLite migration-scaffolding artifacts; no PG equivalent |
| Runtime `ALTER TABLE` schema compat | `database.ts:404,746` | Prisma migrations at deploy time | B | Paradigm shift, covered |
| WAL/checkpoint/corrupt-file auto-recreate | `database.ts:129-173` | None (Supabase/PG internals) | E | Operator/infra domain |
| Auto-backup scheduler (7d default) | `index.ts:45`, `BackupService.ts:817` | Stubs only (`apiBridge:431,449`) | E | Cron/Supabase PITR; needs an explicit scheduling decision |
| Dry-run previews (import/billing/payment) | `ipcHandlers.ts:1041-1074` | `?dryRun` on units/ledger imports + restore preview only | B/F | Covered where destructive; billing/payment dry-run stubs deferred — no UI calls them |
| Worker pool with dbPath injection | `index.ts:57`, `ipcHandlers.ts:1087` | Stubs (`apiBridge:535-541`) | D | Local parallelism architecture; no cloud queue |
| `open-pdf` / `show-item-in-folder` / `open-output-folder` | `ipcHandlers.ts:619,897,902` | None (browser download blobs) | D | No browser equivalent; must never become URL params |
| `select-local-file` / `save-file` dialogs | `ipcHandlers.ts:626,652` | `<input type=file>` + blob download | B | Replaced by web-native pickers |
| `export-output-zip` (PowerShell Compress-Archive) | `ipcHandlers.ts:916` | No-op stub | D | Local archiver; see bulk-ZIP gap below |
| `get-app-info` / error-log read/clear | `ipcHandlers.ts:1116-1229` | Stubs (`apiBridge:527,543`) | D/E | Local diagnostics; cloud needs Sentry (separate observability track) |
| `copy-asset-file` / `validate-asset-file` (local paths, ≤5MB, traversal-prone) | `ipcHandlers.ts:1349,1389` | R2 upload + magic-byte validation (`fileAssetService.ts:121`, `apiBridge:576-587`) | B | CHG3-010; do not reproduce path-join semantics |
| `get-error-logs` content | `ipcHandlers.ts:1126` | Empty stub | D | Local logs; cloud observability separate |

## 2. Files / documents / reports

| Electron capability | Electron location | Web equivalent | Status | Reason / action |
|---|---|---|---|---|
| Maintenance-letter PDF | `MaintenanceLetterService.ts:1028` | `pdfService.ts:198,254` + `GET /:id/pdf` | B | CHG3-007 (read-only variant documented) |
| Payment-receipt PDF (+receipt-row persistence) | `PaymentService.ts:465,587` | `pdfService.ts:497,531` + receipt endpoint | B | CHG3-007; provisional `REC-<id>` rendering is the recorded read-only tradeoff |
| Detailed-letter calc + PDF | `DetailedMaintenanceLetterService.ts:365,472` | Calc via `POST detailed-calculation` (CHG3-013); `detailedLetters.generatePdf` returns reference string only | C | **Detailed-PDF render missing** — required before cutover (breakdown modal exists in web billing page) |
| `InvoiceGenerator` GST invoice | `InvoiceGenerator.ts:145` | None | D | Dead code — zero callers even in Electron; no parity obligation |
| Financial Excel export (2-sheet + progress) | `ReportExportService.ts:60` | `excelService.ts:47,147` + `GET financial-export` | B | CHG3-008 |
| Excel reader + standard-workbook parse | `excelReader.ts:74`, `standardWorkbook.ts:268` (used only by Projects page) | Server-side parse/commit (`importService.ts:156,165`, `workbookImportService.ts:311,855`) | B | CHG3-009 |
| Units/ledger standalone import backend | `UnitService.ts:231,491` | `importService.ts:436,253,561,583` + routes | B | CHG3-009 |
| Units/ledger import UI | None in Units page (only `Add Unit`); Projects has workbook Upload | Workbook UI wired; **no units/ledger import UI in web** | C | **Import UI missing** — backend ready, uninvoked; required before cutover |
| Sector QR/letterhead pickers | `Projects.tsx:423,457` (dialog + local copy) | `uploadSectorAssetFile` → `r2:<id>` refs (`projects/page.tsx:421,447`) | B | CHG3-010 |
| Report export button | `Reports.tsx:509` | Same button → server recompute + download | B | CHG3-008 (no client rows trusted) |
| Bulk letter/receipt ZIP export buttons | `billing:1069,1078`, `payments:932,941` | Buttons exist in web but hit no-op stubs | C | **Dead buttons** — implement server ZIP streaming or remove/disable before cutover |
| Receipt QR/bank-section rendering | `PaymentService.ts` receipt layout | Omitted in cloud | F | Local-asset dependent; deferred pending asset-coverage decision, explicitly recorded |
| `backup.exportBackup` local save | `Projects.tsx:665` | Server-create + browser download | B | Different UX, same artifact |

## 3. Auth / billing / payments / society

| Electron capability | Electron location | Web equivalent | Status | Reason / action |
|---|---|---|---|---|
| Login/forgot/reset incl. offline bypass + dev token display | `Login.tsx:15-72`, `ResetPassword.tsx:17-52` | Identical logic in web pages + contexts | B | Parity + CHG3-012 (fail-closed); offline bypass mirrored |
| Letter CRUD/batch/add-ons | `MaintenanceLetterService` publics | `letterService.ts` exports (list/get/batch/update/delete/addons) | B | Complete |
| `getRecalculationContext` / `recalculateFromCurrentRate` | `MaintenanceLetterService.ts:474,582` | Reject stubs, no backend export | C | **Letter recalculation endpoint missing** — user-facing billing action; required before cutover |
| `getAllAddOns` (global), `getLetterIdByProjectUnitAndYear` | `:1101,1329` | Scoped/inline equivalents only | D | Internal helpers; covered inline in cloud flows |
| `ensureReceiptRecordForPayment` + receipt numbering | `PaymentService.ts:448-465` | Private backend `ensureReceipt`; cloud PDF read-only | B | Documented tradeoff (CHG3-007) |
| `createInternal` / `createBulk` / `BatchOperationsService` direct-DB bulk paths | `PaymentService.ts:1041,1113`, `BatchOperationsService.ts:24,31,70` | File-based imports + batch letters; `bulkDeletePayments` canonical | D | Direct-DB bulk paths are desktop-internal; cloud bulk = validated file flows (B) |
| Sector/charges configs, rates/slabs, dashboard stats, setup summaries | `ProjectService`, `MaintenanceRateService` | Full backend + route coverage | B | Complete |
| `bulkDeleteProjects` | `ProjectService.ts:673` | Client-side parallel deletes via bridge | B | Functionally covered |
| `validateUnitsInProject` | `ProjectService.ts:907` | `projectAccess` middleware + per-service checks | B | Covered |
| `importStandardWorkbookProject` orchestration | `ProjectService.ts:968` | Split parse/validate/commit services | B | CHG3-009 (single-transaction commit preserved) |
| Payment links / Razorpay gateway / WhatsApp / email services | None in `src/` (verified zero matches) | Cloud-only backend services | B | Implemented under their CHGs; Razorpay/WhatsApp provisioning + D-1 email provider remain planned work, not CHG3-014 scope |
| Auth route guards (all routers) | N/A (no IPC auth) | `authenticate` on all routers; per-route RBAC verified | B | Gate 2 + live drills; only by-design public surfaces excepted |

## 4. UI / workflow / integrations / security

| Electron capability | Electron location | Web equivalent | Status | Reason / action |
|---|---|---|---|---|
| All shared components (EntityTable/FormModal/FilterPanel/ActionMenu/ConfirmationDialog/RateModal/Breadcrumb/ErrorBoundary/ProtectedRoute) | `components/`, `components/shared/` | Present incl. shims | B | Complete |
| `ImportWizard`, `DetailedMaintenanceLetterModal` | `components/shared/`, root | Absent in web | D | Superseded by server preview/commit + breakdown modal flows |
| `UnitsOptimized` page | `pages/` (unrouted) | None | G | Dead/experimental; out of scope |
| Layout → AppShell, RouteGuard | `Layout.tsx`, `App.tsx` | `AppShell.tsx`, `RouteGuard.tsx` | B | Complete |
| Keyboard shortcuts / tray / menu / auto-updater | None exist (only dev F12) | N/A | D | Nothing to port |
| `app.relaunch/quit` after restore | `ipcHandlers.ts:1190` | Page reload in web restore flow | B | Equivalent UX |
| Privileged IPC (arbitrary paths, DB overwrite, no auth) | Throughout `ipcHandlers.ts` | Must never be reproduced; server enforces auth/RBAC/signed flows | D | Documented as anti-patterns (§6 of subagent report) |
| Offline auth bypass (`!isCloudMode` → no guard) | Both Electron + web `ProtectedRoute` | Same bypass in web | C | **Default-deny decision required**: safe in single-user desktop, privilege escalation in multi-user browser when API URL unset |
| Complaint/visitor/notice/amenity/mobile/AI/IoT modules | None found repo-wide | — | G | Out of scope per Phase 2 boundary |

## 5. Cutover-risk items (plan requirements)

| Item | Verdict |
|---|---|
| Excel imports / export | B (imports C only for missing units/ledger UI — see C-2) |
| PDF generation, invoice/receipt | B, except detailed-letter PDF render (C-1) |
| QR / letterhead upload | B |
| Backup / restore / repair | B |
| Password-reset delivery | F — provider deferred (D-1); token mechanics hardened (CHG3-012) |
| Arrears history | B (CHG3-013) |
| Local-only SQLite ops | D (VACUUM, WAL, pragmas, file copies, PowerShell zips) |
| Electron-only reports | None — no print-only or report type lacks a cloud path |
| Local filesystem dependency | D (replaced by R2 + downloads; never URL params) |
| Local settings/configuration | E (env-based config; auto-backup schedule needs infra decision) |
| OS-level integration | D (none exist beyond dialogs/shell, all replaced) |

## Required-before-cutover (C) — the complete list
- **C-1.** Detailed-letter PDF render (calc exists, bytes missing).
- **C-2.** Units/ledger standalone import UI (backend ready, uninvoked).
- **C-3.** Bulk letter/receipt ZIP: implement server streaming or remove/disable dead buttons.
- **C-4.** Letter recalculation endpoint (`getRecalculationContext`/`recalculateFromCurrentRate` parity).
- **C-5.** Verify-backup wiring in Settings UI (endpoint exists, uninvoked).
- **C-6.** Offline-bypass default-deny decision for browser deployments.
- **C-7.** Stale Settings copy ("Local SQLite / Desktop App" tags) cleanup.

## Deferred with reason (F)
- Receipt QR/bank-section rendering (needs asset-coverage decision).
- Billing/payment dry-run stubs (no UI calls them).
- Password-reset delivery (D-1 provider approval pending).
- Remaining import/export polish (import path aliases, `StandardWorkbookProjectImportResult` location, 6 `as unknown as` casts — CHG3-035 quality track).

## Operator/infrastructure (E)
- Supabase PITR + backup-schedule ownership (replaces in-app scheduler).
- Error monitoring/Sentry (replaces local error logs).
- Staging environment + CI (already in plan).
- R2 bucket provisioning + credentials (planned, unprovisioned).
- Razorpay/WhatsApp provisioning (planned CHGs).

## Out of scope (G)
- `UnitsOptimized`, `InvoiceGenerator` (dead in reference too), future modules per Phase 2 boundary.

## Newly discovered risks
1. **Dead buttons in web billing/payments** (ZIP export no-ops) — user-visible broken controls; must resolve before cutover.
2. **Uninvoked ready backends** (units/ledger import, backup verify) — dead code drift risk; wire or explicitly defer.
3. **Offline bypass in multi-user browser** — default-allow is wrong there; needs a default-deny decision.
4. **Receipt `REC-<id>` provisional numbering** — accepted read-only tradeoff, but must be reconciled with backend `ensureReceipt` numbering before cutover to avoid duplicate/conflicting numbers.
5. No new security defect requiring immediate fix: all destructive paths are confirm-gated, transactional, audited; privileged IPC patterns were not reproduced.

## Verification
- SQLite: `85E89B80B38801AD111EFC5266AD884D4644A1626739A026EC4A9C8E42D7C74`, 778,240 bytes — intact.
- Electron: zero content changes (19 `M` flags are AN-001 stat-only, `numstat` empty; untouched, unstaged).
- No source files modified during this gate (read-only audit + this document).
