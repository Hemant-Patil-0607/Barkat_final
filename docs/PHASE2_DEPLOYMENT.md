# Phase 2 — Deployment & Operations Guide

## Architecture

```
Electron (offline: SQLite) ─┐
                            ├─→ Supabase PostgreSQL (via Prisma)
Web (VITE_API_URL) ─────────┘         │
                              Vercel (backend) ─→ R2 (PDFs, backups)
                                                  Razorpay / WhatsApp
```

## 1. Supabase Setup

1. Create project at supabase.com
2. Copy `DATABASE_URL` and `DIRECT_URL` from Settings → Database
3. Put in `backend/.env` and Vercel env vars

```bash
cd backend
cp .env.example .env   # fill DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed     # creates roles + admin@barkat.local / Admin@123
```

## 2. Migrate Existing Data

```bash
# Dry run first — compares row counts + financial totals
npx tsx scripts/migrate-sqlite-to-pg.ts --dry-run

# Real migration (never deletes SQLite)
DATABASE_URL="..." DIRECT_URL="..." npx tsx scripts/migrate-sqlite-to-pg.ts

# Validate
DATABASE_URL="..." npx tsx scripts/validate-migration.ts
```

Original `barkat.db` is untouched. If validation fails, fix and re-run (upsert is idempotent).

## 3. Vercel Deploy (Backend)

1. Import `backend/` as a Vercel project (or use `vercel.json` at `backend/`)
2. Set env vars: `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `RAZORPAY_*`, `WHATSAPP_*`, `R2_*`, `CORS_ORIGIN`
3. Deploy. Health: `GET https://your-api.vercel.app/health`

Alternatively: `vercel --prod` from `backend/`.

## 4. Vercel Deploy (Frontend)

1. Set `VITE_API_URL=https://your-api.vercel.app` in frontend build env
2. Root `vercel.json` rewrites `/api/*` to backend
3. `npm run build` → `out/renderer`

## 5. Razorpay

- Dashboard → Settings → API Keys → copy `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`
- Webhooks → Add `https://your-api.vercel.app/api/webhooks/razorpay` → copy `RAZORPAY_WEBHOOK_SECRET`
- Test with Razorpay test keys first

## 6. WhatsApp Cloud API

- Meta Business Manager → WhatsApp → API Setup → copy `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`
- Create message templates for `maintenance_letter`, `payment_link`, `payment_receipt` (must be approved)
- Webhook: `https://your-api.vercel.app/api/whatsapp/webhook` with verify token `WHATSAPP_VERIFY_TOKEN`

## 7. Cloudflare R2

- Dashboard → R2 → Create bucket `barkat-storage`
- Manage R2 API Tokens → Create with Object Read & Write
- Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_URL`
- Backend requires `npm install @aws-sdk/client-s3` before deploy (already in package.json)

## 8. Electron Online Mode

In Electron DevTools console:

```js
localStorage.setItem('barkat_api_url', 'https://your-api.vercel.app')
// reload
```

Or set `VITE_API_URL` at build time for packaged app.

## 9. Backups

- Auto: `POST /api/backups` (requires `backup:write`) — JSON dump of critical tables → R2
- List: `GET /api/backups`
- Local Electron backup still works via `BackupService` (offline mode)

## 10. Monitoring

- Health: `GET /health` and `GET /api/health`
- Logs: Vercel dashboard + `audit_logs` table
- WhatsApp: `GET /api/whatsapp/logs`
- Backups: `GET /api/backups`

## Rollback

If cloud DB has issues, Electron offline mode continues on local SQLite. No data loss — original `barkat.db` is preserved.
