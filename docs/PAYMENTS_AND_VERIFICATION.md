# Payments, Receipts and Verification (CHG3-016)

BARKAT is an in-house society ERP. It does **not** use a payment gateway and does not
hold or settle money. Two payment paths exist, both reconciled by the society accountant:

| Path | What happens | Confirmation |
| --- | --- | --- |
| Manual | Office records cash / cheque / bank transfer / manual UPI / other | Recorded as `Received` by an authorised user, or `Pending` until reviewed |
| Direct UPI/VPA | Resident scans the society QR or copies the society UPI ID from a payment link, pays in their own UPI app, then submits the UTR | Submission is `Pending`; an accountant verifies against the bank statement |

No gateway SDK, checkout script or webhook endpoint is shipped. Historical gateway
columns in `payments` (`gateway_order_id`, `gateway_payment_id`, `gateway_signature`) are
kept read-only for audit continuity; no new row ever writes them.

## Payment statuses

`Pending` -> `Received` -> `Reversed`, or `Pending` -> `Rejected`.

* `Pending` is a declaration, **not** money received. It never affects balances,
  receipts or reports.
* `Received` is the only state that creates a receipt and updates balances. It stores
  `verified_by_id` / `verified_at`.
* `Rejected` keeps the row and reason for audit; nothing is deleted.
* `Reversed` voids the receipt (`receipts.status = voided`) and subtracts the amount
  again through the normal recalculation; the original row and audit log stay.

## Society direct-UPI configuration

`society_payment_configs` is one row per project (`project_id` unique):
`upi_id`, `payee_name`, `bank_description`, `instructions`, `is_active`, `qr_code_path`.
A UPI ID must match the server-side VPA pattern before it is saved. UPI URIs are built
server-side (`pa`, `pn`, `cu`, `am`, `tn`, `tr`) and the QR PNG is rendered from the
saved URI, so residents always scan what is configured - never a client-supplied URI.
Configuration is exposed to residents only through the payment-link token endpoint and
only when `is_active` is true.

Settings UI: `/settings` -> *Direct UPI Payments* (requires `payments:write`).
QR preview: `GET /api/payments/payment-config/:projectId/qr.png`.

## API surface

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/api/payments/` | `payments:read` | List payments (project scoped) |
| POST | `/api/payments/` | `payments:write` | Record manual payment / pending declaration |
| GET | `/api/payments/pending` | `payments:read` | Verification queue |
| POST | `/api/payments/:id/verify` | `payments:write` | Pending -> Received, issue receipt, recalc |
| POST | `/api/payments/:id/reject` | `payments:write` | Pending -> Rejected with reason |
| POST | `/api/payments/:id/reverse` | `payments:delete` | Received -> Reversed, void receipt, recalc |
| GET/PUT | `/api/payments/payment-config/:projectId` | `payments:read` / `payments:write` | Read/save society UPI config |
| GET | `/api/payments/payment-config/:projectId/qr.png` | `payments:read` | QR PNG from saved UPI URI |
| POST | `/api/payment-links` | `payments:write` | Create a resident payment link |
| GET | `/api/payment-links/:token` | none (token is auth) | Public link, amount, society UPI details |
| POST | `/api/payment-links/:token/utr` | none (rate limited 5/hour/IP) | Resident reports UTR -> Pending payment |
| DELETE | `/api/payment-links/:id` | `payments:write` | Cancel an unused link |

Receipt PDFs are unchanged (`GET /api/payments/:id/receipt-pdf`) and only exist for
`Received` payments. Bulk receipt ZIP export skips payments without receipts.

## Integrity rules enforced in the service layer

* Amounts for UTR submissions must be > 0 and within 1 rupee of the server-recalculated
  payable; the client cannot set a different payable.
* A UTR is 6-30 alphanumeric characters and must be unique per project; duplicates return
  `409 DUPLICATE_REFERENCE`.
* Cheque payments require a cheque number; UPI/manual payments require a reference.
* Statusing is never accepted from the client; transitions only happen through
  verify / reject / reverse with permission checks and project scoping.
* Every transition writes an `audit_logs` row with actor, project and amount.

## Resend / WhatsApp / R2 / Supabase

These providers remain configurable integrations. Nothing in this document claims they
are activated in a production project. The payment-link message is delivered through the
existing WhatsApp log/retry path; email receipts via Resend are only attempted when the
provider credentials are configured.

## Database migration

`backend/prisma/migrations/20261203000000_payments_manual_upi/migration.sql` is additive:
five nullable columns + one index on `payments`, two columns on `receipts`, two columns on
`payment_links`, and the new `society_payment_configs` table. It must be applied with
`npx prisma migrate deploy` against the target database by an authorised operator; it has
not been applied by the automation that produced this file. No data is deleted or rewritten.
