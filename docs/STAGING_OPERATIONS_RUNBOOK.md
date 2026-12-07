# Barkat — Staging Operations Runbook

Credential-independent procedures for controlled staging integration. No secret
values appear here. "Now" = executable today; "Pending creds" = requires the
named provider.

## A. Environment reference

`backend/.env.example` is the authoritative variable list (required/optional,
descriptions, safe defaults). Startup preflight (`backend/src/config/startupConfig.ts`)
runs on every production boot: missing `DATABASE_URL`/`AUTH_SECRET`, a weak or
placeholder secret, a short `BACKUP_ENCRYPTION_KEY`, a partially configured R2 or
WhatsApp block, or `EMAIL_PROVIDER=resend` without `RESEND_API_KEY` aborts startup.
Absent optional providers only warn — they stay fail-closed at call time.

Verify presence without printing values (PowerShell):

```powershell
Get-Content backend/.env | Select-String '^(DATABASE_URL|DIRECT_URL|AUTH_SECRET|CORS_ORIGIN|FRONTEND_URL|PUBLIC_URL|EMAIL_PROVIDER|RESEND_API_KEY|WHATSAPP_ACCESS_TOKEN|WHATSAPP_PHONE_NUMBER_ID|WHATSAPP_APP_SECRET|R2_ACCOUNT_ID|R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY|R2_BUCKET|BACKUP_ENCRYPTION_KEY)=' | ForEach-Object { ($_.Line -split '=',2)[0] + '=' + $(if (($_.Line -split '=',2)[1].Trim('"')) { 'SET' } else { 'EMPTY' }) }
```

Start the API and read the one-line integration status in the log (booleans only):

```powershell
cd backend; npm run build; npm start
```

## B. Staging configuration checklist

- [ ] Dedicated staging database (never production) with pooled + direct URLs.
- [ ] `AUTH_SECRET` generated with `openssl rand -base64 48`; no placeholder.
- [ ] `CORS_ORIGIN`, `PUBLIC_URL`, `FRONTEND_URL` set to staging hostnames (HTTPS).
- [ ] `NODE_ENV=production`, `PORT` per host, `LOG_LEVEL=info`.
- [ ] `BACKUP_ENCRYPTION_KEY` set (32+ random bytes) before any cloud backup.
- [ ] `SEED_ADMIN_PASSWORD` supplied to the seed; rotate immediately afterwards.
- [ ] Provider credentials stored in the host's secret manager, not in the repo.
- [ ] Vendor-side settings: R2 bucket/keys (private), Resend verified sender
      domain, Meta app with approved templates, webhook URL + app secret.

## C. Database migrations and rollback

Apply (Now, on any disposable/staging DB):

```powershell
cd backend
npx prisma migrate status
npx prisma migrate deploy
npx prisma migrate status
npm run db:seed
```

Rules: never edit an applied migration; never run `migrate deploy` against
production without a maintenance window and a fresh dump. Prisma migrations
are forward-only, so rollback = restore the pre-deploy dump:

```powershell
# Before deploy
pg_dump -Fc -d $env:DATABASE_URL -f pre-deploy.dump
# Rollback into a fresh database, then repoint DATABASE_URL after validation
createdb barkat_rollback
pg_restore -d barkat_rollback --clean --if-exists pre-deploy.dump
```

Validated on the disposable PostgreSQL 16 instance: baseline (init + file
assets) resolved, then WhatsApp delivery, WhatsApp letter link, and
payments/manual-UPI migrations applied cleanly; `migrate status` reported up to
date and the seed succeeded.

## D. Provider connection verification checklist

| Provider | Probe | Unconfigured (now) | With credentials |
|---|---|---|---|
| PostgreSQL | `GET /api/health/ready` | `200 ready` | `200 ready` on staging |
| R2 storage | `POST /api/files/upload` | `503 STORAGE_NOT_CONFIGURED` | `201` + object key/URL |
| R2 backup | `POST /api/backups` | `503`, failed `BackupLog` row | `201` + stored object |
| Resend | `POST /api/auth/forgot-password` | log driver / no delivery | provider accepts, mail arrives |
| WhatsApp | `POST /api/whatsapp/letter` | `503 PROVIDER_UNAVAILABLE` | provider message id, delivered status |
| WhatsApp webhook | `POST /api/whatsapp/webhook` | `401` (no app secret) | `200` only with valid HMAC |

All probes require an admin bearer token except health and the webhook.

## E. R2 backup and restore drill (Pending creds)

1. Set R2 keys + `BACKUP_ENCRYPTION_KEY`, restart, confirm startup log shows
   `storage: true` and `backupEncryption: true`.
2. `POST /api/backups` → expect `201`, `.enc` object key, checksum recorded.
3. `POST /api/backups/:id/verify` → expect `{ verified: true }`; integrity is
   checked against the **stored (encrypted) bytes**.
4. `GET /api/backups/:id/download` → save the artifact.
5. `POST /api/backups/restore/preview` (multipart `file`) → `valid: true`,
   table counts, no errors.
6. `POST /api/backups/restore` **staging only**, with explicit confirmation →
   compare record counts and financial totals with the source.
7. Negative checks: tamper one byte → verify fails; short encryption key →
   backup refuses to start rather than storing plaintext.

Verified today (disposable PostgreSQL, local artifacts): full `pg_dump -Fc`
restore matched counts exactly (users 3, projects 4, units 8, letters 8,
payments 6, receipts 6, audit 26) and payment total ₹69,600.00.

## F. Resend email delivery verification (Pending creds)

1. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, verified `EMAIL_FROM`,
   `FRONTEND_URL`; restart. Startup aborts if the key is missing.
2. `POST /api/auth/forgot-password` with a real staging user email.
3. Confirm the message arrives, sender/domain are correct, and the reset link
   uses `FRONTEND_URL` (never request headers).
4. Confirm logs contain provider/status only — never the token or reset URL
   (`passwordReset.test.ts` locks this).
5. Negative: unset the key → startup aborts with `RESEND_API_KEY is required`.

## G. WhatsApp message and webhook verification (Pending creds)

1. Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`,
   `WHATSAPP_VERIFY_TOKEN`, approved template names; restart.
2. Meta webhook subscription: GET challenge must echo `hub.challenge` only when
   `hub.verify_token` matches; otherwise `403`.
3. Send a test letter to a controlled number; expect provider message id and a
   `sent` row in `whatsapp_logs`.
4. Delivery callbacks: valid HMAC → `200` and status transition; invalid or
   missing signature → `401` (no state change).
5. Retry: simulate failure, confirm bounded attempts/backoff and final `failed`
   row; duplicates are not re-sent after the cap.
6. Negative: unset token → send returns `503 PROVIDER_UNAVAILABLE` and records a
   failed row; a UTR/QR never marks a payment paid.

## H. Administrator password rotation (Now)

Preferred: authenticated `POST /api/auth/change-password`.
Operator path when email delivery is unavailable:

```powershell
cd backend
$env:ADMIN_EMAIL='admin@barkat.local'
$env:ADMIN_NEW_PASSWORD='<12+ character password from the secret manager>'
npm run admin:rotate-password
```

The script validates length, updates the bcrypt hash, revokes every session and
pending reset token, and prints only the account email. Verified end to end:
old password rejected, new password logged in, temporary user removed.

## I. Deployment and health checks

```powershell
cd backend; npm ci; npx prisma migrate deploy; npm run build; npm start
# then
Invoke-RestMethod http://localhost:3000/health
Invoke-RestMethod http://localhost:3000/api/health/ready
```

Web: `cd web; npm ci; npm run build; npm start` with
`NEXT_PUBLIC_API_URL=https://<staging-api>`. Health checks are exempt from rate
limiting; `/api/health/ready` is the only genuine readiness signal (it queries
the database). Roll out behind TLS and set `CORS_ORIGIN` to the web origin.

## J. Installer and upgrade verification

```powershell
npm ci
npm run verify:release          # desktop lint, typecheck, build, smoke, Electron E2E
npm run build:win               # repeat per target OS
```

Checklist: install on a clean machine, launch, log in, open every major page,
create/pay/receipt, upgrade over the previous version preserving the SQLite
database, uninstall leaves no secrets, signed binaries (certificate pending).

## K. Final business UAT checklist

- [ ] Login/logout, refresh, lockout, password change; role/permission denials.
- [ ] Create society + charges + rates/slabs; units + bulk import dry-run/commit.
- [ ] Generate letters (single/batch/PDF/ZIP); verify amounts, arrears, discounts.
- [ ] Manual cash/cheque/transfer payment; direct-UPI intent + QR.
- [ ] UTR submission twice (idempotent) and different UTR (409); accountant
      verification issues one receipt; rejected UTR can resubmit.
- [ ] Payment reversal requires permission + reason; audit history complete.
- [ ] Reports + Excel export reconcile with payments/receipts.
- [ ] Backup create/verify/download/restore-preview (staging) and WhatsApp/email
      real deliveries; settings persistence; dashboard KPIs.
- [ ] Sign-off by accountant/manager and release approver.

## L. Credential-independent checks already automated

```powershell
cd backend; npm test                 # 21 suites, 255 tests
cd web; npm test                     # 30 tests
npm run verify:release               # desktop gate + Electron E2E
```

Also verified manually: 22/22 API business-workflow checks, 10/10 web browser
E2E, R2/WhatsApp fail-closed probes, disposable-PostgreSQL migration upgrade and
backup/restore drill.

## M. Ordered steps once credentials arrive

1. Populate staging secrets; boot API; confirm startup log has no errors and the
   expected `storage/email/whatsapp` booleans are true.
2. Run the migration procedure (C) against staging.
3. Run provider probes (D) in order: R2 → Resend → WhatsApp → webhook.
4. Execute the R2 drill (E), email check (F), WhatsApp check (G).
5. Rotate the seeded admin password (H); verify `/api/health/ready`.
6. Run business UAT (K); record results and approvals.
7. Build and sign installers (J); deploy web; verify CORS/TLS and health.
8. Only then label staging/production verified.