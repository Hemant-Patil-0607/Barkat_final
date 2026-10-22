# UI/UX PRODUCTION POLISH AUDIT — Barkat Cloud Web Product

- Date: 2026-10-21
- Scope: web cloud product only (`web/**` UI/UX + `web/e2e/**` runtime proof). Electron `src/` untouched (16 pre-existing Oct-19 diffs stay excluded from any diff review).
- Frozen integrations (unchanged, not started): Razorpay CHG3-015, PhonePe, WhatsApp, Email, R2 object storage.
- Backend: **zero production-code changes**. RBAC/authorization, financial formulas, allocation, arrears/discount/penalty, receipt numbering, API contracts, Prisma schema, backup integrity, migration logic: untouched.
- All changes remain **UNCOMMITTED** — user decides on commit/review.

Fixed by real runtime evidence, not inspection: Playwright/Chromium against the real Express (:3002) + real PostgreSQL (`barkat-pg`), proof spec `web/e2e/b17-polish.spec.ts` (T1–T8).

---

## A. Issues found & fixed

| ID | Severity | Page/Area | Action | Current (before) | Expected | Root cause | Fix | Regression proof |
|----|----------|-----------|--------|------------------|----------|------------|-----|------------------|
| P-UX1 | **P1** | Payments | Record / Edit payment | `handleModalOk` never set `loading`, so `confirmLoading` never engaged and the OK button stayed clickable — a double-click created **two payments** from one letter (financial duplication) | OK disabled while saving; exactly one POST per confirm | Page-wide `loading` state was never wired to the payment modal save | Dedicated `savingPayment` state owned by the payment modal, engaged in `try/finally`, wired to `confirmLoading` | T2: exactly **1 POST** to `/api/payments`; letter flips `is_paid='t'` in PostgreSQL (poll ≤5s) |
| P-UX2 | P2 | Units | Add/Edit unit modal OK | Save showed no success feedback; non-validation API failures (network/500) were swallowed — user got no toast and no idea whether the save happened | Success toast on save; honest error toast for non-validation failures; validation errors stay inline; failure keeps modal open | Success/error branches in `handleModalOk` had no user feedback | `message.success('Unit added' / 'Unit updated')`; `Could not save the unit: <err>` toast on non-validation error; modal stays open on failure | T1: title, Escape, empty-form errors, **double-click = exactly 1 POST**, failure keeps modal open |
| P-UX3 | P2 | Projects / Units / Billing / Payments / Settings | Every mutating control | A read-only role (verified permission set `dashboard:read, projects:read, units:read, billing:read, letters:read, payments:read, reports:read`) was presented with actions the backend refuses: **Edit/Delete Project, Add Project, Import Workbook, bulk delete**; units Add/Edit/Delete/import buttons were partially gated but row Edit/Delete + bulk delete were not; billing **Edit Letter / Generate Next FY / Recalculate / Delete / Generate Letters / bulk delete**; payments **Edit Payment / Delete Payment / Record Payment / Record Bulk Payments / bulk delete**; settings **Export Backup / Restore / Check & Repair**; rates modal **Add/Edit/Delete rate & slab** — every one of these can only ever return 403 | User does not see an action they cannot execute (hide-only; backend remains the boundary) | Frontend never consumed the runtime permission list for row actions; only nav menu (AppShell) and units import buttons were gated | Hide-only gating via `useAuth().hasPermission` keyed to the backend `requirePermission` map (`projects:write`, `units:write`/`units:delete`, `letters:write`/`letters:delete`, `payments:write`/`payments:delete`, `billing:write`, `backup:write`, `settings:write`). Rate-modal gating is self-contained (`billing:write`). Dead "More" menus with zero items are hidden entirely. Bulk-delete affordances hidden/disabled for non-deleters | T6 (viewer: Add Project/Import Workbook/More actions/Add Unit/Generate Letters/Record new payment/Restore/Repair all absent), T8 (admin keeps all controls after gating) |
| P-UX4 | P3 | Units / Billing / Payments (+projects, rates modal) | Empty tables | Bare antd "No data" — a new user on a fresh project has no idea what to do next | Empty state explains itself and points to the next action, like the existing reports-page pattern | Tables used default locale | Custom `locale.emptyText` on all four main tables + rate/slab tables inside the rates modal, with permission-aware copy ("Use Add Unit above…" vs "Units appear here once they are added by a user with edit access.") | T3 (empty seeded project): units / billing / payments texts asserted visible; reports text still asserted |
| P-UX5 | P3 | Units delete / Billing recalc / Settings restore | antd console warning `[antd: Modal] Static function can not consume context` | Warning appears when static `Modal.confirm` is used | Ideally use `App`-wrapped hook; **documented, not chased** (P3 pre-existing, cosmetic, no user-facing impact) | Static `Modal.confirm` usage predating antd v6 App context | Deferred — recorded as known noise | Spec-benign list (b17 monitor treats `[antd` lines benign; 0 pageerror/0 unexpected 4xx/5xx in T5/T7) |

### Test-hygiene fixes (not product defects; no backend/product code touched)
| ID | File | Problem | Fix |
|----|------|---------|-----|
| H1 | `web/e2e/b17-polish.spec.ts` | b17's throwaway "PRA Polish Project" seeds persisted between runs and polluted the shared dataset (broke b15's exact baseline once) | `test.afterEach` cascade-deletes the PRA project — spec is now self-cleaning |
| H2 | `web/e2e/b12-imports.spec.ts` | Importer treats an existing `unit_number` as a skip → leftover rows from a previous run made `before+3` non-deterministic | Pre-clean deletes RT-103/104/105 (and their letters/add-ons) at test start; commits are now always exactly the workbook's 3 rows |
| H3 | `web/e2e/b15-backup.spec.ts` | `rt-backup.json` was a stale artifact between sweeps → restore round-trip compared against a mismatched snapshot (order-dependent failure) | Artifact is now regenerated **in-test from live PostgreSQL** in the exact `createCloudBackup` format (15 tables; date-typed columns cast to full ISO the same way Prisma/JSON.stringify does) — baseline == artifact == post-restore, order-independent |

---

## B. PASS areas (verified, not claimed)

- **Modals/lifecycle**: billing generate (progress), letter breakdown (read-only), settings results, payments progress/preview (read-only), bulk payments + ImportWorkflowModal commit (guarded with loading/finally) — re-verified by b11/b12/b13/b14/b16/b17.
- **Loading/success/error feedback**: units/billing/payments/projects CRUD now surface success + honest failures (P-UX1/P-UX2; b10–b14 regression-proof).
- **Empty states**: all main data surfaces explain themselves (P-UX4; T3).
- **Mobile**: no page-level horizontal overflow at 375/390/480/768 on `/`, `/projects`, `/units`, `/billing`, `/payments`, `/reports`, `/settings`; modals bounded (T4).
- **Navigation**: menu flow, deep links, refresh, browser back, console-clean (T5); logout/deep-link reload (b15-authz, smoke).
- **Permission UX**: viewer sees a permission-filtered menu and no dead write/delete controls (T6); admin unaffected (T8). Backend `requirePermission` is untouched and remains the boundary (b15-authz API checks still green).
- **File/export UX**: receipts ZIP, letters ZIP, bulk PDF worker chain, Export Excel (real PK workbook) all green (b13/b14/b15-reports/b16).
- **Backup UX**: export fails closed without R2 with the honest error (no fake file); restore preview → explicit confirm → transactional restore → exact dataset round-trip (b15-backup).
- **Copy audit**: no stale Electron/local wording in user-facing strings; smoke asserts settings page cleanliness.
- **Console cleanliness**: T5/T7 monitor — 0 pageerror; only documented benign `[antd` deprecation warnings.

## C. NOT VERIFIED / out of scope

1. **Razorpay (CHG3-015), PhonePe, WhatsApp, Email, R2** — frozen by mandate; nothing started this session. Awaiting user go-ahead.
2. Real-R2 artifact download — environment fails closed by design (documented 500); D5/D6 remain runbook requirements for production R2 provisioning.
3. Electron UI/UX — out of scope for this audit (web product only).
4. Screen-reader/keyboard-focus accessibility audit of modals — not performed (future work; basic labels/aria-labels exist and were used by tests).
5. The `No projects yet` / viewer-hint copy variants are code-verified and typechecked, but this test DB always has projects, so the fully-empty projects table was exercised only via the rates-modal variant and T3's other surfaces.
6. Load/performance behavior — unchanged from the prior audit; not re-measured.

## D. Final check battery (section E)

| Check | Result |
|-------|--------|
| Backend jest | **211 passed / 1 skipped** (baseline unchanged — no backend edits) |
| Web `tsc --noEmit` | **0 errors** |
| Web production build (`next build`) | ✓ Compiled successfully, **12/12** static pages |
| Playwright (real Chromium + Express :3002 + `barkat-pg`) | **35/35 passed** — b10, b11, b12×2, b13, b14×2, b14a×7, b15-authz×2, b15-backup, b15-reports, b16×3, **b17×8 (T1–T8)**, backupUI, reportsfix, smoke×4 |
| Browser console | clean (0 pageerror / 0 unexpected 4xx-5xx; documented antd-noise list only) |
| Git | nothing committed; all polish changes uncommitted alongside the pre-existing Oct-19 Electron diffs |

## VERDICT

**UI/UX PRODUCTION READY: YES** — for the Barkat cloud web product, within this audit's mandate (no third-party integrations started; Electron excluded; everything uncommitted pending user review, and Razorpay CHG3-015 still awaits the user's go-ahead).
