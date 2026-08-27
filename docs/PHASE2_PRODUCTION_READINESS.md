# Phase 2 — Production Readiness Audit

> Generated: 2026-08-28 | Branch: `main` @ `63301c4` | `typecheck` PASS

## 1. Supabase/PostgreSQL Not Provisioned

- **Status:** BLOCKED — CLIENT/EXTERNAL ACTION REQUIRED
- **File:** `backend/.env.example:3` `DATABASE_URL` / `DIRECT_URL` empty; `backend/prisma/schema.prisma:10` datasource
- **Risk:** No cloud DB, no `prisma migrate deploy`, no staging data
- **Required:** Create Supabase project, set envs in `backend/.env` and Vercel, run `npx prisma migrate deploy && npx prisma db seed`
- **Verify:** `npx prisma db pull` succeeds, `GET /health` connects

## 2. R2 Production Configuration Not Provisioned

- **Status:** BLOCKED — CLIENT/EXTERNAL ACTION REQUIRED
- **File:** `backend/src/services/storageService.ts:7` `R2_ACCOUNT_ID/ACCESS_KEY_ID/SECRET_ACCESS_KEY/BUCKET/PUBLIC_URL`
- **Risk:** PDFs fall back to `https://mock-storage.local/` (`storageService:17`), WhatsApp sends placeholder URL
- **Required:** Create R2 bucket `barkat-storage`, API token, set 5 envs, `npm install @aws-sdk/client-s3` (already in `package.json:24`)
- **Verify:** `POST /api/backups` returns real `https://pub-*.r2.dev/...`

## 3. Vercel/Backend Not Deployed

- **Status:** BLOCKED — CLIENT/EXTERNAL ACTION REQUIRED
- **File:** `backend/vercel.json:1`, `vercel.json:1`, `backend/src/server.ts:79` port 3000
- **Risk:** No public API, `VITE_API_URL` unset, cloud mode never exercised
- **Required:** Import `backend/` to Vercel (`@vercel/node`), set all envs, deploy; import root to Vercel (`vite build`)
- **Verify:** `GET https://…/health` 200, `GET https://…/api/health` 200

## 4. DATABASE_URL Not Configured

- **Status:** Same as #1
- **File:** `backend/.env.example:3`
- **Verify:** `echo $DATABASE_URL | grep postgres` in CI

## 5. Staging Migration Not Executed

- **Status:** BLOCKED — depends on #1
- **File:** `backend/scripts/migrate-sqlite-to-pg.ts:1`, `backend/scripts/validate-migration.ts:1`
- **Risk:** Financial history unvalidated
- **Required:** `npx tsx scripts/migrate-sqlite-to-pg.ts --dry-run` then real run (never deletes `barkat.db:1`)
- **Verify:** `validate-migration.ts` exits 0, log row counts

## 6. Migration Validation Not Completed

- **Status:** Same as #5
- **Verify:** `SUM(final_amount)` SQLite vs PG <0.01, `SUM(payment_amount)` <0.01, FK check 0

## 7. Full UAT Not Completed

- **Status:** PENDING — requires staging
- **File:** `docs/PHASE2_MIGRATION_CHECKLIST.md:1`
- **Verify:** Manual 20-step smoke (`PHASE2_DEPLOYMENT.md:9`)

## 8. WhatsApp PDF URL Placeholder

- **Status:** CODE GAP — HIGH
- **File:** `backend/src/routes/whatsapp.ts:15` `https://storage.barkat.local/letters/${letterId}.pdf`
- **Risk:** Meta rejects invalid domain, user gets broken link
- **Required:** Replace with `pdfStorageUrl` from `maintenance_letters.pdfStorageUrl` (R2 URL after `storageService.uploadToR2`); fallback to `storageService` mock only in dev with warning
- **Verify:** `POST /api/whatsapp/letter` uses real R2 URL, logged in `whatsapp_logs.storageKey`

## 9. Cloud Backup No Schedule

- **Status:** CODE GAP — MEDIUM
- **File:** `backend/src/services/backupService.ts:10` only manual `POST /api/backups`
- **Risk:** Operator forgets, no recovery point
- **Required:** Add cron (Vercel Cron `vercel.json crons` or node-cron in `server.ts` startup) — daily 02:00 IST
- **Verify:** `backup_logs:471` has `triggeredBy=cron` entry next day

## 10. Cloud Backup Encryption Not Implemented

- **Status:** CODE GAP — MEDIUM
- **File:** `backend/src/services/backupService.ts:24` `Buffer.from(json)` plain; `backend/.env.example:48` `BACKUP_ENCRYPTION_KEY` unused
- **Risk:** R2 bucket leak exposes all society data
- **Required:** AES-256-GCM encrypt before `uploadToR2` when key set; store `iv+authTag` prefix; decrypt in restore
- **Verify:** Download R2 object, not JSON-parseable without key

## 11. Cloud Backup Retention Not Enforced

- **Status:** CODE GAP — MEDIUM
- **File:** `backend/src/services/backupService.ts:58` `listBackups` no delete
- **Risk:** R2 fills, cost, also no GDPR retention
- **Required:** After create, `deleteMany` where `createdAt < now-30d` (or `keep 30`) + `deleteFromR2`
- **Verify:** Create 31st backup, oldest deleted from R2 and `backup_logs`

## 12. Password Reset Flow Missing

- **Status:** CODE GAP — HIGH
- **File:** `backend/src/routes/auth.ts:1` has login/refresh/logout/change-password/me; no `POST /auth/forgot-password` / `POST /auth/reset-password`
- **Risk:** Locked-out user cannot recover; support burden
- **Required:** Add `passwordResetTokens` table or reuse `sessions` with type, email token (15m expiry, single-use), bcrypt new password
- **Verify:** Request → email (or log in dev) → reset → login with new password → old token 410

## 13. Society Isolation — Complete Query Audit Pending

- **Status:** CODE GAP — CRITICAL
- **File:** Every `prisma.*.findMany/findUnique` in `backend/src/services/*` + `routes/*`; fixed `letters:44 deleteAddOn` + `whatsapp:8` public split in `63301c4`, but `rates.ts:32 slabs`, `projects.ts:38 sector-configs/charges-config`, `reports` filters need line-by-line audit
- **Risk:** User A reads/writes Society B
- **Required:** Checklist per query (see `docs/PHASE2_SECURITY.md` to be created) + integration test: userA→projectB 403, userB→projectA 403, admin→both 200, direct `GET /api/letters/:id` with cross-project id
- **Verify:** `backend/src/__tests__/isolation.test.ts` against staging PG — 3 cases above + report/export + billing createBatch with foreign `projectId`

## 14. CORS Production Verification Pending

- **Status:** CONFIG GAP — MEDIUM
- **File:** `backend/src/server.ts:28` `CORS_ORIGIN ?? 'http://localhost:5173'`, `helmet()`
- **Risk:** Wildcard `*` + `credentials:true` breaks; missing prod domain → cloud mode blocked by `index.html:9 CSP connect-src`
- **Required:** Set `CORS_ORIGIN=https://barkatms.com,https://www.barkatms.com` in Vercel; verify preflight `OPTIONS` and `connect-src` includes `https:`
- **Verify:** Browser `fetch https://api.../health` from `https://barkatms.com` 200

## 15. JWT localStorage Needs Review

- **Status:** ACCEPTED RISK — MEDIUM
- **File:** `src/renderer/src/services/apiClient.ts:48` `localStorage barkat_access_token` + `AuthContext:8`
- **Risk:** XSS → token theft; `access 15m` mitigates but not `httpOnly`
- **Required:** Document risk; Electron `safeStorage` is future improvement, web `httpOnly` cookie requires backend `Set-Cookie` + CSRF. No change now, review logged
- **Verify:** CSP `index.html:9` blocks inline script; `sanitize` audit

## 16. Structured Production Logging Missing

- **Status:** CODE GAP — MEDIUM
- **File:** `backend/src/middleware/error.ts:42` `console.error`, no `pino`
- **Risk:** No searchable auth/payment/webhook/WhatsApp/backup logs in production
- **Required:** Add `pino` + `pino-http`, never log `password/AUTH_SECRET/RAZORPAY_KEY_SECRET/WHATSAPP_ACCESS_TOKEN`; add `audit_logs` already covers admin
- **Verify:** `GET /health` logs with `requestId`, `POST /api/auth/login` failure logs without password

## 17. Payment Secret Redaction Not Tested

- **Status:** TEST GAP — MEDIUM
- **File:** `backend/src/services/webhookService.ts:36` `webhookPayload` stored as `Json`, `storageService:17` logs key only
- **Risk:** `audit_logs.details` or pino could leak `RAZORPAY_KEY_SECRET`
- **Required:** Unit test: webhook with secret in payload → stored/logged output does not contain `key_secret`; manual grep `rg -i secret`
- **Verify:** CI `npm test -- paymentSecret.test.ts` passes

## 18. Production Lint Warnings

- **Status:** NON-BLOCKING
- **File:** `backend/*` prettier warnings (trailing commas) — `npm run lint: 30` warnings
- **Required:** `npm run format` (`prettier --write .`) before deploy; keep `lint:release --max-warnings 0` for CI
- **Verify:** `npm run lint` exits 0

## 19. Database-Dependent Tests Not Run vs Staging PG

- **Status:** TEST GAP — HIGH
- **File:** `backend/src/__tests__/billing.test.ts:1` pure, but no `prisma` integration; `src/__tests__/main/utils/databaseService.test.ts:20` fails without `better-sqlite3` rebuild
- **Required:** Add `backend/src/__tests__/isolation.test.ts`, `payment.test.ts` with `DATABASE_URL` staging, `prisma.$transaction` isolation, run in CI with Supabase
- **Verify:** `DATABASE_URL=... npm test -- isolation.test.ts` 200/403 assertions

## 20. Production Configuration Incomplete

- **Status:** CONFIG GAP — HIGH
- **File:** `backend/.env.example:48` lists 8 groups; Vercel envs not set, `PUBLIC_URL` not set (payment link `https://.../pay/${token}`), `WHATSAPP_VERIFY_TOKEN` defaults removed (now required)
- **Required:** Fill `DATABASE_URL/DIRECT_URL/AUTH_SECRET/RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET/WHATSAPP_* /R2_* /PUBLIC_URL/CORS_ORIGIN` in Vercel; never commit `.env`
- **Verify:** `GET /api/health` + `POST /api/payment-links` returns `https://barkatms.com/pay/...` not `localhost`

---

## Query-Level Project Isolation Checklist (to be completed in Step 2)

For each Prisma query touching `projects/units/maintenance_letters/maintenance_rates/add_ons/payments/receipts/payment_links/whatsapp_logs/backup_logs`:

- [ ] `list*` filters by `projectIds ? { projectId:{in:projectIds} } : undefined`
- [ ] `getById` checks `if(projectIds && !includes(entity.projectId)) 403`
- [ ] `create` checks `if(projectIds && !includes(input.projectId)) 403`
- [ ] `update/delete` loads entity then checks
- [ ] `addOn`/`slab` checks via `letter.projectId` / `rate.projectId`
- [ ] Tests exist per #13

---

## Go-Live Gate

All 20 above must be `DONE` or `BLOCKED — CLIENT/EXTERNAL ACTION REQUIRED` (1-6, 14, 20 staging creds; WhatsApp template approvals). No `CODE GAP` may remain at go-live.
