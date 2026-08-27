# Phase 2 — Production Migration Checklist

Use this checklist for every migration to staging/production.

## Pre-Migration

- [ ] Backup `barkat.db` (copy to `barkat.db.pre-migration.YYYY-MM-DD`)
- [ ] `git tag pre-migration-YYYY-MM-DD`
- [ ] Verify Supabase project and `DATABASE_URL` is correct
- [ ] `npx prisma migrate deploy` succeeded

## Migration

- [ ] `npx tsx scripts/migrate-sqlite-to-pg.ts --dry-run` — review row counts
- [ ] `npx tsx scripts/migrate-sqlite-to-pg.ts` — real migration
- [ ] `npx tsx scripts/validate-migration.ts` — **ALL CHECKS PASSED**
- [ ] Check `audit_logs` — no errors

## Post-Migration Validation

- [ ] Row counts per table match (validate script output)
- [ ] Financial totals: `SUM(final_amount)` in letters — SQLite vs PG within 0.01
- [ ] Payment totals: `SUM(payment_amount)` — within 0.01
- [ ] Receipt numbers sequential, no gaps
- [ ] Login as `admin@barkat.local` succeeds
- [ ] Two users with different `projectIds` see isolated data (manual test)
- [ ] Create a test payment link → open → pay (test Razorpay) → webhook → receipt → letter `isPaid`
- [ ] Send test WhatsApp (if configured) → check `whatsapp_logs` status
- [ ] Create cloud backup → `GET /api/backups` → verify

## Go-Live

- [ ] Set `VITE_API_URL` in production frontend
- [ ] Share new login credentials with staff
- [ ] Keep `barkat.db` original for 90 days

## Rollback

If any check fails:
1. Do NOT delete `barkat.db`
2. Revert frontend `VITE_API_URL` to remove cloud mode
3. Electron falls back to offline SQLite automatically
4. Investigate via `validate-migration.ts` output
