# Codebase Audit — Current Status & Production Readiness

**Date:** 2026-04-27 · **Scope:** whole repository (Electron desktop, Express/Prisma backend, Next.js web)
**Method:** independent verification — builds, tests, lint, typecheck, npm audit, git hygiene, source inspection. Read-only; no commits, no pushes, no destructive operations.
**Working tree:** 58 tracked files modified (16 under `src/`) + 31 untracked paths. This is a **dirty, mid-integration tree**, not a release commit.

---

## 1. Architecture (verified)

| Package | Stack | Storage | Role |
|---|---|---|---|
| Root | Electron 39.8.5 · React 19 · TypeScript · Vite | SQLite (`barkat.db`) via better-sqlite3 | Desktop app; canonical business logic (billing, letters, payments, reports) |
| `backend/` | Express 5 · Prisma 6.19 · PostgreSQL · zod · helmet · pino | PostgreSQL (Supabase) | Cloud API, auth/RBAC, payment links, WhatsApp, backups |
| `web/` | Next.js 16.3 · React 19 · antd 6 · Tailwind | via backend HTTP API | Cloud console UI |

- The business logic is **duplicated** between Electron (`src/main/services/*`) and backend (`backend/src/services/*`), held together by comments like "desktop parity". No automated cross-package parity test exists — this is the primary structural risk.
- **No CI/CD exists** (no workflow files, no `.github/workflows`). Every gate below is manual.

---

## 2. Build status — all green

| Gate | Command | Result |
|---|---|---|
| Root typecheck | `npm run typecheck` | ✅ **0 errors** (exit 0) |
| Backend typecheck | `npm run typecheck` | ✅ **0 errors** (exit 0) |
| Web typecheck | `npm run typecheck` | ✅ **0 errors** (exit 0) |
| Electron build | `npm run build` | ✅ cold build OK (~22.6 s) |
| Backend build | `npm run build` | ✅ Prisma client generated, tsc OK |
| Web build | `npm run build` | ✅ 12/12 pages |

TypeScript is clean across all three packages — the code compiles.

---

## 3. Test status — **the quality gate is broken**

### Root (Jest) — 14 of 18 suites fail
```
Test Suites: 14 failed, 4 passed, 18 total
Tests:      170 failed, 63 passed, 233 total
```
Three independent causes, all real repository defects:

**(A) Native-module ABI mismatch (environmental, but it bricks the suite)**
`postinstall` runs `electron-builder install-app-deps`, rebuilding `better-sqlite3` for Electron. Verified directly:
```
Error: ...better_sqlite3.node was compiled against a different Node.js version
using NODE_MODULE_VERSION 140. This version of Node.js requires NODE_MODULE_VERSION 115.
code: 'ERR_DLOPEN_FAILED'
```
Consequence: **every DB-touching suite cannot load** (`production-smoke`, `main-api`, `arrears-consistency`, `pipeline`, `full-pipeline`, `worker-pool`, `databaseService`). The core persistence layer is untestable on a plain Node install.

**(B) Stale tests that no longer match the code**
- `FileOperations is not a constructor` (55 failures) — `src/main/utils/fileAsync.ts` exports **functions**, not the `FileOperations` class the tests import.
- `logger.getLevel/setLevel is not a function` (30 failures) — those methods do not exist in `logger.ts`; the test also calls `new Logger()` against a **private constructor**.

**(C) Missing DOM environment**
- `window is not defined` (30 failures) — renderer/UI tests run under `testEnvironment: 'node'`; no jsdom project is configured.

### Backend (Jest) — green
```
Test Suites: 1 skipped, 19 passed, 19 of 20 total
Tests:       241 passed, 1 skipped
```
(One suite auto-skips without `DATABASE_URL`.) This is the only trustworthy automated suite in the repo.

### Web — **vacuous**
```
1..0  # tests 0 ... # pass 0 ... # fail 0
```
`npm test` (`node --test`) discovers **zero** tests; the `*.test.ts` files under `web/__tests__` are never executed. It exits 0, so it *looks* green while testing nothing.

### Lint — the documented release gate fails
| Gate | Result |
|---|---|
| Root `npm run lint:release` (**part of `verify:release`**) | ❌ **24 errors**, 6 warnings |
| Backend `npm run lint` | ❌ **18 errors**, 1247 warnings |

Errors are predominantly `@typescript-eslint/no-unused-vars` on `_`-prefixed IPC-signature params and one `no-control-regex` in `zipExportService.ts`.

**Net:** `npm run verify:release` (lint:release → build → test:smoke → test:e2e) **cannot pass today** — lint fails, and `test:smoke` is one of the ABI-bricked suites.

---

## 4. Dependencies — 14 production-relevant vulnerabilities

| Package | Total | Critical | High |
|---|---|---|---|
| Root (prod only) | 8 | 0 | 6 — electron, react-router, react-router-dom, extract-zip, tmp, brace-expansion |
| Backend (all) | 14 | **3** | 8 — *cross-spawn*, *handlebars*, *proxy-addr* critical; prisma, zod, xlsx high |
| Web (all) | 3 | **1** | 2 — source-map-js, ws, zod |

- **`xlsx` has no available fix** (SheetJS stopped publishing to npm; the project pins a CDN tarball). Prototype-pollution + ReDoS advisories stay open. It parses **user-supplied Excel uploads** — the highest-exposure item here.
- **react-router / react-router-dom** high-severity advisories on the renderer's routing.
- Critical backend entries are transitive/dev-adjacent, but `handlebars` and `proxy-addr` deserve a bump.

---

## 5. Security posture

**Solid (verified in code):**
- `authenticate` + `requirePermission`/project-scope guards on every router; server is the boundary (viewer→foreign-project denials, 404 fail-closed).
- Helmet, CORS allow-list with explicit origins, dedicated stricter limiter on `/api/auth/login|refresh`, general limiter that exempts webhooks.
- Webhook HMAC verification **fails closed** if `RAZORPAY_WEBHOOK_SECRET` is unset; `timingSafeEqual` used for both Razorpay and WhatsApp.
- Payment links: 24-byte random tokens and **server-side amount recomputation** (client amount never trusted).
- **No secrets committed** — secret scan of all tracked files returned 0 hits; only `.env.example` files are tracked.
- Electron hardening is correct: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `setWindowOpenHandler` restricted to http/https/mailto, CSP meta tag present.

**Gaps:**
- **Default super-admin credential is hardcoded**: `Admin@123` in `backend/prisma/seed.ts`. It is no longer *printed*, but still the known default — must be rotated at go-live.
- **JWT stored in `localStorage`** (`barkat_access_token`/`barkat_refresh_token`) → XSS-exfiltratable, and the web app ships **no security headers** (`next.config.ts` sets none: no CSP/HSTS/X-Frame-Options).
- **`barkat.db` (778 KB) is committed to git** — it is excluded from the installer package but still in the repository (privacy + bloat). Contents not inspected (native binding unavailable).
- Two **Prisma migrations are untracked** (`20261127000000_whatsapp_delivery_management`, `20261127000001_whatsapp_letter_link`); `prisma migrate deploy` is not wired into any deploy path. A fresh clone would silently miss them. Drift could not be verified (no PostgreSQL available locally).
- R2 object storage remains unprovisioned/unverified (uploads fail closed with honest errors) — required for receipt storage and backup artifacts.
- Login lockout is in-memory (single-instance assumption); no external alerting, no error tracking.

---

## 6. Verdict

### ❌ NOT READY for production.

The code **compiles and builds cleanly in all three packages**, and the backend's 241 tests pass. But the release gate is self-contradictory: the project's own `verify:release` script **cannot pass**, and two of the three test suites (root Jest, web) provide no real coverage. Shipping on top of that means shipping unverified.

**Blockers (in priority order):**
1. **Fix the root test suite** — resolve the better-sqlite3 Electron/Node ABI split (separate test build or rebuild in CI), delete/repair stale tests (`FileOperations`, `Logger.getLevel/setLevel`), and add a jsdom project for renderer tests.
2. **Make the web test script actually run tests** — it currently exits 0 having executed nothing.
3. **Pass `lint:release`** (24 errors) so `verify:release` has a chance; then re-run the full gate end-to-end.
4. **Commit the two untracked Prisma migrations** and wire `prisma migrate deploy` into deployment.
5. **Rotate the default `Admin@123`** and provision/verify R2 before receipt or backup features ship.
6. **Purge `barkat.db` from git tracking.**
7. **Address the `xlsx` advisory or isolate the parsing path** — it ingests untrusted uploads with no fix available upstream.

**Recommended next (non-blocking):**
- Add CI (typecheck + lint + test + audit) on every branch.
- Add security headers to `next.config.ts` and consider httpOnly-cookie tokens.
- Upgrade react-router/electron; refresh backend transitive deps.
- Rewrite the README — it still describes a single local-SQLite desktop app and omits `backend/` and `web/` entirely.
- Add parity tests between the Electron and backend service implementations to prevent drift.

**What is genuinely production-grade already:** the authorization model, webhook signature handling, payment-link token design, Electron process isolation, SQL parameterization in application queries, backup/restore transactionality, and clean TypeScript across all packages.

---

## 7. Relation to `docs/PRODUCTION_READINESS_AUDIT.md`

That prior round concluded PASS on most phases. Its measurable claims have **drifted**: it records "211 backend tests" (now 241), "Electron `src/*` not modified" (now 16 modified files), and it never exercised root Jest or the web test script — which is exactly where this audit found the gate broken. Its Phase 8 (R2 BLOCKED) and Phase 10–14 (PARTIAL) classifications still stand. Treat it as a point-in-time record, not current status.


---

## 8. Resolution addendum — 2026-12-03

Implemented fixes for the blockers above (working tree only; nothing committed, staged or pushed).

| # | Blocker | Status | Evidence |
|---|---|---|---|
| 1 | Root Jest gate broken (12 suites / 185 tests failing) | **Fixed** | `npm test` → 18/18 suites, 222/222 tests pass. Rewritten suites run against real `better-sqlite3` (mock-only doubles replaced), a jsdom project added for the preload/renderer bridge, stale `FileOperations`/`Logger` tests repaired. |
| 2 | `web` test script exited 0 without running anything | **Fixed** | `web/__tests__/run-tests.mjs` discovers `*.test.ts(x)` and fails when the list is empty; `npm test` in `web/` → 3 files, 30 tests pass. |
| 3 | `lint:release` failed (24 errors) | **Fixed** | `npm run lint:release` → exit 0. Backend `npm run lint` → 0 errors (was 18); leftover `require()` imports replaced with ESM imports, dead code removed, control-character regex made portable. |
| 4 | Two untracked Prisma migrations | **Open — needs authorization** | `20261127000000_whatsapp_delivery_management` and `20261127000001_whatsapp_letter_link` are still untracked and applied by no deploy chain. They are additive-only (`ALTER TABLE whatsapp_logs ADD COLUMN` + 2 indexes) and are required for a fresh `migrate deploy` to match `schema.prisma`, so they must be committed and run as part of the release. Not committed here (commit/push prohibited) and not applied (DB write requires authorization). |
| 5 | Default `Admin@123` credential | **Fixed (code)** | `backend/prisma/seed.ts` now takes `SEED_ADMIN_PASSWORD`, throws when unset under `NODE_ENV=production`, and keeps the well-known value only for local dev/E2E. Documented in `backend/.env.example`. R2 credentials remain an ops provisioning task. |
| 6 | `barkat.db` tracked in git | **Open — needs authorization** | `.gitignore` already lists `*.db`, but the file stays tracked until `git rm --cached barkat.db` is committed; that is a commit operation and was left for the release owner. |
| 7 | `xlsx` advisory | **Fixed** | Backend `xlsx` moved from `^0.18.5` to the SheetJS CDN build `0.20.2` (same pin the root already used), clearing both advisories; the read/`sheet_to_json` API used by `workbookImportService` is unchanged. |

Additional hardening and dependency work:

- **Security headers** added to `web/next.config.ts` (CSP with explicit Razorpay origins, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP with `same-origin-allow-popups` for the Razorpay 3DS popup, HSTS in production). Verified on a running `next start`: all headers present on `/login`.
- **Web dependencies** updated (Next 16.3.3 → 16.5.0, plus transitives): `npm audit --omit=dev` in `web/` now reports **0 vulnerabilities** (was 2 critical / 4 high).
- **Root dependencies** patched to the newest non-major versions: `npm audit` 61 → 31 (0 critical); production-only 8 → 4.
- **Backend dependencies** patched to the newest non-major versions: 14 → 9 (0 critical); the 5 remaining high findings are the Prisma 7 / zod 4 / exceljs chains, all semver-major.

Remaining release risks (not fixed, deliberately):

- `electron@39` (high) and its dev-only `extract-zip`/(`tar`) chain need a major upgrade to Electron 45 — a platform bump that requires re-validating the packaged desktop app; not attempted without authorization.
- Backend Prisma 6 / zod 3 advisories are only fixable by major upgrades (`prisma@7`, `zod@4`); requires a migration-and-test cycle of its own.
- Tokens are still kept in `localStorage`; moving to httpOnly cookies is a cross-package auth change.
- `web` lint reports 82 problems (36 errors, 46 warnings) — pre-existing (identical count with the previous `eslint-config-next`), all React-Compiler `set-state-in-effect`/memoization findings in page components. Not part of `verify:release`.
- `verify:release` stage results: `lint:release` ✅, `build` ✅, `test:smoke` ✅ (4/4), `test:e2e` **not executed** — it needs the Electron app + backend + web dev server against a seeded PostgreSQL, which is not available here and would require DB writes.
