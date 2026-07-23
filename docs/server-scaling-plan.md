# Barkat Server Scaling Plan

Pricing checked on 2026-04-24.

## Current product shape

From this repo, Barkat is currently:

- An Electron + React desktop app
- Using local SQLite through `better-sqlite3`
- Running fully offline with local file/PDF output
- Managing projects, units, billing letters, payments, receipts, and reports

That means the right path is not "lift SQLite to a server". The right path is:

1. Keep the product model and SQL schema.
2. Move storage from SQLite to PostgreSQL.
3. Add a backend API.
4. Move PDFs/uploads to object storage.
5. Add optional third-party services only where they create business value.

## Recommended architecture

### Best production stack

- Frontend: existing Electron app, plus optional web admin later
- Backend API: Node.js with Fastify or NestJS
- Primary database: PostgreSQL
- File storage: Cloudflare R2 or Supabase Storage
- Auth: Supabase Auth or custom JWT/session auth
- Email: Resend
- Payments: Razorpay
- Optional notifications: Twilio WhatsApp/SMS
- Optional cache/queue: Redis only after load justifies it

### Why PostgreSQL is the right database

Your app is strongly relational:

- projects -> units
- units -> maintenance_letters
- letters -> add_ons
- payments -> receipts
- yearly financial reporting and aggregation

PostgreSQL fits this much better than MongoDB.

Use PostgreSQL if you want:

- transactions
- strong relations and constraints
- good reporting queries
- safer financial data consistency
- an easier migration from the existing SQLite schema

### Database choices

#### Recommended: PostgreSQL

Best fit for Barkat.

#### Acceptable: MySQL

Still relational, but I would pick PostgreSQL first for cleaner modern tooling and migration flexibility.

#### Not recommended as primary DB: MongoDB

I would not use MongoDB here unless the product becomes mostly document-based and report accuracy is no longer relational-heavy. That does not match this app today.

#### Optional only: Redis

Use Redis only for:

- caching dashboard/report reads
- background job queues
- rate limiting
- short-lived task state

Do not use Redis as the main database.

## Migration plan

### Phase 1: Server-ready core

- Create a backend API layer around the existing services
- Move schema from SQLite to PostgreSQL
- Add tenant isolation for societies/projects
- Add user accounts and roles
- Store generated PDF paths in cloud storage instead of local disk

### Phase 2: Multi-user and sync

- Add login
- Add audit logs for edits/payments
- Add optimistic locking or row versioning
- Add device-to-server sync for the desktop app

### Phase 3: Scale features

- Add background workers for bulk letter generation and large imports
- Add Redis for queues if batch jobs grow
- Add read replicas only when reporting load becomes real
- Add monitoring, alerts, and automated backups

## Third-party services and cost

## Option A: Simplest and best-balanced stack

- API server on Render
- PostgreSQL/Auth/Storage on Supabase
- Email on Resend
- Payments on Razorpay
- Optional WhatsApp on Twilio

### Typical monthly MVP cost

- Render web service: about $7/month for Starter
- Supabase Pro: $25/month organization plan
- Cloud/file storage inside Supabase: often included at low usage
- Resend: $0 to $20/month depending on volume
- Razorpay: no fixed monthly fee in normal usage, but transaction fees apply

Estimated MVP total:

- Without email and online payments: about $32/month
- With email: about $32 to $52/month
- With payment gateway live: fixed cost still similar, but transaction fees start applying

### Growth-stage monthly cost

- Render Standard app server: about $25/month
- Supabase Pro: $25/month
- Higher DB/storage overages: variable
- Resend Pro: $20/month
- Optional Redis/cache: $10 to $30/month depending on provider

Estimated growth total:

- About $70 to $150/month before payment transaction fees

## Option B: Lower-cost modular stack

- API server on Render
- PostgreSQL on Neon
- File storage on Cloudflare R2
- Email on Resend
- Payments on Razorpay

### Typical monthly MVP cost

- Render Starter: $7/month
- Neon Launch: typical spend around $15/month
- Cloudflare R2: usually very low at small scale
- Resend: $0 to $20/month

Estimated MVP total:

- About $22 to $42/month before payment fees

This is cheaper, but you will assemble more parts yourself than with Supabase.

## Service-by-service notes

### Backend hosting

#### Render

Good if you want simple deployment and predictable pricing.

Useful starting points from current pricing:

- Pro workspace: $25/month
- Starter web service: $7/month
- Standard web service: $25/month
- Basic 1 GB Postgres on Render: $19/month

If you want one vendor for app + DB, Render is reasonable, but Supabase or Neon are usually nicer for the database side.

### Database hosting

#### Supabase

Best when you want Postgres plus built-in auth/storage.

Useful current pricing details:

- Pro plan: $25/month
- 250 GB egress included
- 8 GB database disk included per project
- 100 GB storage included
- 2 million Edge Function invocations included

This is the easiest "managed backend" choice for Barkat.

#### Neon

Best when you only want managed Postgres and want to keep the stack modular.

Useful current pricing details:

- Launch plan typical spend: $15/month
- $0.106 per CU-hour
- $0.35 per GB-month storage

### Object storage

#### Cloudflare R2

Good fit for:

- generated PDFs
- uploaded QR codes
- letterheads
- import files
- backups

Useful current pricing details:

- 10 GB free each month
- $0.015/GB-month storage
- $4.50 per million write-type requests
- $0.36 per million read-type requests
- zero egress fees

For Barkat, storage cost should stay very low unless you retain many PDFs and backups.

### Email

#### Resend

Good for receipts, reminders, invite emails, and transactional delivery.

Useful current pricing details:

- Free: 3,000 emails/month
- Pro: $20/month for 50,000 emails
- Extra emails: $0.90 per 1,000

### Payments

#### Razorpay

Best fit if your customers are in India and you want UPI/cards/netbanking support.

Useful current pricing details:

- 2% + GST per successful transaction
- zero setup fee
- zero annual maintenance fee

For example:

- If you collect INR 1,00,000/month online, gateway fee is about INR 2,000/month plus GST on the fee
- If you collect INR 3,00,000/month online, gateway fee is about INR 6,000/month plus GST on the fee

### WhatsApp or SMS

#### Twilio WhatsApp

Only add this if reminders and collection follow-ups are a real business need.

Useful current pricing details:

- Twilio fee: $0.005 per WhatsApp message
- Meta template fees are additional and vary by category/region

This can become expensive at volume, so I would keep it optional until payment reminders clearly improve collections.

## My recommendation

If you want the fastest safe move to server:

- Database: PostgreSQL
- Stack: Supabase + Render + Resend + Razorpay

If you want the cheapest clean MVP:

- Database: PostgreSQL
- Stack: Neon + Render + R2 + Resend + Razorpay

## What I would avoid

- Keeping SQLite as the primary cloud database
- Using MongoDB as the main source of truth
- Adding Redis on day one
- Adding WhatsApp/SMS before you prove the need
- Building too many microservices early

## Suggested rollout for this repo

1. Keep the Electron app as the first client.
2. Build a Node API that mirrors the current project/unit/billing/payment services.
3. Migrate schema and data from SQLite to PostgreSQL.
4. Move files and PDFs to object storage.
5. Add auth and society/user roles.
6. Add optional payment collection and email reminders.
7. Add queues/workers only after bulk generation/import load shows up.

## Pricing sources

- Render pricing: https://render.com/pricing
- Railway pricing: https://docs.railway.com/pricing
- Supabase billing and usage: https://supabase.com/docs/guides/platform/billing-on-supabase
- Supabase compute/disk: https://supabase.com/docs/guides/platform/compute-and-disk
- Neon pricing: https://neon.com/pricing
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Resend pricing: https://resend.com/pricing
- Razorpay pricing: https://razorpay.com/pricing/
- Twilio WhatsApp pricing: https://www.twilio.com/en-us/whatsapp/pricing
