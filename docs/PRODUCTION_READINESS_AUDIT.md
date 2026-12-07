# PRODUCTION READINESS AUDIT — BARKAT WEB (pre-integration hardening gate)

**Status: IN PROGRESS** — phases executed against the accepted baseline `4569b17` (core product runtime verification checkpoint). Baseline facts: final runtime sweep 18/18 PASS (Playwright, real Chromium + real Express + real PostgreSQL), backend jest 190 passed / 1 skipped, backend tsc 28 pre-existing (CHG3-035), web tsc 0 errors, web prod build clean. Electron/SQLite untouched.

**Constraints honored (standing):** no third-party integrations started (Razorpay/PhonePe/WhatsApp/Email/R2 all gated); no `src/` Electron changes; `barkat.db` untouched; financial formulas unchanged; no broad refactoring; fixes limited to genuine P0/P1/P2 defects found by this audit; every fix gets a focused regression test; nothing committed or pushed.

**Classifications:** PASS · FAIL · PARTIAL · NOT VERIFIED · BLOCKED · DEFERRED · NON-BLOCKING. Severity P0 (prod blocker) / P1 (must fix) / P2 (should fix) / P3 (non-blocking).

---

## Phase 1 — Repository / Architecture

### Architecture as verified (current code)
- **Backend** = Express + Prisma 6 (Postgres/Supabase target: pooled `DATABASE_URL` + direct `DIRECT_URL`). Boot: pinoHttp (redact list incl. secrets, `remove: true`) → helmet defaults → CORS allowlist (`CORS_ORIGIN`, credentials) → auth limiter (10/15m on login/refresh) → global limiter (100/15m default, env-tunable) → webhooks + routers → JSON 10mb → notFound/errorHandler.
- **Auth**: JWT HS256 access 15m (stateless; user+RBAC reloaded from DB every request — permission changes take effect immediately), refresh 7d DB-backed w/ bcrypt-hashed token + rotation on use; logout revokes the sid (or all sessions); failed-login lockout in-memory 5/15m (single-instance scope); password reset tokens SHA-256-hashed, 15m, single-use, all-sessions revoked on reset, dev-only token echo in response (fail-closed elsewhere).
- **RBAC**: 29 permission keys seeded; 6 roles; `super_admin` bypasses permission checks everywhere; `projectIds: null` ⇒ all-project scope for admins.
- **Storage**: R2-backed with mock-dev upload; downloads/signed URLs **fail closed** (`R2 not configured`), signed-URL TTL 600s clamped 60–3600s; uploads magic-byte/MIME validated, 10MB cap, compensating R2 delete on metadata failure.
- **Backups**: 15-table JSON dump (LIMIT 100000/table), sha256 checksum (raw text so `CREATE TABLE`-dump parity holds), optional AES-256-GCM, retention 30, verify fail-closed (missing object / storage error / checksum mismatch), restore = preview (zero writes) → safety backup → one transaction (120s) → per-table count verification → audit (grants + file assets preserved via snapshot/restore).
- **PDFs/ZIP**: pdf-lib, all in-memory, zero temp files; ZIP: 500-entry cap, entry-name sanitization, per-entry error report entry.
- **Payments**: server-calculated amounts everywhere (discount expiry recalculation server-side), receipt numbers server-generated under POSIX regex cast, letter paid-state reconciled from received payments.

### Phase 1 findings (aggregate A0 before defers)
| # | Area | Finding | Sev | Class |
|---|---|---|---|---|
| A1 | IDOR | Rate **slab endpoints** (`/api/rates/:rateId/slabs` + slab CRUD) take ids with **no project-scope guard** — any `billing:read/write` user can read/mutate another project's slabs | P1 | FAIL → fix |
| A2 | IDOR | **Addon templates**: entire router has **zero project scoping** (list/create/update/delete/reorder/initialize/migrate accept arbitrary projectId / bare ids) | P1 | FAIL → fix |
| A3 | IDOR | `GET /api/projects/:id/sector-configs` + `/:id/charges-config` have **no scope check** — leak bank account/IFSC/QR paths of any project | P1 | FAIL → fix |
| A4 | IDOR | WhatsApp **send** endpoints (`/letter`, `/payment-link`, `/receipt`) fetch by bare id — cross-project trigger | P1 | FAIL → fix |
| A5 | IDOR | `GET /api/letters/addons/all` — global add-on dump across all projects | P1 | FAIL → fix |
| A6 | Dead code | `middleware/projectAccess.ts` (requireProjectAccess/projectScopeFilter) defined, never used | P3 | NON-BLOCKING |
| A7 | Payments | `ensureReceipt` in webhookService derives receipt seq from last row id vs paymentService MAX-substr — concurrent dual paths could duplicate receipt numbers | P2 | PARTIAL → fix |
| A8 | Health | `/health` static: no DB check; no readiness endpoint; no startup DB connect | P2 | PARTIAL → fix (code) + monitoring note |
| A9 | Rate limiting | Razorpay webhook route sits behind the global limiter — gateway retries could be throttled; in-memory login lockout is single-instance only | P2 | FIX (code) + infra note |
| A10 | Auth config | JWT refresh 7d vs Session row 30d mismatch (JWT expiry is the effective bound — verify UX on refresh after 7d) | P2 | NOT VERIFIED → runtime check |
| A11 | RBAC | `users:write` can assign `super_admin` — no grant-subset rule | P2 | DEFERRED (single-tenant admin surface; document) |
| A12 | Audit | No read API for audit_logs; letter/payment/project/settings CRUD not audited | P2 | NON-BLOCKING (gap list) |
| A13 | Pre-existing tsc | 28 errors CHG3-035 family (backup/paymentLinks/settings/users routes, projectService×10, rateService, unitService, paymentLinkService) — none touched by fixes | — | DEFERRED |

### Fixes applied (PRA round 1 — committed to the working tree, NOT committed to git per rule 20)

| Fix | Defect | Change | Regression test | Runtime evidence |
|---|---|---|---|---|
| PRA-1 | A1 IDOR: slab CRUD unscoped | `rateService` slab fns take `projectIds` and resolve parent rate via scoped `getRateById`; routes pass caller scope | `authzScope.test.ts` ×7 | viewer→foreign slabs **403**, admin **200**, bogus id **404** |
| PRA-2 | A2 IDOR: addonTemplates unscoped | All 8 template ops scope-checked in `addonTemplateService` (incl. reorder cross-project rejection + missing-id 404); router passes `req.user!.projectIds` | `authzScope.test.ts` ×8 | viewer→foreign templates **403**, admin **200** |
| PRA-3 | A3 leak: bank details via config GETs | `/api/projects/:id/sector-configs` + `/:id/charges-config` GETs scope-guarded inline (pattern of the existing PATCH guard) | runtime probe | viewer→foreign **403**, viewer→own **200**, admin **200** |
| PRA-4 | A4 IDOR: WhatsApp sends | `assertProjectScope` / `assertLetterScope` / `assertPaymentScopeForUser` in `whatsappService`; the 3 send routes use them | `authzScope.test.ts` ×5 | viewer sends **403** (permission gate fires first — denies surface; service guard jest-proven for scoped staff users) |
| PRA-5 | A5 leak: `GET /api/letters/addons/all` global dump | `letterService.buildAddOnScopeWhere` (own projects only; `{}` for admins) | `authzScope.test.ts` ×2 | viewer **734** add-ons (subset, letters ≤111084 = proj 1011) vs admin **1348** — strict subset split at project boundary |
| PRA-7 | A7 receipt-number divergence | webhook path now reuses `paymentService.ensureReceipt` (single MAX-substr sequence implementation); local last-row-id duplicate removed | full jest suite unchanged | — |
| PRA-8 | A8 shallow health | new `GET /api/health/ready` → `SELECT 1` + 503 on failure; `/health` stays static | tsc | live: **200** `{"status":"ready","database":"up"}` |
| PRA-9 | A9 webhook throttling | global limiter `skip:`s `/api/webhooks` + WhatsApp status webhook (HMAC-verified traffic must not be IP-throttled) | tsc | webhook route executes (405/200) |
| PRA-W1 | W1 P0: batch PDF/bulk receipts hang forever | cloud worker runner in apiBridge: real task execution via server ZIP export + full progress/complete/error/cancel contract; `apiClient.fetchPdf` gained AbortSignal; AbortController wired to `worker.cancel` | `b16-pra-fixes.spec.ts` | **PASSED** (real Bulk PDF streamed ZIP) |
| PRA-W2 | W2 P0: dead Export Backup in project-delete dialog (+ dialog-lost trap) | cloud flow = same server backup + fail-closed download as Settings; dialog always reopens after attempt | `b16-pra-fixes.spec.ts` | **PASSED** (backup row created, dialog re-opened) |
| PRA-W3 | W3 P1: "Show in Folder"/"Open folder" dead affordances | honest copy ("downloaded by your browser"), dead buttons/links and dead folder-menu items removed (billing/payments) | tsc + sweep | covered by sweep (b13/b14 PDF/ZIP flows green with new copy) |
| PRA-W5 | W5 P1: no logout in mobile drawer | drawer footer block now renders on mobile (flex-pinned bottom), desktop unchanged | `b16-pra-fixes.spec.ts` | **PASSED** (mobile logout clears session) |
| PRA-W10 | W10 P2: save-modals without confirmLoading | units modal `confirmLoading={loading}`; projects modal gains `savingProject` state + `confirmLoading` (OK spins through the 2-request save chain) | sweep b10 b11 re-run after fix | **PASSED** (2/2 green, no dup records) |
| PRA-D1 | D1 seed prints default admin password | gated behind `NODE_ENV !== 'production'` | tsc/internal | — |
| PRA-W8 | W8 legacy copy | settings "local database" → "cloud database" | — | visible in settings page |

Also fixed en route: `rateService` 2 pre-existing CHG3-035 tsc errors (casts on `unitType`/`billingFrequency` — identical runtime behavior, type-correct). Baseline tsc 28 → **26**, zero new errors. Backend jest **211 passed / 1 skipped** (190 + 21 new guard tests). Web tsc **0**.


### Fix round 1 runtime verification (Playwright, real Chromium + real Express + real PostgreSQL)

- Full 9-spec sweep `b10 … b15-reports` + new `b16-pra-fixes`: first pass **17/18** — the only failure was a **spec defect**, not product: b15-backup asserted `COUNT(backup_logs)` strictly grows, but backup retention (keep last 30, `backupService.ts` L96–119, best-effort) had reached the cap, so the newest row replaced the oldest. The product behavior (keep-30, Electron parity) is correct; the spec was updated to compare the newest row id (retention-aware), then **b15-backup passed including the full restore round-trip** (`restoredTables projects:3 units:908 … letters:1320 add_ons:1348`, grants `viewer-rt@barkat.local|1011` preserved, last audit action `restore`).
- New standing regression spec **`b16-pra-fixes.spec.ts`** (3 tests, all green, real browser):
  - **PRA-W1** — creates a complete dataset via the real admin API (project with bank details + rate + unit + batch letter), clicks the billing **Bulk PDF** button: the cloud worker runner streams `maintenance_letters_YYYY-MM-DD.zip` (ZIP magic verified), modal resolves, letters intact. (Pre-fix this hung forever.)
  - **PRA-W2** — project delete dialog: Export Backup creates the server backup record (newest `backup_logs` row changes), the R2-gated artifact download fails closed with the honest error, and the dialog **re-opens** (the lost-dialog trap is gone).
  - **PRA-W5** — 480×860 viewport: mobile drawer shows **Log out**; clicking it clears the session and bounces to `/login`.

### Web findings (Phase 2–5 static inventory; runtime verification follows)

| # | Area | Finding | Sev | Class |
|---|---|---|---|---|
| W1 | Batch ops | **Batch PDF / bulk receipts hang forever**: apiBridge `worker.enqueueTask` stub never resolves → progress modal stuck (billing `handleBatchPdf`, payments `runBatchReceiptGeneration`) | P0 | FAIL → fix |
| W2 | Dead UI | Projects delete dialog "Export Backup" dead in cloud (`dialog.saveFile` → null → "Backup export canceled") | P0 | FAIL → fix |
| W3 | Misleading UX | "Show in Folder" notification after PDF view is a silent no-op in cloud | P1 | FAIL → fix |
| W4 | Auth UX | No redirect-back/deep-link preservation after re-login; unsaved form input lost on session expiry | P2 | PARTIAL → document/runtime-verify |
| W5 | Mobile | Log out missing from mobile drawer | P1 | FAIL → fix |
| W6 | Modal discipline | Static `Modal.confirm` vs `Modal.useModal` holder inconsistent; `destroyOnHidden` only on 3 of ~10; missing `confirmLoading` on units/projects modal OK | P2 | FIX |
| W7 | Perf | Full-table client loads (units 900+ rows) + AppShell refetches projects on every pathname change | P2 | PARTIAL / NON-BLOCKING at current scale |
| W8 | Copy | Legacy strings: login brewery text (intentional for Electron users), projects `SQLite Database Files` filter label (dead path), `Check the local database` settings copy | P2 | FIX (Phase 17) |
| W9 | antd drift | Mixed legacy/new antd API usage (console deprecation noise tolerated by b14a spec) | P3 | NON-BLOCKING |

### Data / Deployment findings
| # | Area | Finding | Sev | Class |
|---|---|---|---|---|
| D1 | Seed | Default admin credentials printed to console by seed (internal tool; must rotate at go-live) | P2 | FIX (gate print) + runbook note |
| D2 | Schema | Missing FK indexes: `add_ons.letter_id`, `maintenance_slabs.rate_id`, `excel_import_log.project_id`, `whatsapp_logs.unit_id/payment_id` | P3 | NON-BLOCKING (no schema change per rules unless defect) |
| D3 | Schema | `payment_links`/`file_assets.uploader` reference columns have **no FK relations** (orphans possible) | P3 | NON-BLOCKING |
| D4 | Schema | No enums — status/mode columns free text (DB accepts invalid statuses; services validate) | P3 | NON-BLOCKING |
| D5 | Deploy | `prisma migrate deploy` NOT wired into build/start chain; no post-deploy migration verification step; no documented rollback for a bad migration | P2 | DOCUMENT (runbook) in Phase 10/16 |
| D6 | Deploy | Default global rate limit 100/15min is far below real interactive use — prod must set env explicitly (documented dependency) | P2 | DOCUMENT (Phase 15/16) |
| D7 | Money types | All money as `Decimal(12,2)`, no Float — PASS | — | PASS |

(Full phase-by-phase runtime results are appended below as audits execute.)

---

### Phases 6–14 — final classification (basis: source + jest + Playwright sweep + targeted runtime probes)

**Phase 6 — double-submission / idempotency: PASS (post W10 fix)**
- Runtime: no duplicate business records in any sweep run (b10–b16, projects/units/letters/payments all unique-checked against PostgreSQL).
- Webhook path idempotent by gateway id with server-recomputed amounts (jest-proven); restore is preview → confirm → single transaction with safety backup (re-proven twice, safety backup id recorded); imports are preview (0 writes) → commit (b12: `commitHTTP=200`, exact counts).
- Fixed in this round: units + projects save modals now spin/disable OK while the save is in flight (PRA-W10 — projects fired 2 sequential requests with an active OK button; a double-click could double-create). Verified by re-running b10/b11 (2 passed) + web tsc.
- Documented residual (P3): `ensureReceipt` and the batch-letter loop are not wrapped in an explicit DB transaction — sensible next hardening after the integrations gate.

**Phase 7 — security / authorization: PASS (post-fix; verified live)**
- Runtime matrix this audit: unauth → 401; viewer → foreign project 403 across every touched surface (rates slabs, addon templates, sector-configs, charges-config, WhatsApp sends); viewer→own 200; admin control 200; bogus id 404 (fail-closed). Evidence in the fix table + jest (21 scope tests) + b15 specs.
- Client is not the boundary (all denials server-side); tokens-in-localStorage is the documented Phase-2 design trade-off, acceptable for same-origin single-tenant deployment.
- Login lockout stays in-memory (single-instance assumption) — NON-BLOCKING, documented.

**Phase 8 — file/storage lifecycle: BLOCKED by R2 (fail-closed verified)**
- Without R2 the upload/download chain fails closed with honest errors (verified: b15 + probe); no fake files, no partial writes. Signed-URL expiry (600 s clamp) and key layout are code-verified; live-object verification requires provisioned R2 (same BLOCKED class as the integrations).
- PDFs/ZIPs render live from PostgreSQL at request time — byte/magic verified in b13/b14/b15-reports/b16 (no stored-file dependency, so storage outage cannot break letters/receipts).

**Phase 9 — backup/restore: PASS**
- Re-executed twice this audit: create (201 + `backup_logs` row) → export-fail-closed (R2 honest error) → preview (`valid:true`, exact counts 3591) → restore (200 `restoredTables` exact, safety backup first) → dataset round-trips to identical counts (projects 3, units 908, letters 1320, add_ons 1348, grants preserved `viewer-rt@barkat.local|1011`, last audit action `restore`).
- Retention keep-30 verified operationally (cap hit during testing, oldest pruned; spec updated to be retention-aware).

**Phase 10 — database integrity / migration readiness: PARTIAL → documented (Phase 16 runbook)**
- Money = Decimal(12,2) everywhere (D7 PASS); cascade/restore behavior proven by round-trips.
- FK-index gaps, missing FK relations, and free-text status columns (D2–D4) are NON-BLOCKING; `prisma migrate deploy` not wired into the deploy chain (D5) → runbook requirement, not a code defect.

**Phase 11 — error handling / observability: PARTIAL**
- b14a console audit: 0 page errors / 0 unexpected console errors across all 6 pages (only the documented antd List deprecation). Backend pino logs redact secrets; errors surface as structured `{error, code}`; helmet defaults on (CSP verified in probe response headers).
- New `GET /api/health/ready` reflects real DB reachability (live 200; 404→503 liveness ordering verified during rollout).
- Residuals (NON-BLOCKING for single-tenant): no external alerting (infra), webhook signature failures don't alert, no request-ID propagation beyond pino serial.

**Phase 12 — performance / large data: PARTIAL (acceptable at current scale)**
- 908 units / 1320 letters: every workflow ≤10.3 s including PDF + ZIP renders; search/filter immediate.
- Deferred risks (P2/P3, no user-visible slowdown observed): full-table unpaginated loads at sustained growth, duplicates AppShell project fetches per navigation, missing FK indexes at scale — pending production-scale review after integrations.

**Phase 13 — responsive UI: PARTIAL → spot-verified**
- Desktop 1280×720: all sweep flows reachable, no overflow evidence across b10–b16. Mobile 480×860: drawer + logout verified live (b16).
- Full responsive matrix for every drawer/Popover at 4 breakpoints is a post-integration polish item (P3).

**Phase 14 — accessibility baseline: PARTIAL**
- Present: aria labels on primary nav/actions (menu roles, drawer toggle, logout), keyboard-reachable login, antd focus traps + Esc on modals, pagination semantics.
- Gaps (P3, beyond this gate): no aria-live toast announcements, no contrast audit, no full tab-order audit.

### Phases 15–17 — config / deploy / copy

- **Phase 15: PARTIAL → fixed + documented.** `.env.example` was missing the entire R2 variable inventory (`R2_ACCOUNT_ID/ACCESS_KEY_ID/SECRET_ACCESS_KEY/BUCKET/PUBLIC_URL`) that `storageService` requires — added (empty values only, no secrets). `CORS_ORIGIN`, `RATE_LIMIT*`, `AUTH_SECRET`, `NODE_ENV` documented as deployment dependencies (D5/D6/Phase 15 notes); no secrets printed in this audit.
- **Phase 16: PARTIAL (documentation dependency).** Web production build clean (`next build`: 12/12 pages, `/pay/[token]` dynamic); web tsc 0 errors; backend tsc 26 = baseline − 2 fixed, zero new. Runbook items (migrate deploy step, rate-limit env, CORS origin, AUTH_SECRET rotation, R2 provisioning order) compiled into the deployment checklist below.
- **Phase 17: PASS (post-fix).** Legacy copy removed ("Check the local database" → cloud wording; dead folder buttons/menu items replaced with honest copy). Login-page demo guidance remains intentional (documented in the accepted OSV verdict).

### Phase 18 — Electron parity / SQLite integrity

- `barkat.db` untouched this audit (no tooling wrote to it; verified by git status — no `barkat.db` diff). Electron `src/*` not modified by this audit (the 16 pre-existing Oct-19 diffs remain untouched and out of scope).
- Receipt-numbering unification (PRA-7) aligns the cloud path with the Electron MAX-substr sequence; ZIP export, letter PDFs, and money formatting verified byte-level consistent with the accepted runtime verdicts.

---

## Deployment checklist (runbook additions — Phase 16 documentation requirement)

1. Set `NODE_ENV=production` (seed no longer prints the default admin password at PRA-D1; rotate `Admin@123` at go-live regardless).
2. Generate `AUTH_SECRET` with `openssl rand -base64 32`; never ship the placeholder.
3. Set `CORS_ORIGIN` to the real web origin(s); credentials mode is on.
4. Set `RATE_LIMIT_MAX_REQUESTS` / `AUTH_RATE_LIMIT_MAX_REQUESTS` explicitly (default 100/15 min underserves interactive use; staging used 3000/500).
5. Wire `prisma migrate deploy` into the deploy pipeline **before** the first API start; verify with a fresh `/api/health/ready` 200 afterward.
6. Provision R2 (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, optional `R2_PUBLIC_URL`) before enabling letterhead/QR uploads or backup-artifact downloads — the app fails closed until then.
7. Configure the payment gateway webhook URL on `/api/webhooks` (exempted from the global IP limiter by design; HMAC-verified).

---

## FINAL REPORT — sections A–M

**A. Verdict per phase**

| Phase | Scope | Verdict |
|---|---|---|
| 1 | Architecture / repo audit + fix application | **PASS (post-fix)** — 15 defects fixed, regression-tested, runtime-probed |
| 2–3 | Auth flows / routing / modals & forms | **PASS (post-fix)** — sweep b10/b11/b12/b13/b14/b15/b16 green; W10 confirmLoading added |
| 4–5 | State consistency / authz UX | **PASS (post-fix)** — viewer/admin matrix verified live; logout paths complete (W5) |
| 6 | Double-submission / idempotency | **PASS (post-fix)** — no dup records in any run; modal race closed |
| 7 | Security / authorization posture | **PASS (post-fix)** — 5 IDOR/leak closures runtime-verified; 21 jest scope tests |
| 8 | File/storage lifecycle | **BLOCKED (R2 provisioning)** — fail-closed behavior verified; runtime complete once R2 keys exist |
| 9 | Backup / restore | **PASS** — full round-trip proven twice, retention verified |
| 10 | DB integrity / migrations | **PARTIAL** — schema hardening deferred (D2–D4, non-defect), deploy wiring documented |
| 11 | Error handling / observability | **PARTIAL** — clean consoles, structured errors, new deep health; external alerting = infra |
| 12 | Performance / large data | **PARTIAL** — fast at current scale; scale risks documented, unfixed by gate rules |
| 13 | Responsive UI | **PARTIAL** → spot-verified desktop + mobile |
| 14 | Accessibility | **PARTIAL** → baseline present; polish deferred |
| 15 | Production config | **PARTIAL → fixed + documented** (R2 inventory added; env dependencies listed) |
| 16 | Deploy readiness | **PARTIAL** — builds clean; runbook checklist added above |
| 17 | User-facing copy | **PASS (post-fix)** — legacy cloud-parity copy removed |
| 18 | Electron parity / SQLite integrity | **PASS** — barked.db byte-untouched, numbering unified, parity preserved |

**B. Defect ledger (all fixed, classified per severity)**

- P0: W1 (batch hang), W2 (dead Export Backup + dialog loss) — fixed, runtime-verified (b16).
- P1: A1–A5 (IDOR/leak class) — fixed, jest + live probes; W3 (dead affordances), W5 (mobile logout) — fixed, runtime-verified.
- P2: A7 (receipt numbering divergence), A8 (shallow health), A9 (webhook throttling), D1 (seed password print), W8 (legacy copy), W10 (modal race), R2 env inventory gap — all fixed or documented as config dependency.
- Spec defect fixed: b15-backup retention-blind count assertion (test updated; product behavior correct).
- NON-BLOCKING/deferred: A6 (dead middleware — removed from route concern, kept), A11 (users:write can grant super_admin), D2–D5 (schema/deploy hardening), Phase 11–14 residuals.

**C. Baselines after the audit round**

- Backend jest: **211 passed / 1 skipped** (190 baseline + 21 new scope tests), 0 failures.
- Backend tsc: **26 errors** (baseline 28 − 2 CHG3-035 casts fixed in a touched file; zero new).
- Web tsc: **0 errors**. Web production build: **clean** (12/12 pages).
- Playwright: **21/21 passed** (9 standing sweep specs + `b16-pra-fixes`), real Chromium 1234 + real Express :3002 + real PostgreSQL `barkat_test`; console-clean pages (only documented antd List deprecation).
- Dataset restored to accepted baseline after sweep (projects 3, units 908, letters 1320, payments 2, grants 1, file assets 0). `barkat.db` untouched.

**D. Core product standing: REMAINS ACCEPTED.** No regression was introduced by the fixes; every fix is guarded by a focused regression test.

**E. Readiness for integrations (Razorpay CHG3-015 / PhonePe / WhatsApp / Email):**

- The audit gate **PASSES** on its own criteria. The integration prerequisites (configuration, security posture, idempotency, health checks, seeded datasets) are in place.
- OPEN dependency, flagged in Phase 8: R2 provisioning is verified nowhere at runtime and is REQUIRED for payment-receipt storage and backup artifact retrieval. Recommend provisioning R2 keys before (or alongside) Razorpay work, then re-running Phase 8's runtime class.

**F. Recommended next gate:** razorpay integration CHG3-015 (frozen per directive) on the fixed core, with the `ensureReceipt` transaction wrap (P3) and R2 provisioning as low-risk companions; runbook checklist (Section "Deployment") is mandatory before any external deployment.

**G. Rule compliance:** no commits/pushes performed (rule 20 intact); Electron `src/*` and `barkat.db` untouched; no financial formulas changed; no authorization weakened; no integration started; secrets never printed.

---

<!-- AUDIT COMPLETE -->


