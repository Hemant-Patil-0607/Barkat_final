# Barkat Backend — Phase 2 Cloud API

## Stack

- **Runtime:** Node.js + TypeScript + Express
- **Database:** PostgreSQL (Supabase) via Prisma ORM
- **Auth:** bcryptjs + jsonwebtoken (Supabase Auth compatible)
- **Validation:** Zod
- **Storage:** Cloudflare R2 (S3-compatible)
- **Payments:** Manual entry (cash/cheque/transfer/UPI) + Direct UPI/VPA with UTR reconciliation (no payment gateway)
- **Messaging:** Meta WhatsApp Cloud API

## Setup

```bash
cp .env.example .env   # fill in DATABASE_URL etc.
npm install
npx prisma generate
npx prisma migrate dev # creates tables
npx prisma db seed     # creates roles + admin user
npm run dev            # start on :3000
```

## Migration from SQLite

```bash
# Dry run — check row counts
npx tsx scripts/migrate-sqlite-to-pg.ts --dry-run

# Full migration (requires DATABASE_URL)
npx tsx scripts/migrate-sqlite-to-pg.ts

# Validate
npx tsx scripts/validate-migration.ts
```

## Testing

```bash
npm test
```

## Default Admin

- Email: `admin@barkat.local`
- Password: `Admin@123`
