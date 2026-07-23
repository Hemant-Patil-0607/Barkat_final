# Barkat Free Multi-Tenant Plan

Pricing and plan details checked on 2026-05-11.

## Goal

Build a low-cost or free-start production shape for Barkat with:

- multiple staff users
- tenant or society isolation
- PDF sharing by email
- WhatsApp sharing
- UPI payment collection
- Cashfree as the preferred payment option

## Honest constraint

You can get very close to free for the core app.

What can be free at the start:

- database
- auth
- storage
- web/API hosting
- basic email volume

What is usually not truly free in production:

- automated WhatsApp messaging
- payment gateway transaction processing
- always-on heavy background jobs at scale

## Recommended free-start architecture

- Desktop app: keep Electron
- API/web layer: Vercel Hobby
- Database + auth: Supabase Free
- File storage for PDFs/assets: Cloudflare R2 free tier or Supabase Storage
- Email: Resend Free
- WhatsApp phase 1: manual `wa.me` share links
- Payments: Cashfree hosted checkout or payment links

## Why this is the best free plan

This repo already does heavy PDF work locally in Electron.

That is good for a free plan because:

- you avoid paid server workers for PDF generation
- you avoid function timeout pressure
- you avoid storage writes for every preview

Use the cloud only for:

- shared database
- login
- tenant isolation
- staff access
- optional upload of final PDFs
- payment status syncing

## Free tier stack

### 1. Supabase Free

Use Supabase Free for:

- PostgreSQL
- user login
- row-level security
- staff sessions
- tenant-safe access rules

Current official free plan details include:

- $0/month
- 50,000 monthly active users
- 500 MB database
- 1 GB file storage
- 5 GB egress
- free projects pause after 1 week of inactivity

This is enough for internal early production if the app is used regularly.

### 2. Vercel Hobby

Use Vercel Hobby for:

- thin API layer
- auth callbacks
- admin endpoints
- payment webhook endpoints
- signed URL generation

Current official Hobby details include:

- free forever
- 100 GB fast data transfer included
- 1 million edge requests included
- 1 million function invocations included

Do not use Vercel as a file system or main database.

### 3. Cloudflare R2

Use R2 for:

- generated PDFs
- QR images
- letterheads
- imports
- backups

Current official free tier includes:

- 10 GB storage per month
- 1 million Class A operations
- 10 million Class B operations
- free egress

This is usually better than keeping all PDFs in Supabase Free storage.

### 4. Resend Free

Use Resend for:

- payment receipt emails
- maintenance letter emails
- invite emails

Current official free plan includes:

- 100 emails per day
- 1 custom domain

For an internal housing app, this is often enough to start.

## Multi-user and tenant implementation

## Recommended tenant model

Use a true tenant model, not just a project dropdown.

Add:

- `tenants`
- `users`
- `tenant_memberships`
- `roles`
- `audit_logs`

Then add `tenant_id` to the main business tables:

- `projects`
- `units`
- `project_sector_payment_configs`
- `project_addon_templates`
- `project_charges_config`
- `maintenance_rates`
- `maintenance_slabs`
- `maintenance_letters`
- `add_ons`
- `payments`
- `receipts`
- `excel_import_log`
- `settings`

## Suggested roles

- `owner`
- `admin`
- `billing`
- `accounts`
- `viewer`

## Access rules

- one user can belong to one or more tenants
- each request must carry tenant context
- users can only access rows for tenants they belong to
- destructive actions should be limited to `owner` and `admin`
- payment creation and edit should be limited to `accounts` or `admin`

## Best implementation method

If you use Supabase:

- use Supabase Auth for users
- use `tenant_memberships` table
- use Postgres Row Level Security
- scope every query by tenant

## WhatsApp plan

## Phase 1: Free WhatsApp sharing

Use manual WhatsApp share links instead of the official API.

Flow:

1. Generate the PDF locally or upload it.
2. Generate a public or signed URL.
3. Open WhatsApp with a prefilled message using `wa.me`.
4. Staff manually sends the message.

This is the best free option.

It is not a true API integration, but it is usable and costs nothing.

## Phase 2: Paid WhatsApp automation

If later you want automatic sends, use an official provider such as Twilio WhatsApp.

Current official Twilio pricing notes:

- Twilio fee is $0.005 per WhatsApp message
- Meta template fees are additional

So the honest rule is:

- manual WhatsApp share can be free
- automated WhatsApp is not truly free

## Email + PDF plan

Recommended free implementation:

1. Generate PDF in Electron using the current local PDF logic.
2. Upload final PDF to R2 or Supabase Storage only when the user chooses share/send.
3. Store the returned object key and public/signed URL.
4. Use Resend to send:
   - a PDF attachment for small files
   - or a secure download link

Best starting behavior:

- send links by default
- attach the PDF only when needed

This keeps storage and bandwidth low.

## Cashfree payment plan

## Best Cashfree mode for Barkat

Use one of these first:

- Cashfree Payment Links
- Cashfree Hosted Checkout
- Cashfree Dynamic UPI QR

For this product, I would start with:

- payment links for emailed or WhatsApp-shared bills
- dynamic UPI QR for on-screen pay-now flows

This is simpler than building a full custom checkout immediately.

## Pricing reality for Cashfree

Current official pricing guidance says:

- no setup fee
- no integration charges
- standard or auto-activated merchants are charged 1.95% across all modes
- UPI pricing can be custom based on requirements and GMV

Important date note:

- Cashfree had a 1.6% promotional domestic offer for new merchants signed up between 2025-09-18 and 2026-04-30
- today is 2026-05-11, so that offer should not be assumed to apply now

So for planning purposes, use:

- `1.95%` as the safe default assumption

## Best payment implementation order

### Phase 1

- create Cashfree payment link from invoice/letter
- store `cashfree_order_id` or `payment_link_id`
- share that link by email or WhatsApp
- receive webhook callback
- update payment status in Barkat

### Phase 2

- embed hosted checkout
- show dynamic UPI QR
- support retry payment
- auto-mark receipt on successful webhook

## Free implementation plan for this repo

## Phase 0: Keep what already works locally

Keep using the current Electron app for:

- PDF generation
- local preview
- desktop file open/save

Do not move PDF generation to the cloud first if your goal is free start.

## Phase 1: Shared database and multi-user

1. Move from local SQLite to shared Postgres.
2. Add auth tables and tenant tables.
3. Replace local-only data access with API calls.
4. Keep the renderer UI mostly the same.

## Phase 2: Tenant-safe app

1. Add `tenant_id` to all core tables.
2. Add row-level security.
3. Add staff role checks.
4. Add audit log rows for billing and payments.

## Phase 3: Sharing and messaging

1. Upload final PDFs on demand.
2. Add Resend email send.
3. Add WhatsApp manual share links.
4. Add Cashfree payment links.

## Phase 4: Optional paid automation later

1. Add automated WhatsApp via provider API.
2. Add background queue for mass sends.
3. Add full hosted checkout or QR payment flow.

## Code changes needed in this repo

## 1. Database layer

Current state:

- SQLite is opened locally through `better-sqlite3`
- DB file is under app user data

Files:

- `src/main/db/database.ts`
- `src/main/db/schema.ts`

Change:

- replace SQLite runtime with Postgres-backed data layer
- add tenant and auth schema
- stop depending on local db file paths in production

## 2. Electron IPC to HTTP API

Current state:

- renderer calls `window.api.*`
- preload bridges to `ipcRenderer.invoke(...)`
- Electron main handles business operations directly

Files:

- `src/preload/index.ts`
- `src/main/ipcHandlers.ts`

Change:

- create an HTTP client in the renderer
- keep preload only for desktop-native features
- move business routes to a web API

## 3. PDF storage

Current state:

- maintenance letters are written to local `userData/maintenance-letters`
- receipts are written to local `userData/receipts`

Files:

- `src/main/services/MaintenanceLetterService.ts`
- `src/main/services/PaymentService.ts`

Change:

- generate PDF locally
- upload on demand to cloud storage
- store object key instead of local file path

## 4. Assets

Current state:

- QR code and letterhead paths point to local or app-managed files

Change:

- upload assets to storage
- store asset ids or object keys
- load them through signed URLs or storage fetches

## 5. Backup strategy

Current state:

- backup logic assumes a local SQLite workspace package

File:

- `src/main/services/BackupService.ts`

Change:

- cloud backup should rely on provider backups for Postgres
- app-level export becomes a logical data export, not a local workspace copy

## 6. Worker jobs

Current state:

- local worker pool assumes local DB path and local user data path

Files:

- `src/main/utils/workerPool.ts`
- `src/main/workers/pdf.worker.ts`

Change:

- for free start, avoid server workers where possible
- only add cloud queue jobs later for mass sends or big imports

## The best free version to ship first

- Multi-user: yes
- Tenant isolation: yes
- Email with PDF/link: yes
- WhatsApp manual share: yes
- WhatsApp full automation: no, not free
- UPI collection with Cashfree: yes
- Zero monthly infrastructure cost: almost yes
- Zero transaction cost: no, because payment gateway charges still apply

## Final recommendation

If your top priority is free start plus real usability, build this:

- Supabase Free for auth + Postgres
- Vercel Hobby for light API/webhooks
- Cloudflare R2 for PDFs and assets
- Resend Free for email
- WhatsApp manual share links first
- Cashfree payment links or hosted checkout for UPI

This is the cleanest free-start plan that still supports:

- multiple staff
- tenant separation
- email delivery
- WhatsApp sharing
- UPI payment collection

## Sources

- Supabase pricing: https://supabase.com/pricing
- Vercel pricing: https://vercel.com/pricing
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Resend pricing: https://resend.com/pricing/
- Cashfree pricing help: https://www.cashfree.com/docs/help/account/pricing
- Cashfree gateway pricing page: https://www.cashfree.com/payment-gateway-charges/
- Cashfree payment gateway overview: https://www.cashfree.com/docs/payments/overview
- Cashfree UPI payment gateway: https://www.cashfree.com/upi-payment-gateway/
- Twilio WhatsApp pricing: https://www.twilio.com/en-us/whatsapp/pricing
