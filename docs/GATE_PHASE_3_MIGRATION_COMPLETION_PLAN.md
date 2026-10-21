# GATE — Phase 3 Migration Completion & Cutover Plan

**Gate type:** PLANNING / RECOVERY — NO IMPLEMENTATION
**Date:** 2026-09-24
**Baseline commit:** `037ffed` (`fix: restore web parity for auth billing and payments`, branch `main`)
**Status:** `Migration complete: NO` · `Push 037ffed: HOLD` · `Implementation: NOT AUTHORIZED`

All findings below are verified against the working tree at `037ffed` (clean except two known
untracked artifacts). Nothing in this document changes code, schema, infrastructure, or git state.

---

## 1. Executive summary

Barkat is a **dual-architecture repository**: the Electron + SQLite app (`src/`, `barkat.db`,
`electron-builder.yml`) is fully intact and buildable, while the Web stack (`web/` Next.js +
`backend/` Express + Prisma) has achieved UI/CRUD parity (Gate 2 PASS, commit `037ffed`) but is
**not production-complete**. The backend cannot currently boot (pre-existing parse error), no
PostgreSQL is reachable, no production data has moved, external integrations are code-only, and
deployment/CI do not exist.

Phase 3 closes these gaps in ten controlled gates (3A–3J) via 37 tracked changes (CHG3-001…037):
5 P0 · 16 P1 · 11 P2 · 5 P3. Ten decisions are required before or during execution (none may be
assumed). Electron stays fully operational until an explicit, evidence-gated cutover decision.

---

## 2. Current dual architecture

### Legacy (operational, untouched by every migration commit)

```text
Electron Renderer (src/renderer, 9 pages)
      ↓ apiBridge (src/renderer/src/services/apiBridge.ts, 96 methods)
      ↓ Preload / IPC (src/preload)
      ↓ Electron Main services (src/main/services: PaymentService, MaintenanceLetterService,
         BatchOperationsService, BasePDFGenerator, InvoiceGenerator, ReportExportService, …)
      ↓ SQLite (barkat.db, 13 domain tables, src/main/db/schema.ts)
```

### Web (UI/CRUD-complete, not production-ready)

```text
Next.js 16 App Router (web/, 8 routes + login/reset-password)
      ↓ apiBridge / apiClient (HTTP + JWT, cloud-mode stubs for desktop-only ops)
      ↓ Express API (backend/src/server.ts, 15 route modules)
      ↓ Services (backend/src/services, 16 modules)
      ↓ Prisma ORM (backend/prisma/schema.prisma, 24 models)
      ↓ PostgreSQL (NOT provisioned; connection strings are placeholders)
```

> **The migration is additive and both architectures currently coexist.** Electron is not
> deprecated or retired — no such project decision exists. Forensic evidence: zero `src/`
> modifications in any migration commit (`docs/GATE_MIGRATION_TRUTH_AUDIT.md` §5).

---

## 3. Definition of "Barkat Web Migration Complete"

### Architecture
- Web production path runs with zero Electron dependency (no IPC, no SQLite, no local files).
- PostgreSQL (Supabase per `backend/.env.example`) is the authoritative Web database.
- All required Web services boot and pass health checks (`GET /health`, `/api/health`).
- An explicit Electron cutover/deprecation decision is recorded (retain, deprecate, or retire).

### Functional
- Every Electron capability has a Web equivalent **or** a recorded deferral: imports, Excel
  export, PDF/invoice/receipt generation, QR/letterhead upload + validation, backup/restore/repair,
  password-reset delivery, source-arrears detail.

### Data
- Production `barkat.db` migrates to PostgreSQL via the idempotent script with zero unexplained
  variance, and reconciliation evidence (counts, relationships, financials) is signed off.

### Security
- JWT/RBAC/session controls production-ready; L2/L3 residual gaps closed or risk-accepted;
  no secrets in repo; no hash/token leakage; abuse-resistant public endpoints.

### Financial
- Desktop↔Cloud calculation divergences resolved (L2 G-FIN series verified closed) and locked by
  differential tests; webhook fractional-rupee item investigated; reconciliation evidence signed off.

### Integrations
- Razorpay, WhatsApp, R2, and email are **provisioned** (not merely coded) and verified with live
  sandbox/production tests.

### Deployment
- Frontend + backend + database deploy reproducibly from git with migrations, env, CORS, health
  checks, logs, monitoring, and rollback procedures. CI enforces lint/typecheck/tests/build.

### Operations
- Backup/restore/recovery runbooks, error monitoring, staging validation, and rollback paths exist
  and have been exercised at least once.

---

## 4. Migration gaps (verified current state)

### 4.1 Fixed since L2 — do not reopen
Message system, route RBAC (`037ffed`), ResetPassword + MaintenanceRateModal ports, ErrorBoundary
wiring, `useSearchParams`/Suspense, GST duplication + `%` label, `snapshot_uses_sector_config`,
paid-detection rounding, unit-type normalization, `IS NULL` rate fallback, branch-address
preservation, receipt-snapshot normalization, migration-script idempotency (upserts), JWT 15m,
passwordHash exclusion (explicit `select` in `userService.ts`), lockout (`failedLogins` in
`authService.ts`), payment-order rate limiter, `prisma generate` in build, `NEXT_PUBLIC_API_URL`.

### 4.2 Still open
| # | Gap | Evidence | Severity |
|---|-----|----------|----------|
| 1 | Backend does not boot: parse error `storageService.ts:51` (`Promise<void}`) via backup routes | `npx tsx src/server.ts` → esbuild `Expected ">" but found "}"` | P0 |
| 2 | No reachable PostgreSQL; no migration ever executed | TCP 5432 false; no daemon/service | P0 (env) |
| 3 | `prisma/migrations/` generated locally, uncommitted | untracked `20260907070739_init` | P1 |
| 4 | No email provider; reset tokens go to `console.log` | `passwordResetService.ts:28-29` + TODO | P0 |
| 5 | No PDF generation (letters/invoices/receipts are JSON stubs) | no PDF lib in backend; `BasePDFGenerator` Electron-only | P1 |
| 6 | No Excel export / imports in cloud (explicit rejects) | `apiBridge.ts:224,255,257,259,361` | P1 |
| 7 | No file-upload endpoint (multer unused; QR/letterhead dead) | zero `multer` route usage | P1 |
| 8 | No backup restore / DB repair in cloud (rejects) | `apiBridge.ts:386,454` | P1 |
| 9 | Razorpay/WhatsApp/R2 coded but unprovisioned | all `.env.example` placeholders | P1 |
| 10 | One-time (non-link) payment scope undefined | link flow only (`paymentLinks.ts`) | P1 |
| 11 | PhonePe interface-only; implement/defer/remove undecided | `paymentGateway.ts` abstraction | P2 |
| 12 | Source-arrears history view missing in cloud | L2 G-FIN12, unverified need | P2 |
| 13 | Webhook fractional-rupee bug (Truth Audit §20) | `webhookService.ts:112`, unverified | P0 |
| 14 | Reset-token console logging | `passwordResetService.ts:29` | P2 |
| 15 | CSRF / refresh-race / proactive expiry / 403 specificity / stale-user hardening | Gate 1 audit, unchanged code | P1/P2 |
| 16 | Dead `projectAccess.ts` middleware (relation used, file unimported) | zero importers | P3 |
| 17 | Zero web tests; no visual/auth tests committed | `web/**/*.test.*` → none | P1 |
| 18 | No Sentry/monitoring; no CI workflows; no staging | repo-wide grep + `.github/` empty | P1/P2 |
| 19 | Type cleanups: 6 `as unknown as`, `any[]`, import paths, local types, `reactStrictMode:false`, dormant Cypress | Truth Audit §§12–13, L2 | P2/P3 |
| 20 | Frontend hosting undecided; `backend/vercel.json` legacy `builds` syntax; CORS prod values pending | repo-wide deploy-config glob | P1 |

**Missing source documents (reported, not invented):**
`docs/GATE_FULL_MIGRATION_AUDIT.md`, `docs/GATE_PHASE_2_COMPLETION_AUDIT.md`,
`docs/GATE_INTEGRATION_ACCEPTANCE.md`. Used instead: `GATE_MIGRATION_TRUTH_AUDIT.md`,
`GATE_L2_GAP_RISK_ASSESSMENT.md`, `GATE_L3_RECOVERY_IMPROVEMENT_PLAN.md` (CHG-001…037 —
superseded below by CHG3-xxx; old IDs never reused), plus direct repo verification.

---

## 5. Workstreams

- **A — Backend Recovery:** fix boot blocker, prove boot + health, regression-test the module.
- **B — PostgreSQL & Prisma:** provision, commit-vehicle for migrations, `migrate deploy` in pipeline.
- **C — Feature Parity:** PDF, Excel, uploads, restore/repair, email, arrears-detail decision, stub audit.
- **D — Data & Reconciliation:** dry-run → execute → validate → financially reconcile → sign off.
- **E — Integrations:** Razorpay, one-time scope, PhonePe decision, WhatsApp, R2 lifecycle.
- **F — Security Completion:** residual L2/L3 items + tests.
- **G — Deployment/CI/Observability/Tests:** hosting, pipelines, monitoring, web test suites, cleanup.
- **H — Validation & Cutover:** staging, prod smoke, reconciliation sign-off, explicit Electron decision.

---

## 6. CHG3 inventory

Format: ID · workstream · severity · current → target · files · validation/acceptance.
(Dependencies in §7; rollback notes inline. No old CHG IDs reused.)

### Phase 3A — Backend Recovery
- **CHG3-001** · A · **P0** · `storageService.ts:51` parse error → backend boots to `Listening` +
  `/health` 200. Files: `backend/src/services/storageService.ts`. Validation: `tsc --noEmit`
  clean for the module, boot test, new unit test for R2-config/mock paths. Rollback: trivial
  revert; no schema/data touch.

### Phase 3B — PostgreSQL & Prisma
- **CHG3-002** · B · **P0** · No database → provisioned PostgreSQL (Supabase per `.env.example`),
  connection verified from backend host. Validation: `prisma db pull` / connectivity check in CI.
  Rollback: N/A (additive infra).
- **CHG3-003** · B · **P1** · Untracked local `migrations/` → committed initial migration via a
  **separate DB gate** (never bundled into feature commits); `prisma migrate deploy` wired into
  deploy pipeline. Files: `backend/prisma/migrations/`. Validation: fresh-database deploy applies
  cleanly. Rollback: `migrate resolve`/down-migration per DB runbook.

### Phase 3C/D — Data migration & reconciliation
- **CHG3-004** · B/D · **P0** · `migrate-sqlite-to-pg.ts` never executed → `--dry-run` clean, then
  executed against staging PG (idempotent upserts; SQLite source never modified). Validation:
  row counts per table match.
- **CHG3-005** · D · **P1** · Seed/roles minimal → staging roles + non-prod test users (viewer-grade
  restricted account for RBAC drills). Files: `backend/prisma/seed.ts` (+docs, no prod secrets).
- **CHG3-006** · D · **P0** · No reconciliation evidence → `validate-migration.ts` passes with
  signed report: counts (users/projects/units/letters/payments/receipts/add-ons/configs),
  relationships (FKs, ownership, project/payment/snapshot links), financials (totals, GST,
  arrears, discounts, paid state, receipt snapshots), history (timestamps, immutable snapshots).
  Gate: no cutover without this artifact.

### Phase 3E — Feature completion
- **CHG3-007** · C · **P1** · PDF stubs → server-side letter/invoice/receipt PDF generation
  (approach: library vs service — decision D-10). Storage via CHG3-019. Acceptance: byte-identical
  financial content vs Electron PDFs on a fixture set.
- **CHG3-008** · C · **P1** · Excel export rejects → cloud Excel export for reports (and units
  where Electron has it). Acceptance: exported workbook opens with correct totals.
- **CHG3-009** · C · **P2** · Excel/workbook/ledger imports reject → implement or explicitly
  defer with UI gating (decision D-5). No silent failures either way.
- **CHG3-010** · C · **P1** · No upload endpoint → multipart upload (QR/letterhead) with type/size
  validation, ownership + permission checks, R2 storage. Acceptance: end-to-end upload→render.
- **CHG3-011** · C · **P1** · Restore/repair stubs → cloud restore + integrity repair (or explicit
  ops-runbook alternative with decision record).
- **CHG3-012** · C · **P0** · `console.log` reset tokens → real email delivery for password reset
  (provider: decision D-1), templates, failure handling, no token logging, expiry enforcement.
- **CHG3-013** · C · **P2** · Arrears-history detail absent → port or record deferral (verify need
  against Electron usage first).
- **CHG3-014** · C · **P2** · Desktop-only stub audit (dry-run/worker/shell/dialog/database-repair):
  confirm each rejection/no-op is intentional and user-visible where reachable.

### Phase 3F — External integrations
- **CHG3-015** · E · **P1** · Razorpay code-only → keys + webhook secret provisioned, order/verify/
  webhook exercised in sandbox then production, idempotency + reconciliation verified.
- **CHG3-016** · E · **P1** · One-time payment scope undefined → implement or defer (decision D-4).
- **CHG3-017** · E · **P2** · PhonePe → implement / defer / remove (decision D-3).
- **CHG3-018** · E · **P1** · WhatsApp code-only → credentials, phone config, approved templates,
  webhook + delivery-status handling, retries/logging, live test message.
- **CHG3-019** · E · **P1** · R2 code-only → bucket provisioned, upload API, private/public policy,
  signed URLs + expiry, ownership/authorization, validation/limits, deletion + orphan cleanup.

### Phase 3G — Security completion
- **CHG3-020** · F · **P2** · Token console logging → removed/redacted (pairs with CHG3-012).
- **CHG3-021** · F · **P1** · No CSRF → token/cookie hardening for state-changing routes with tests.
- **CHG3-022** · F · **P1** · Refresh race → single-flight/rotation safety with tests.
- **CHG3-023** · F · **P2** · No proactive expiry → idle/absolute session policy + UX.
- **CHG3-024** · F · **P2** · Generic 403s → specific forbidden handling (no data leakage).
  Extends to input-validation coverage: `validate` middleware currently used only on
  `auth.ts` + `users.ts` (verified); expand to all mutating routes with regression tests.
- **CHG3-025** · F · **P2** · Stale `localStorage` user → revalidation hardening.
- **CHG3-026** · F · **P3** · `urlencoded extended:true` → `false`/remove with regression test.
- **CHG3-027** · F · **P0** · Suspected fractional-rupee bug `webhookService.ts:112` → investigate
  against fixtures; fix if confirmed (financial corruption risk).
- **CHG3-028** · F · **P3** · Dead `projectAccess.ts` middleware → remove with import-graph proof.
- **CHG3-029** · F · **P1** · No auth/RBAC tests → login/refresh/permissions/isolation suite.

### Phase 3H — Deployment, CI, observability, tests
- **CHG3-030** · G · **P1** · No frontend hosting → hosting decision (D-2), `NEXT_PUBLIC_API_URL`,
  CORS origins, health checks, domain/TLS. Backend `vercel.json` modernized as needed.
- **CHG3-031** · G · **P1** · No deploy pipeline for DB → `migrate deploy` step with
  approval + backup precondition.
- **CHG3-032** · G · **P1** · No CI → workflows: lint → typecheck → tests → build → migration
  validation → deploy → smoke.
- **CHG3-033** · G · **P1/P2** · No monitoring → error tracking (+APM optional) frontend and backend.
- **CHG3-034** · G · **P1** · Zero web tests → unit suite for financial/normalization logic +
  committed Playwright smoke (auth guard, login replace, CRUD happy paths).
- **CHG3-035** · G · **P2** · Type/UI cleanup batch: 6 casts, `any[]`, import paths, local types,
  `reactStrictMode` evaluation, dormant Cypress decision.

### Phase 3I — Production end-to-end validation
- **CHG3-036** · H · **P0** · No prod proof → staging validation + production smoke + financial
  reconciliation sign-off (depends on CHG3-006 evidence + live integrations).

### Phase 3J — Cutover decision
- **CHG3-037** · H · **P1** · No decision → recorded outcome: retain Electron (dual-run), deprecate
  (maintenance-only), or retire (archive + docs). Criteria in §16. Never silent deletion.

**Counts: P0 5 (001, 004, 006, 012, 027) · P1 16 · P2 11 · P3 5 — total 37.**

---

## 7. Dependency graph

```text
CHG3-001 backend boot
   ↓
CHG3-002 PostgreSQL provisioned ─→ CHG3-003 migrations committed + deploy wiring
   ↓
CHG3-004 data migration (dry-run → execute) ─→ CHG3-005 test users
   ↓
CHG3-006 reconciliation evidence (HARD GATE for everything below needing data)
   ↓
CHG3-010 uploads ─→ CHG3-019 R2 ─→ CHG3-007 PDFs ─→ CHG3-018 WhatsApp attachments
CHG3-012 email (independent track once boot+DB exist)
CHG3-008/009/011/013/014 (independent tracks once boot+DB exist)
   ↓
CHG3-015 Razorpay ─→ CHG3-027 webhook money correctness ─→ CHG3-016/017 decisions
CHG3-020…028 security tracks (mostly parallel; 029 tests last)
   ↓
CHG3-030/031 hosting+DB deploy ─→ CHG3-032 CI ─→ CHG3-033 monitoring ─→ CHG3-034/035 quality
   ↓
CHG3-036 staging + prod smoke + reconciliation sign-off
   ↓
CHG3-037 cutover decision
```

Repo-discovered edges: backup routes import the broken storage module (001 blocks **all**
backup/R2 work); letter PDF/WhatsApp-attachment flows require stored PDFs (007 requires 019);
`migrate deploy` requires the committed migration (003); reconciliation requires executed data
(004→006); webhook money paths require live gateway events (015→027).

---

## 8. PostgreSQL migration strategy
1. Provision (CHG3-002): Supabase per `.env.example`; record URLs only in secret store, never repo.
2. Commit vehicle (CHG3-003): separate DB gate commits `migrations/` + `package-lock.json` if
   adopted; never bundled with feature work.
3. Execute (CHG3-004): snapshot `barkat.db` (immutable copy) → `migrate deploy` on staging →
   `migrate-sqlite-to-pg.ts --dry-run` → review variance → execute → re-run idempotency proof
   (second run changes zero rows).
4. Rollback: SQLite source untouched until CHG3-006 sign-off; PG restored from pre-migration
   snapshot on failure; app stays on Electron during the entire window.

## 9. Data reconciliation strategy
`validate-migration.ts` + signed report covering §14 counts/relationships/financials/history.
Any variance gets a variance note (explained + accepted) or a fix + re-run. **Cutover is blocked
without this artifact.** Financial fixtures must include boundary values (0.50 rounding, partial
payments, GST slabs, sector vs project banks).

## 10. Missing feature plan
Per-change acceptance in §6 (007–014). Rule: one change per track, no bundling; every former
stub ends in exactly one state — implemented, explicitly deferred with UI gating, or replaced by
a documented ops procedure. Silent failures are defects.

## 11. Security completion plan
Per-change detail in §6 (020–029). Order: secret/token hygiene (020, 012) → transport/session
(021–025) → money-path correctness (027) → cleanup (026, 028) → tests (029) locking all of it.
Backend RBAC middleware and route guards are accepted as-is (Gate 2).

## 12. External integrations plan
Code-vs-provisioned split enforced: nothing counts as done without a live sandbox/production
transaction trace. Razorpay (015) before webhook money (027); R2 (019) before PDFs/attachments
(007/018); email (012) on its own track; PhonePe/one-time gated by decisions D-3/D-4.

## 13. Deployment architecture

```text
Browser → Next.js hosting (D-2) → Express API (backend/vercel.json lineage)
 → PostgreSQL (Supabase) → R2 + Razorpay + WhatsApp + Email
```

Per-environment env matrix (values in secret store): `DATABASE_URL/DIRECT_URL`, `AUTH_SECRET`,
JWT lifetimes, Razorpay keys + webhook secret, WhatsApp token/IDs/templates, R2 keys/bucket/URL,
`NEXT_PUBLIC_API_URL`, `PUBLIC_URL`, `CORS_ORIGIN`, `BACKUP_ENCRYPTION_KEY`, rate-limit tuning,
`LOG_LEVEL`. Migrations run as a gated pipeline step with backup precondition; health endpoints
gate traffic; rollback = previous deployment + DB snapshot restore procedure.

## 14. CI/CD plan
Workflows (CHG3-032): on PR — lint, typecheck (web + backend), jest, `next build`, migration
`--dry-run` validation; on `main` — build artifacts, `migrate deploy` (staging auto / prod
manual approval), deploy, then Playwright smoke (CHG3-034) against the live URL. No workflow
writes secrets; staging required before any production promotion (or a recorded waiver).

## 15. Rollback strategy
- **App deploy:** redeploy previous green build; frontend/backend version-pinned pairs.
- **DB migration:** `migrate resolve` + down path per runbook; pre-migration snapshot mandatory.
- **Data migration:** original SQLite file preserved read-only until CHG3-006 sign-off; re-runnable
  upserts make re-execution safe.
- **Integrations:** kill-switches — rotate webhook secrets, disable gateway/test mode, pause
  WhatsApp templates, R2 bucket versioning for object recovery. No destructive rollback without a
  rehearsed runbook.

## 16. Electron cutover strategy

```text
Dual Architecture (today)
 → Web Feature Complete (§6 E-tracks done)
 → Data Migration Verified (CHG3-006 signed)
 → Production Deployment (3H green)
 → Parallel Validation (fixed window running both; variance log empty)
 → Cutover Decision (CHG3-037, recorded retain/deprecate/retire)
 → Possible Electron Retirement (archive, docs, no silent deletion)
```

Transition criteria are the exit criteria of 3E/3D/3H/3I respectively; the decision itself
requires reconciliation evidence + smoke results + owner sign-off. Default if evidence is
inconclusive: **retain Electron**.

## 17. Phase gates 3A–3J
Each phase: entry criteria (prior exits + decisions), approved CHGs (§6), rules (small focused
commits, no scope bundling, failing physical verification blocks exit), tests, exit criteria,
rollback criteria, gate decision (GO / CONDITIONAL / BLOCKED).

| Phase | CHGs | Exit = |
|-------|------|--------|
| 3A Backend Recovery | 001 | boot + health + module tests green |
| 3B PG + Prisma | 002, 003 | app connects; fresh-DB deploy applies |
| 3C Data migration | 004, 005 | idempotent load, counts match |
| 3D Reconciliation | 006 | signed reconciliation report |
| 3E Features | 007–014 | acceptance per change, stubs resolved |
| 3F Integrations | 015–019 | live transaction traces |
| 3G Security | 020–029 | tests green, hygiene verified |
| 3H Deploy/CI | 030–035 | reproducible deploy + green pipeline |
| 3I E2E validation | 036 | staging + prod smoke signed |
| 3J Cutover | 037 | recorded decision |

## 18. Acceptance criteria (migration-complete checklist)
Architecture decoupled from Electron · PostgreSQL authoritative · services healthy · all §6
changes accepted · reconciliation signed · security tests green · integrations live-traced ·
reproducible deploy + CI + monitoring · backup/restore exercised · cutover decision recorded.

## 19. Risks
Backend unbootable until 001 (blocks everything) · silent financial variance without 006/027 ·
webhook abuse without secret rotation · data loss if SQLite discarded early (forbidden by §8) ·
scope creep via bundled changes (forbidden by phase rules) · decisions assumed instead of recorded
(§20) · pushing `037ffed` conflated with migration progress (it is UI/CRUD parity only).

## 20. Decisions required (none assumed)
- **D-1** Email provider (Resend/SES/SMTP/…) for password reset + receipts.
- **D-2** Frontend hosting (Vercel recommended — backend already targets it — or alternative).
- **D-3** PhonePe: implement / defer / remove from Web scope.
- **D-4** One-time (non-link) payment scope: implement / defer.
- **D-5** Excel imports: implement / defer-with-UI-gating.
- **D-6** Arrears-history detail: port / defer (verify need first).
- **D-7** Staging environment: provision / waiver.
- **D-8** Commit vehicle for `migrations/` + `package-lock.json` (separate DB gate).
- **D-9** Monitoring vendor (Sentry recommended per L3 / alternative).
- **D-10** PDF rendering approach (server library vs external service).

## 21. Recommended execution order
001 → 002 → 003 → 004 → 005 → 006 (hard gate) → 010 → 019 → 007 → 012 → 008/009/011/013/014 →
015 → 027 → 016/017 → 018 → 020–029 → 030/031 → 032 → 033 → 034/035 → 036 → 037.
Parallelizable after 001+002: 012, 020–026, 028, 032 (skeleton), 035.

---

*Planning artifact only. No code, schema, infrastructure, commit, or push results from this gate.*
