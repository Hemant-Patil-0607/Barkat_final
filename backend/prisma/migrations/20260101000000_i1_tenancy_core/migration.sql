-- ═══════════════════════════════════════════════════════════════════════════
-- I1 — Tenancy Core
--
-- Additive only: creates the tenancy entities, enforces the tenancy
-- invariants and backfills the existing projects into organisations and
-- societies. No existing table is altered, no column is dropped and no
-- business row is modified.
-- ═══════════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────────

-- Preflight: asserts the two whatsapp_logs indexes exist before work starts,
-- so a partially drifted database fails loudly instead of silently.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'whatsapp_logs_letter_id_idx') THEN
    RAISE EXCEPTION 'I1 preflight: expected whatsapp_logs_letter_id_idx to exist (schema drift)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'whatsapp_logs_next_retry_at_idx') THEN
    RAISE EXCEPTION 'I1 preflight: expected whatsapp_logs_next_retry_at_idx to exist (schema drift)';
  END IF;
END $$;

-- CreateTable
CREATE TABLE "organisations" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organisations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "societies" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "project_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "societies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organisation_memberships" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "role_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organisation_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "society_memberships" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "role_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "granted_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "society_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "management_relationships" (
    "id" UUID NOT NULL,
    "management_organisation_id" UUID NOT NULL,
    "society_organisation_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'invited',
    "starts_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "created_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "management_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "organisation_id" UUID,
    "society_id" UUID,
    "email" TEXT NOT NULL,
    "role_key" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "invited_by_id" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "accepted_user_id" TEXT,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_sequences" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "financial_year" TEXT,
    "prefix" TEXT NOT NULL DEFAULT 'REC',
    "next_number" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipt_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organisations_slug_key" ON "organisations"("slug");

-- CreateIndex
CREATE INDEX "organisations_type_idx" ON "organisations"("type");

-- CreateIndex
CREATE UNIQUE INDEX "societies_organisation_id_key" ON "societies"("organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "societies_project_id_key" ON "societies"("project_id");

-- CreateIndex
CREATE INDEX "societies_organisation_id_idx" ON "societies"("organisation_id");

-- CreateIndex
CREATE INDEX "organisation_memberships_user_id_idx" ON "organisation_memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "organisation_memberships_org_user_key" ON "organisation_memberships"("organisation_id", "user_id");

-- CreateIndex
CREATE INDEX "society_memberships_user_id_idx" ON "society_memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "society_memberships_society_user_key" ON "society_memberships"("society_id", "user_id");

-- CreateIndex
CREATE INDEX "management_relationships_society_organisation_id_idx" ON "management_relationships"("society_organisation_id");

-- CreateIndex
CREATE INDEX "management_relationships_status_idx" ON "management_relationships"("status");

-- CreateIndex
CREATE UNIQUE INDEX "management_relationships_pair_key" ON "management_relationships"("management_organisation_id", "society_organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_email_idx" ON "invitations"("email");

-- CreateIndex
CREATE INDEX "invitations_society_id_idx" ON "invitations"("society_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_sequences_scope_key" ON "receipt_sequences"("society_id", "financial_year", "prefix");

-- AddForeignKey
ALTER TABLE "societies" ADD CONSTRAINT "societies_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organisation_memberships" ADD CONSTRAINT "organisation_memberships_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "society_memberships" ADD CONSTRAINT "society_memberships_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_relationships" ADD CONSTRAINT "management_relationships_management_organisation_id_fkey" FOREIGN KEY ("management_organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_relationships" ADD CONSTRAINT "management_relationships_society_organisation_id_fkey" FOREIGN KEY ("society_organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_sequences" ADD CONSTRAINT "receipt_sequences_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Tenancy invariants ──────────────────────────────────────────────────────
-- A management company can never be in a management relationship with itself.
ALTER TABLE "management_relationships"
  ADD CONSTRAINT "management_relationships_not_self_chk"
  CHECK ("management_organisation_id" <> "society_organisation_id");

-- An invitation targets exactly one of an organisation or a society.
ALTER TABLE "invitations"
  ADD CONSTRAINT "invitations_single_target_chk"
  CHECK (num_nonnulls("organisation_id", "society_id") = 1);

-- A management relationship that has ended must carry an end timestamp.
ALTER TABLE "management_relationships"
  ADD CONSTRAINT "management_relationships_ended_at_chk"
  CHECK ("status" <> 'ended' OR "ended_at" IS NOT NULL);

-- Receipt counter must be a positive allocation.
ALTER TABLE "receipt_sequences"
  ADD CONSTRAINT "receipt_sequences_next_number_chk"
  CHECK ("next_number" >= 1);

-- ── Backfill: one owning organisation + one society per existing project ──────
-- Every existing society keeps its exact project id, so no business table needs
-- a new foreign key yet. Deterministic slugs make this idempotent.
INSERT INTO "organisations" ("id", "type", "name", "slug", "status", "created_at", "updated_at")
SELECT gen_random_uuid(), 'INDIVIDUAL_SOCIETY', p."name",
       'society-' || COALESCE(lower(p."project_code"), 'project-' || p."id"), 'active',
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "projects" p
WHERE NOT EXISTS (SELECT 1 FROM "societies" s WHERE s."project_id" = p."id")
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "societies" ("id", "organisation_id", "project_id", "name", "code", "status", "created_at", "updated_at")
SELECT o."id", o."id", p."id", p."name", p."project_code", 'active',
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "projects" p
JOIN "organisations" o
  ON o."slug" = 'society-' || COALESCE(lower(p."project_code"), 'project-' || p."id")
WHERE NOT EXISTS (SELECT 1 FROM "societies" s WHERE s."project_id" = p."id")
  AND NOT EXISTS (SELECT 1 FROM "societies" s2 WHERE s2."organisation_id" = o."id")
ON CONFLICT ("project_id") DO NOTHING;

-- ── Existing grants become society memberships (dual write foundation) ────────
-- Grants carried no role before tenancy existed; society_admin is the truthful
-- description of what a user_project_access row already allowed.
INSERT INTO "society_memberships" ("id", "society_id", "user_id", "role_key", "status", "created_at", "updated_at")
SELECT gen_random_uuid(), s."id", upa."user_id", 'society_admin', 'active',
       upa."created_at", CURRENT_TIMESTAMP
FROM "user_project_access" upa
JOIN "societies" s ON s."project_id" = upa."project_id"
ON CONFLICT ("society_id", "user_id") DO NOTHING;