# UI-008 — Full Web ↔ Electron Parity Audit

**Checkpoint:** `6f42a2e` (UI-007 committed) plus working-tree fixes applied during this audit.
**Mode:** READ-ONLY audit + minimal in-scope defect fixes (no commit).
**SQLite:** `85E89B80B38801AD111EFC5266AD884D4644A1626739A026EC4A9C8E42D7C74` (778,240 bytes) — unchanged.
**Electron:** zero content changes.

---

## 1. Defects fixed during this audit (low-risk, in-parity-scope)

| # | Defect | File | Fix |
|---|---|---|---|
| 1 | `apiBridge.letters.getRecalculationContext` / `recalculateFromCurrentRate` still rejected with "not available in cloud mode" even though backend endpoints and UI exist (UI-002). | `web/services/apiBridge.ts` | Wired to real endpoints (`/api/letters/:id/recalculation-context`, `/api/letters/:id/recalculate`). |
| 2 | `warnAboutMissingLetterheads` always warned because the `validateAssetFile` stub returned `{ exists: false }`. | `web/app/billing/page.tsx` | Made a no-op (server resolves letterhead at render time via `tryDrawLetterheadImage`). |
| 3 | "Bulk PDF (N)" / "Bulk Receipts (N)" buttons hung forever (dead `worker` no-op). | `web/app/billing/page.tsx`, `web/app/payments/page.tsx` | Routed to the now-working `exportZip` / `exportReceiptsZip`. |
| 4 | `BatchLetterResult` field-name mismatch: web read `created_count`/`skipped_count` but backend returns `created`/`skipped`. | `web/types/index.ts`, `web/services/apiBridge.ts`, `web/app/billing/page.tsx` | Aligned type and reads to `created`/`skipped`. |
| 5 | `GET /api/letters/detailed-pdf` shadowed by `/:id` (UI-002 defect, discovered in UI-004). | `backend/src/routes/letters.ts` | Static routes declared before `/:id`, with regression tests. |
| 6 | `detailed-pdf`/`export-zip` route ordering (same root cause as #5). | `backend/src/routes/letters.ts` | Fixed in #5. |

---

## 2. Final parity matrix

| Area | Electron | Web UI | Backend | Auth | Project Isolation | Tests | Browser | Status |
|---|---|---|---|---|---|---|---|---|
| Auth (login/logout/forgot/reset/session) | yes | yes | yes | yes | n/a | yes | NOT VERIFIED | **PASS** |
| Auth offline bypass (desktop-only) | yes | removed (UI-006) | n/a | n/a | n/a | code | NOT VERIFIED | **DESKTOP ONLY** |
| Dashboard (KPIs/filters/quick actions) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Projects (CRUD/switch/isolation) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Projects sector assets (QR/letterhead) | local files | R2 upload | yes | yes | yes | yes | NOT VERIFIED | **PARTIAL** (upload only after save on web) |
| Units (CRUD/filter/validation) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Units import (UI-003) | workbook only | units+ledger UI | yes | yes | yes | yes (route) | NOT VERIFIED | **PASS** |
| Sectors/Rates (CRUD/slabs) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Maintenance letters (CRUD/batch/status/add-ons/GST) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Detailed letter view (arrears/source history) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Single letter PDF (CHG3-007) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Detailed letter PDF (UI-002) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Recalculation preview+commit (UI-002) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Arrears (stored-vs-computed, BF) (CHG3-013) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Discounts/penalties/FY | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Payments (CRUD/history) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Receipt generation (read-only cloud) | persists rows | read-only | yes | yes | yes | yes | NOT VERIFIED | **PARTIAL** (documented F) |
| Receipt PDF | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Receipt QR/bank-section render | yes | omitted | partial | n/a | n/a | n/a | NOT VERIFIED | **DEFERRED (F)** |
| Bulk receipt ZIP (UI-004) | folder zip | stream zip | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Billing (filters/selection/totals/status) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Bulk letter ZIP (UI-004) | folder zip | stream zip | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Bulk PDF generation (was dead) | yes (worker) | routed to ZIP | yes | yes | yes | yes | NOT VERIFIED | **PASS** (via ZIP) |
| Backup create/list/download | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Backup verify (UI-005) | n/a (desktop) | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Backup restore preview+commit | one-step | preview+confirm | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Integrity check + repair | SQLite FK | 8 FK relations | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Auto-backup scheduler | yes (7d) | stubbed | stub | n/a | n/a | n/a | n/a | **DESKTOP/INFRA (E)** |
| Settings (account/password/diagnostics) | yes | yes | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Settings stale copy (UI-007) | desktop wording | cloud wording | n/a | n/a | n/a | n/a | NOT VERIFIED | **PASS** |
| Permissions management UI | none | none | backend only | yes | yes | n/a | n/a | **OUT OF SCOPE** |
| Files (letterhead/QR upload+replace+delete+signed URL) | local | upload only | full backend | yes | yes | partial | NOT VERIFIED | **PARTIAL** (replace/delete UI missing) |
| Reports/Excel export (CHG3-008) | client rows | server records | yes | yes | yes | yes | NOT VERIFIED | **PASS** |
| Reports FY selector | API exists, unused | API exists, unused | yes | yes | yes | n/a | n/a | **PARTIAL** (both) |
| Client-computed Excel rows (Electron) | yes | no (server) | n/a | n/a | n/a | n/a | n/a | **DESKTOP/SECURITY (D)** |
| Electron offline bypass | yes | removed (UI-006) | n/a | n/a | n/a | code | NOT VERIFIED | **DESKTOP ONLY** |
| SQLite ops (VACUUM/WAL/pragma) | yes | none | n/a | n/a | n/a | n/a | n/a | **DESKTOP ONLY** |
| Native dialogs/shell/folders | yes | no-ops | n/a | n/a | n/a | n/a | n/a | **DESKTOP ONLY** |
| Worker pool (batch-pdf) | yes | no-op (routed to ZIP) | n/a | n/a | n/a | n/a | n/a | **DESKTOP ONLY / SUPERSEDED** |
| InvoiceGenerator (GST invoice) | dead code | none | none | n/a | n/a | n/a | n/a | **OUT OF SCOPE (dead)** |
| UnitsOptimized page | dead code | none | none | n/a | n/a | n/a | n/a | **OUT OF SCOPE (dead)** |
| Complaint/visitor/notice/amenity/AI/IoT | none | none | none | n/a | n/a | n/a | n/a | **OUT OF SCOPE** |

---

## 3. DEAD / FAKE / MOCK UI findings (post-UI-008 fixes)

Fixed during this audit (all user-visible):
1. `web/services/apiBridge.ts` (was lines 353-356) — recalculation stubs → real endpoints.
2. `web/app/billing/page.tsx` — `warnAboutMissingLetterheads` always warned (stub always invalid) → no-op.
3. `web/app/billing/page.tsx` — "Generate PDFs (N)" button hung on dead worker → routed to `exportZip`.
4. `web/app/payments/page.tsx` — "Bulk Receipts (N)" button hung on dead worker → routed to `exportReceiptsZip`.
5. `web/types/index.ts` + `web/services/apiBridge.ts` — `BatchLetterResult` field mismatch (`created_count` vs `created`) → aligned.

Still present (desktop-only, documented, no user-facing workflow depends on them):
- `apiBridge.units.bulkCreate` → rejects (no web caller).
- `apiBridge.files.copyAssetFile` / `validateAssetFile` → stubs (no web caller after #2 fix).
- `apiBridge.dryRun.previewImport/previewBilling/previewPayment` → stubs (no web caller).
- `apiBridge.shell.showItemInFolder` / `openOutputFolder` / `exportOutputZip` → no-ops (desktop-only; `exportOutputZip` superseded by `exportZip`/`exportReceiptsZip`).
- `apiBridge.dialog.selectLocalFile` / `saveFile` → no-ops (desktop-only).
- `apiBridge.worker.*` → no-ops (desktop-only).
- `apiBridge.logging.*` → no-ops (desktop-only).
- `web/app/billing/page.tsx` "Open Letters Folder" / `web/app/payments/page.tsx` "Open Receipts Folder" menu items → no-ops (desktop-only D).

---

## 4. Security findings

- All routers use `authenticate` baseline (except by-design public: `auth`, `paymentLinks` token lookup, `webhooks`).
- Per-route RBAC via `requirePermission`.
- Project isolation enforced server-side on letters, payments, projects, units, files, reports, imports, PDFs, ZIPs, recalculation.
- Cross-project requests return 403 (tested in UI-003/UI-004 route tests).
- Client `projectId`/`unitId` cannot bypass authorization (verified: backend re-checks `req.user.projectIds`).
- Offline bypass removed (UI-006) — web fails closed on missing API config.
- File access project-scoped via R2 keys; signed URLs.
- No secrets in client; backend secrets server-only.
- Destructive ops (delete, restore, repair, recalculation, import commit) require confirmation + transaction.
- Recalculation transactional with full rollback on blockers/failures.
- Import commit transactional with full rollback on validation failure.
- Restore: safety backup + transaction + count verification + audit log.
- No sensitive token/password logging in web (verified via grep).

---

## 5. Financial findings

- Whole-rupee normalization via `normalizeMoney` throughout backend.
- Arrears stored-vs-computed reconciliation (CHG3-013) preserved.
- Recalculation server-side, transactional, no client authority.
- PDF generation read-only (no business writes).
- No changes to discount/late-fee/arrears/payment-allocation formulas.
- Receipt numbering provisional (`REC-<id>`) — deferred (F).
- Receipt QR/bank-section rendering omitted in cloud — deferred (F).

---

## 6. Data / migration findings

- Prisma schema matches required workflows; no missing migration.
- No SQLite dependency in web.
- No local filesystem dependency in web (R2 + downloads).
- Transactions used where required (imports, recalculation, restore, repair).
- FK relationships respected (orphan checks in repair).
- Existing data remains readable (190 backend tests pass).
- No migration would destroy/transform existing production data unexpectedly.

---

## 7. Browser real-world verification

**NOT VERIFIED — ENVIRONMENT BLOCKER.** No staging PostgreSQL (`localhost:5432` down, Docker daemon not running) and no browser test harness in `web/` (no jest/playwright/RTL installed). All 22 browser workflows in the gate spec are unverified at runtime.

Mitigation provided:
- Route-level HTTP tests (real Express + real `.xlsx`/real PDFs) for imports, ZIPs, backup verify, detailed-PDF route ordering.
- 28 frontend unit tests (Node built-in runner, zero deps) covering action availability, file validation, preview→commit gates, request shaping, 401/403/422/commit-failure handling, error mapping.
- Web typecheck + production build pass.

---

## 8. Required fixes before UI parity freeze (all applied)

1. Recalculation wiring (UI-002) — fixed.
2. Letterhead-validation false positive — fixed.
3. Batch PDF/receipt dead-worker buttons — fixed (routed to ZIP).
4. Batch result field-name mismatch — fixed.
5. `detailed-pdf` route shadowing — fixed.

---

## 9. Recommended non-blocking cleanup

- Remove dead desktop-only stubs from `apiBridge` (or leave documented D-class).
- Add FY selector to Reports (both desktop and web expose the API but neither uses it).
- Remove "Open Letters Folder"/"Open Receipts Folder" no-op menu items or document as D.
- CHG3-035 TypeScript cleanup (29 pre-existing errors).
- Sector asset upload timing UX (web requires saved project first).
- Receipt QR/bank-section rendering decision (deferred).
- Receipt numbering reconciliation (deferred).
- Auto-backup scheduler infra decision (deferred).

---

## 10. Final recommendation

**Do NOT declare "Web parity complete" yet.** All required user-facing workflows are implemented and statically verified, but the 22 browser workflows in §7 are NOT VERIFIED due to the environment blocker. UI-009 (parity freeze) should only proceed after real staging/browser verification, OR with an explicit documented exception for the unverified items.
