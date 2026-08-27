# Phase 2 — Go-Live Checklist

> Do not declare READY until every critical item is DONE or BLOCKED with owner.

## Infrastructure

- [ ] Supabase project provisioned — `DATABASE_URL/DIRECT_URL` set in Vercel (`docs/PHASE2_PRODUCTION_READINESS.md:1`)
- [ ] R2 bucket `barkat-storage` created, 5 envs set, `uploadToR2` verified (`storageService.ts:7`)
- [ ] Backend deployed to Vercel — `GET /health` 200 (`backend/vercel.json:1`)
- [ ] Frontend deployed — `VITE_API_URL` set, `GET /` loads, `connect-src` CSP allows API
- [ ] Domain + SSL active, `CORS_ORIGIN` = `https://barkatms.com`
- [ ] `AUTH_SECRET` 32+ random, `BACKUP_ENCRYPTION_KEY` set

## Database

- [ ] `npx prisma migrate deploy` applied (21 tables)
- [ ] `npx prisma db seed` — 6 roles/28 perms + `admin@barkat.local`
- [ ] `migrate-sqlite-to-pg.ts --dry-run` row counts OK
- [ ] `migrate-sqlite-to-pg.ts` real run (never deletes `barkat.db`)
- [ ] `validate-migration.ts` — row counts + `SUM(final_amount/paymentAmount)` <0.01, FK 0
- [ ] Migration report saved (`docs/PHASE2_DEPLOYMENT.md:8`)

## Security

- [ ] `POST /api/auth/forgot-password` + `reset-password` tested (15m expiry, single-use, revokes sessions)
- [ ] RBAC: viewer cannot `POST /api/projects`, billing_staff cannot `DELETE /api/users`
- [ ] Society isolation: userA(`project 1`) → `GET /api/projects/2` 403, `/api/letters?projectId=2` empty, direct `GET /api/letters/:id` cross-project 403 (run `isolation.test.ts` vs staging)
- [ ] Rate-limit: `POST /api/auth/login` 10/15m enforced
- [ ] CORS preflight from prod domain 200, `*` not used

## Payment

- [ ] `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET` set, test keys first
- [ ] Create letter → `POST /api/payment-links` → `GET /pay/:token` recalculates payable (discount expiry: April 9500 → July 10000)
- [ ] Razorpay test payment → webhook `captured` → `payments.gatewayStatus` + `payment_links.status=paid` + `letters.isPaid` + `receipts` row
- [ ] Duplicate webhook 200 `Already processed`, no duplicate receipt
- [ ] Underpayment (`webhookPaise < expected-100`) rejected 400, no `Paid`
- [ ] Wrong society/unit payment 400

## WhatsApp

- [ ] `WHATSAPP_ACCESS_TOKEN/PHONE_NUMBER_ID/VERIFY_TOKEN` set, templates `maintenance_letter/payment_link/payment_receipt` approved
- [ ] `POST /api/whatsapp/letter` uses `pdfStorageUrl` from R2, not `storage.barkat.local`
- [ ] `POST /api/whatsapp/payment-link` and `/receipt` succeed, `whatsapp_logs:445` `sent`, status webhook updates `delivered/read`

## Backup

- [ ] `POST /api/backups` → R2 `.enc` when `BACKUP_ENCRYPTION_KEY` set, `backup_logs` `completed`, `checksum` stored
- [ ] Retention: 31st backup deletes oldest from R2 and DB
- [ ] Schedule: Vercel Cron `0 2 * * *` or `node-cron` (documented, not yet code)
- [ ] Verify: `POST /api/backups/:id/verify` + manual download/decrypt/restore validated

## Testing

- [ ] `npm run typecheck` 0
- [ ] `npm run lint` 0 (after `prettier --write .`)
- [ ] `npm test` — `billing.test.ts`, `discount.test.ts`, `payment.test.ts`, `isolation.test.ts` vs staging
- [ ] Multi-device: PC A create, PC B sees same; PC B update, PC A sees update
- [ ] 3000-unit staging: Society A 1500 + Society B 1500 seeded, isolation + report + billing tested
- [ ] Electron regression: startup, login, projects/units/billing/PDF/payments/reports/Excel/backup/API online mode
- [ ] Smoke 20 steps (`PHASE2_DEPLOYMENT.md:9`) manual

## Docs

- [ ] `PHASE2_DEPLOYMENT.md`, `PHASE2_PRODUCTION_READINESS.md`, `PHASE2_MIGRATION_CHECKLIST.md`, `PHASE2_GO_LIVE_CHECKLIST.md` complete

---

## Final Status (fill at go-live)

```
PHASE 2 STATUS: NOT READY (infra BLOCKED until Supabase/R2/Vercel provisioned)
CODE: READY
INFRASTRUCTURE: BLOCKED — CLIENT/EXTERNAL ACTION REQUIRED
SECURITY: READY (with accepted JWT localStorage risk)
DATABASE: READY (code) / BLOCKED (provision)
PAYMENT: READY (code) / BLOCKED (live keys)
WHATSAPP: READY (code) / BLOCKED (templates)
BACKUP: READY (encryption/retention) / PENDING (schedule)
TESTING: READY (pure) / PENDING (staging PG)
DEPLOYMENT: BLOCKED
REMAINING BLOCKERS: Supabase, R2, Vercel envs, Meta approvals, staging migration
FINAL GO-LIVE DECISION: NOT READY
```
