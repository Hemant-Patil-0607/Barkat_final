# Barkat — Multi-Tenant Architecture

**Status of this document:** architecture approved; increment **I1 (Tenancy Core) implemented and integration-tested on a disposable database only.**
Nothing here has been applied to staging or production, and no claim of production readiness is made below.

Labels used throughout: **Implemented** · **Integration tested** (backend suite + live API on the disposable DB) · **E2E verified** · **Staging verified** · **Production verified** · **Blocked by external dependency**.

---

## 1. The design principle

> Barkat is a **society ERP that can also be operated through management companies** — not a management-company application with societies underneath it.

That principle decides every structural question below:

| Question | Answer in this architecture |
| --- | --- |
| Who owns the money? | Always the **society**. A management company is an operator, never an owner. |
| What is the boundary? | The **society**. Units, payments, receipts, letters, rates, gateways and numbering all belong to exactly one society. |
| Can a society run alone? | Yes — a society with **zero** management relationships is fully functional. |
| Who can operate a society? | Its own members, and — only while an explicit, active relationship exists — the staff of a management company it appointed. |
| Can a manager change alter the books? | Never. Management lives in its own table, so ending a relationship cannot touch a society's financial identity. |
| What does a portfolio show? | A **derived view** across relationships. It never merges or mutates a society's ledger. |

---

## 2. Tenancy model

```
Organisation (type: INDIVIDUAL_SOCIETY | MANAGEMENT_COMPANY)
   | 1
   | owns exactly one                    <- Society.organisationId is UNIQUE
   v
Society  -- projectId (UNIQUE) -->  projects (legacy, numeric id)
   |
   |-- SocietyMembership (society_admin | accountant | billing_staff | viewer | resident)
   |-- Invitation        (invite-only onboarding; only a token hash is stored)
   `-- ReceiptSequence   (atomic per-society, per-financial-year counter)

ManagementRelationship: MANAGEMENT_COMPANY --> society's Organisation
   status: invited | active | suspended | ended   (explicit, revocable, auditable)
```

**Decisions already approved and enforced**

* **A1 — one society owns one organisation.** `societies.organisation_id` is UNIQUE, and the FK to `organisations` is `ON DELETE RESTRICT`: an owning organisation can never be deleted out from under a society. A `MANAGEMENT_COMPANY` owns no society; it reaches one only through a `ManagementRelationship`.
* **A2 (revised) — identity.** New entities use globally unique UUID public keys (`uuid(7)`), while the legacy numeric ids stay exactly where they are. A society links to its legacy row through `societies.project_id` (UNIQUE, FK -> `projects`), so **no business table needed a new foreign key in I1**. The `legacy_id` / `society_id` backfill on the 14 numeric-PK business tables is deliberately deferred to the increments that touch them.
* **A3 — receipt numbering** is per society, allocated from a counter row inside the caller's transaction (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`). No `MAX(receipt_number)+1` race exists anywhere in the new code path. The switch of the live receipt path happens in **I3** (see §6).
* **A5 — onboarding is invite-only.** There is no public registration. Invitations carry a raw token exactly once; only `sha256(token)` is stored.

**Constraints enforced in the database, not only in application code**

| Constraint | What it stops |
| --- | --- |
| `societies.organisation_id` UNIQUE + FK RESTRICT | a society with two owners, or an owner deleted while it still owns a society |
| `societies.project_id` UNIQUE + FK CASCADE | a project without a society, or a society without a project |
| `management_relationships_pair_key` UNIQUE | duplicate operating agreements |
| `management_relationships_not_self_chk` | an organisation appointing itself as its own manager |
| `invitations_single_target_chk` (`num_nonnulls = 1`) | an invitation that grants two scopes, or none |
| `management_relationships_ended_at_chk` | an `ended` relationship with no end date |
| `receipt_sequences_next_number_chk` | a counter that would hand out a duplicate number |
| `receipt_sequences_scope_key` UNIQUE | two counters for the same society/FY/prefix |

---

## 3. What I1 delivered

**Implemented**

* `backend/prisma/migrations/20260101000000_i1_tenancy_core` — 7 new tables + indexes + FKs + CHECKs, plus a **non-destructive backfill**: every existing `projects` row became an `INDIVIDUAL_SOCIETY` organisation and a `societies` row, and existing `user_project_access` grants became `society_memberships`.
* `20260101000001_i1_receipt_sequence_fy` — `financial_year` is NOT NULL with DEFAULT `''` (a nullable column would let `ON CONFLICT` insert a second counter row forever).
* `20260101000002_i1_society_project_fk` — the FK from `societies` to `projects`, plus an assertion that `project_id` stays UNIQUE.
* `backend/src/services/tenancyService.ts` — organisations, society provisioning, memberships, management relationships, invitations, access resolution.
* `backend/src/services/receiptSequenceService.ts` — `allocateReceiptNumber` / `ensureSequenceCoversExisting`.
* `backend/src/routes/tenancy.ts` mounted at `/api/tenancy`.
* Projects are provisioned atomically: `createProject` and the workbook importer create the project, its owning organisation and its society **in one transaction**, so a project can never exist outside a tenancy boundary.
* `deleteProject` removes the boundary with it (manager links cleared first, then society, then the owning organisation) — no orphan organisation can be left behind.
* `userService` **dual-writes** `society_memberships` whenever `user_project_access` changes. `user_project_access` stays authoritative until I2; revoking a project revokes the membership.

**Integration tested** (disposable Postgres at 127.0.0.1:5436 / `barkat_test`; backend suite **279 tests / 22 suites green**; new suite `tenancy.test.ts` = 24 tests)

* Live API walk, as the seeded platform admin and as a freshly created staff user: creating a project provisions exactly one `INDIVIDUAL_SOCIETY` organisation + society; a management company is created as `MANAGEMENT_COMPANY` and owns **no** society; a relationship goes `invited -> active -> ended` with an `endedAt`; an organisation managing itself is rejected; a bare `INDIVIDUAL_SOCIETY` organisation cannot be created.
* Cross-tenant denial (staff user scoped to society A): reading society B -> **403**, listing B's invitations -> **403**, inviting into B -> **403**, adding a member to B -> **403**, creating an organisation -> **403**; reading their own society A -> **200**.
* Data parity across all three migrations: `projects` 4, `units` 8, `payments` 7, `receipts` 7, `maintenance_letters` 10, `users` 3, payment total 80,448.00 — identical before and after.
* Web suite unaffected: `npm test` in `web` -> **30 passed**.

**Not yet done (by design — later increments)**

* Tenant context is **not** yet enforced on the legacy project-scoped routes. The existing project-access guards still decide access there. Nothing in this increment claims otherwise.
* **No RLS yet.** It arrives in I2 and will be validated with the *actual non-owner runtime role*, not `postgres`.
* The live receipt path still uses the global `MAX()+1` allocator, because `receipts.receipt_number` is still globally UNIQUE. Per-society `REC-0001` would collide across societies until that index is relaxed — **I3**.

---

## 4. API surface added (`/api/tenancy`)

| Method and path | Who may call it |
| --- | --- |
| `GET /context` | any authenticated user — returns only the organisations and societies they can actually open |
| `GET /organisations/:id` | platform admin, an org member, or a society member under it |
| `POST /organisations` | platform admin only (registration is invite-only) |
| `POST /management-relationships` | the **society's** own admins (a company cannot appoint itself) |
| `PATCH /management-relationships/:id` | either side; only the society side may set `active` |
| `POST/DELETE /organisations/:id/members[/:userId]` | org owner/admin |
| `POST/DELETE /societies/:id/members[/:userId]` | society admin, its owning org's admins, platform admin |
| `GET /societies/:id` | anyone with `society_member`, `managed`, or platform access |
| `POST/GET/DELETE /invitations` | society admin / org admin in that scope |
| `POST /invitations/accept` | the invited address only |

Every mutation writes an `audit_logs` row. Scope is always resolved **server-side from memberships**; a client-supplied id is only ever a *request*, never a grant.

---

## 5. Migration safety rules observed

* **No destructive operations.** The only changes to pre-existing structure were an `ADD CONSTRAINT` on the brand-new `societies` table and a NOT NULL tightening on an empty column.
* **Drift left alone.** `prisma migrate diff` still reports two `whatsapp_logs` index drops. Dropping them is destructive — a probe proved `letter_id` really is a 1:1 relation with duplicates — so I1 **does not** drop them and instead installs a preflight `DO` block that fails loudly if either index is missing.
* **Measured before and after.** Row counts and financial totals were captured on both sides of every migration and match exactly.
* **Compatibility preserved.** Legacy numeric ids, `user_project_access`, the desktop client's per-society SQLite flow and the workbook importer all keep working; the importer now also provisions the tenancy row.

---

## 6. Increment plan

| # | Increment | Contents | State |
| --- | --- | --- | --- |
| **I1** | Tenancy core | orgs, societies, memberships, management relationships, invitations, receipt counters, `/api/tenancy` | **Implemented · Integration tested** |
| **I2** | Tenant context + server-enforced authorization | transaction-local tenant context, guards on every tenant-scoped query, **RLS with a non-owner role**, fix the user listing that leaks all platform users, replace the `projectIds: null` role-name bypass with an organisation right | **Implemented (see §7) · Integration + live tested** |
| **I2b** | Enforcement in the data layer | the tenant-aware client, set-based scopes, the runtime role switched to `barkat_app` so PostgreSQL itself decides the rows | **Implemented (see §8) · Unit + live tested** |
| **I3** | Financial modules | multiple bank accounts per society, CCAvenue gateway onboarding/KYC per society (**subject to CCAvenue approval** — Blocked by external dependency), society ledger, refunds, receipt numbering switched to `allocateReceiptNumber` plus relaxing the global `receipt_number` index | not started |
| **I4** | Portfolio reporting | read-only rollups across a manager's active relationships that never merge or mutate a society ledger | not started |
| **I5** | Dashboards, invitations UI, URL society context | `/societies/[societyId]/...` routing, society switcher, invite acceptance | not started |
| **I6** | Validation matrix | full matrix incl. staging verification | not started |

**What must be true before I2 starts:** nothing in I1 blocks it — `societies` and `society_memberships` are populated for every existing project, and every tenant-scoped query can be pointed at `society.id` through `societies.project_id` without touching a business table.

---

## 7. I2 — Tenant context and server-enforced authorization (implemented)

### 7.1 What shipped

**Tenant context** (`src/tenant/context.ts`, `src/db/tenantPrisma.ts`)

* A `TenantContext` is `{ kind: 'platform' | 'society', societyId, projectId, slug, userId, reason }`, held in `AsyncLocalStorage`, so concurrent requests never share one.
* A tenant scope **is** a transaction: `runWithTenant()` opens it, sets the transaction-local GUCs (`app.is_platform`, `app.society_id`, `app.project_id`, `app.user_id`) with `SET LOCAL`, and commits at the end. The GUCs die with the transaction, so a pooled connection cannot carry one society's scope into the next request.
* `tenantDb` / `db` refuse to touch a tenant-scoped model outside a scope (`TenantContextMissingError`), so the default flips from "must remember to scope" to "cannot query without a tenant". Platform models (user, role, session, setting) stay reachable because identity is resolved before a tenant is known.

**Row level security** (`prisma/migrations/20260102000000_i2_rls_core`)

* A real non-owner role `barkat_app` (`NOSUPERUSER NOBYPASSRLS`), `ENABLE` + `FORCE ROW LEVEL SECURITY` on the tenant-owned tables, society-scoped policies, and inheritance for tables that carry no `project_id`.
* Verified as `barkat_app`, never as `postgres`: with no tenant bound the connection sees **0 rows**; bound to society A it sees exactly A's 1 project, 1 society, 2 units.

**The platform right** (`prisma/migrations/20260102000001_i2_platform_admin_permission`)

* `platform:admin` is now a real permission, granted to the `super_admin` role by an additive migration and by the seed. The application asks for the permission, never for the role *name* — a role name could not be granted, revoked or audited on its own.

**Effective scope (the single choke point)** (`src/middleware/auth.ts`)

* On every authenticated request the server resolves the caller's scope: a platform administrator gets unrestricted reach, everyone else gets `legacy grant ∩ active society membership`.
* Revoking *either* side closes the door. A membership removed through `/api/tenancy` now also revokes the legacy project grant, so the removed member loses the society's payments, letters and units, not just the membership row.

**Tenant-scoped user directory** (`src/services/userService.ts`, `src/routes/users.ts`)

* `GET /api/users` no longer returns every account on the platform (email, phone, roles and grants of every user). A tenant caller sees only users who share a project with them, and only the grants it is entitled to see.
* `GET /api/users/:id` reports an out-of-scope account as **404**, so the endpoint cannot be used to enumerate the platform.
* `POST/PATCH /api/users` refuse to grant a project outside the caller's scope, and refuse to hand out the `platform:admin` right to a non-platform caller. `DELETE /api/users/:id` refuses to delete a platform administrator.

### 7.2 Validation evidence

* **Unit / integration** — `src/__tests__/tenantContext.test.ts` (12 tests) and `src/__tests__/i2Authorization.test.ts` (14 tests). Full backend suite: **302 passed, 1 skipped, 0 failed** (23 suites). Web suite: **30 passed**. `tsc --noEmit` clean; ESLint: 0 errors.
* **Live probe against the disposable test DB** — platform admin: sees the whole directory and society B's payments. Tenant staff: directory shows only its own tenant; foreign project → **403**; granting a foreign project → **403**; granting itself the platform role → **403**; reading the platform admin's profile → **404**; creating a colleague inside its own society → **201**. After the admin removed the society membership, the tenant's own project flipped to **403**.
* **Data parity unchanged** — projects 4, units 8, payments 7, receipts 7, letters 10, users 3, ₹80,448.00.

### 7.3 What I2 deliberately does not claim

* **The application still connects as the database owner.** The RLS policies are installed and proven, but the runtime connection is not yet switched to `barkat_app` — doing so requires every service query to run inside a tenant scope, which is the next increment (**I2b**), not a config change.
* **The tenant-bound client is not yet used by the services.** `db` / `tenantDb` exist and are tested, but the business services still use the shared client, so today the enforcement is at the *authorisation* layer (scope resolution in `authenticate`), not at the database layer.
* **`receipts.receipt_number` is still globally UNIQUE**, so the live receipt path still uses the global `MAX()+1`; per-society numbering needs that index relaxed in **I3**.
* Nothing was applied to staging or production.

---

## 8. I2b — Enforcement in the data layer (implemented)

### 8.1 What changed

**A tenant-aware client** (`src/db/tenantPrisma.ts`, `src/db/prisma.ts`)

Every service keeps importing `prisma` from `../db/prisma` — no service was rewritten — but that export is now a wrapper around the real client:

1. **No scope, no tenant data.** A query against a tenant-owned model without a tenant scope throws `TenantContextMissingError`. The default flips from "must remember to scope" to "cannot query without a tenant".
2. **With a scope, the query runs on a scoped transaction.** The scope's GUCs are set on the transaction before the first statement, so PostgreSQL's row level security applies to the query *and* to the relation queries Prisma issues behind `include`.
3. **A service transaction joins the scope.** `prisma.$transaction(...)` inside a scope reuses that scope's transaction, so multi-statement writes stay atomic and stay scoped. The array form (`$transaction([...])`) cannot carry a scope, so the one place that used it (reordering add-on templates) was converted to the interactive form.
4. **Raw SQL is tenant data too** and is refused outside a scope.

**Scopes are sets, not single ids** (`src/tenant/context.ts`)

A tenant may administer several societies, so the scope carries `app.project_ids` and `app.society_ids` as lists. The policies were rewritten to read them as arrays (`app_project_ids()`, `app_society_ids()`), and `app_can_read_society()` now also honours a management relationship, so a portfolio manager keeps the society access the tenancy API grants it.

**The runtime role is the enforcement point**

The application now connects as `barkat_app` (`NOSUPERUSER NOBYPASSRLS`); `DIRECT_URL` keeps the owner connection for migrations only. Deployment step (documented in `backend/.env.example`): run the migrations once, then `ALTER ROLE barkat_app LOGIN PASSWORD '<secret>'` and point `DATABASE_URL` at that role.

**Public and system flows get their own scope**

* A payment-link token is resolved to its society under an explicit platform read, and the rest of the work runs in that society's scope — the public route can only ever see the one society the token belongs to.
* The WhatsApp status webhook runs in a platform scope (the signature is the authorisation, and a webhook names one message, not one caller's societies).
* The WhatsApp retry worker runs in a platform scope.
* The readiness probe runs in a platform scope.
* Backup, restore and integrity-repair endpoints now require the platform right: under RLS a tenant's scope would silently narrow a *platform* backup to that tenant.

### 8.2 Validation evidence

* **Database level, as `barkat_app`** — with no tenant bound the connection sees **0 rows** of every tenant table; bound to society A it sees exactly A's 1 project, 1 society, 2 units, 2 letters and no other society's data; a cross-tenant `INSERT` into `payments` / `project_charges_config` is **rejected by PostgreSQL**, while the same-tenant insert succeeds.
* **API level, live** — platform operator: 4 projects, 3 users, society B's payments. Tenant staff: 1 project, only its own user in the directory, foreign project → **403**; after the membership is removed its own society's rows disappear (0 rows, enforced by the database, not by the handler).
* **Smoke test of the whole surface** — 26 checks over projects, units, letters, payments, rates, reports, settings, tenancy, add-on templates, payment links, WhatsApp logs, database integrity, plus a full project create → read → update → delete cycle: **all pass**.
* **Suites** — backend **301 passed / 1 skipped / 0 failed** (23 suites, including 11 new tenant-client tests), web **30 passed**, `tsc --noEmit` clean.
* **Data parity** — projects 4, units 8, payments 7, receipts 7, letters 10, users 3, ₹80,448.00, societies 4, organisations 5, no orphan memberships.

### 8.3 Cost, measured

| Path | Per query |
| --- | --- |
| Raw client, no tenant transaction | 1.3 ms |
| Tenant-aware client (its own transaction per query) | 3.9 ms |
| Three queries inside one service transaction | 6.5 ms total |

The wrapper costs roughly **+2.6 ms per query** on this machine (localhost). Service transactions amortise it. A list endpoint with three or four queries therefore pays ~8–10 ms more than before — acceptable at this scale, and worth revisiting with a request-scoped transaction if latency ever matters.

### 8.4 What I2b deliberately does not claim

* **The `users` table is not RLS-protected.** A user may belong to several societies, so the database cannot scope it; the tenant-scoped user directory (§7) is what prevents the cross-tenant PII leak, and it is tested.
* **Pool sizing.** Each query uses a connection for the length of its transaction. The default Prisma pool is fine for this scale; a deployment with many concurrent users should size `connection_limit` accordingly.
* **The `app.is_platform` GUC is the strongest key in the system.** It is set only by the platform operator's scope and by the explicitly public/system flows listed above.
* Nothing was applied to staging or production; the local test database is the only place these migrations have run.
