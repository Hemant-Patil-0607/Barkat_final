-- I2 — Tenant isolation at the database level.
--
-- Principles:
--   1. The application connects as a NON-OWNER role (barkat_app) that cannot
--      bypass row level security. Every tenant-owned table is FORCE'd into RLS,
--      so the table owner is not exempt either.
--   2. The only tenancy signal is a transaction-local GUC set by the backend
--      (app.is_platform / app.society_id / app.project_id). Nothing outside the
--      current transaction can see a previous tenant's context, and pooled
--      connections cannot inherit one.
--   3. A society is the boundary. Anything below a unit, letter or payment is
--      reached by predicate inheritance from its parent, never by a joined-in
--      tenant column that could drift.
--
-- Additive migration: creates one role, enables RLS, creates policies. It
-- deletes no data and changes no column.

-- ── 1. Runtime role ───────────────────────────────────────────────────────
-- Deliberately NOT superuser and NOT BYPASSRLS — that is the entire point.
-- The role has no password here; the deploy supplies the connection secret.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barkat_app') THEN
    CREATE ROLE barkat_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO barkat_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO barkat_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO barkat_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO barkat_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO barkat_app;

-- A role that can bypass RLS protects nobody: fail the deploy instead of
-- silently shipping an isolation layer that does nothing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barkat_app' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'I2: role barkat_app must be NOSUPERUSER NOBYPASSRLS';
  END IF;
END $$;

-- ── 2. Policy helpers ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app_is_platform() RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT COALESCE(current_setting('app.is_platform', true), '') = 'on' $$;

CREATE OR REPLACE FUNCTION app_society_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.society_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_project_id() RETURNS integer
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.project_id', true), '')::integer $$;

-- A society is readable by the bound tenant, by a platform operator, or by one
-- of its active members (evaluated without RLS re-entry).
CREATE OR REPLACE FUNCTION app_can_read_society(p_society uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET row_security = off
  AS $$
    SELECT app_is_platform()
        OR p_society = app_society_id()
        OR EXISTS (
             SELECT 1 FROM society_memberships m
             WHERE m.society_id = p_society
               AND m.user_id = COALESCE(current_setting('app.user_id', true), '')
               AND m.status = 'active'
           )
  $$;

REVOKE ALL ON FUNCTION app_is_platform() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_society_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_project_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_can_read_society(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_is_platform() TO barkat_app;
GRANT EXECUTE ON FUNCTION app_society_id() TO barkat_app;
GRANT EXECUTE ON FUNCTION app_project_id() TO barkat_app;
GRANT EXECUTE ON FUNCTION app_can_read_society(uuid) TO barkat_app;


-- ── 3. FORCE row level security on every tenant-owned table ───────────────ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
ALTER TABLE "societies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "societies" FORCE ROW LEVEL SECURITY;
ALTER TABLE "units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "units" FORCE ROW LEVEL SECURITY;
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_letters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_letters" FORCE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_rates" FORCE ROW LEVEL SECURITY;
ALTER TABLE "add_ons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "add_ons" FORCE ROW LEVEL SECURITY;
ALTER TABLE "receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "receipts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "society_payment_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "society_payment_configs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_sector_payment_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_sector_payment_configs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_addon_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_addon_templates" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_charges_config" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_charges_config" FORCE ROW LEVEL SECURITY;
ALTER TABLE "payment_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_links" FORCE ROW LEVEL SECURITY;
ALTER TABLE "file_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "file_assets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "excel_import_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "excel_import_log" FORCE ROW LEVEL SECURITY;
ALTER TABLE "user_project_access" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_project_access" FORCE ROW LEVEL SECURITY;
ALTER TABLE "whatsapp_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "whatsapp_logs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_slabs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_slabs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "organisation_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organisation_memberships" FORCE ROW LEVEL SECURITY;
ALTER TABLE "society_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "society_memberships" FORCE ROW LEVEL SECURITY;
ALTER TABLE "management_relationships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "management_relationships" FORCE ROW LEVEL SECURITY;
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitations" FORCE ROW LEVEL SECURITY;
ALTER TABLE "receipt_sequences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "receipt_sequences" FORCE ROW LEVEL SECURITY;
ALTER TABLE "organisations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organisations" FORCE ROW LEVEL SECURITY;
-- ── 4. Policies ───────────────────────────────────────────────────────────
-- projects: the legacy numeric anchor of a society (societies.project_id).
CREATE POLICY "projects_tenant" ON "projects" FOR ALL
  USING (app_is_platform() OR id = app_project_id())
  WITH CHECK (app_is_platform() OR id = app_project_id());

-- societies: the boundary itself.
CREATE POLICY "societies_read" ON "societies" FOR SELECT
  USING (app_is_platform() OR id = app_society_id() OR app_can_read_society(id));
CREATE POLICY "societies_write" ON "societies" FOR ALL
  USING (app_is_platform() OR id = app_society_id())
  WITH CHECK (app_is_platform() OR id = app_society_id());

-- Direct project_id tables: one predicate, no joins.
CREATE POLICY "units_tenant" ON "units" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "payments_tenant" ON "payments" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "maintenance_letters_tenant" ON "maintenance_letters" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "maintenance_rates_tenant" ON "maintenance_rates" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "society_payment_configs_tenant" ON "society_payment_configs" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "project_sector_payment_configs_tenant" ON "project_sector_payment_configs" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "project_addon_templates_tenant" ON "project_addon_templates" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "project_charges_config_tenant" ON "project_charges_config" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "payment_links_tenant" ON "payment_links" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "file_assets_tenant" ON "file_assets" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "excel_import_log_tenant" ON "excel_import_log" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "user_project_access_tenant" ON "user_project_access" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "whatsapp_logs_tenant" ON "whatsapp_logs" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

CREATE POLICY "audit_logs_tenant" ON "audit_logs" FOR ALL
  USING (app_is_platform() OR project_id = app_project_id())
  WITH CHECK (app_is_platform() OR project_id = app_project_id());

-- Inheritance tables: the tenant comes from the row's parent, never from a
-- duplicated column.
CREATE POLICY "receipts_tenant" ON "receipts" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM payments p WHERE p.id = receipts.payment_id AND p.project_id = app_project_id()))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM payments p WHERE p.id = receipts.payment_id AND p.project_id = app_project_id()));
CREATE POLICY "add_ons_tenant" ON "add_ons" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_letters l WHERE l.id = add_ons.letter_id AND l.project_id = app_project_id()))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_letters l WHERE l.id = add_ons.letter_id AND l.project_id = app_project_id()));
CREATE POLICY "maintenance_slabs_tenant" ON "maintenance_slabs" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_rates r WHERE r.id = maintenance_slabs.rate_id AND r.project_id = app_project_id()))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_rates r WHERE r.id = maintenance_slabs.rate_id AND r.project_id = app_project_id()));

-- Tenancy tables.
CREATE POLICY "society_memberships_tenant" ON "society_memberships" FOR ALL
  USING (app_is_platform() OR society_id = app_society_id())
  WITH CHECK (app_is_platform() OR society_id = app_society_id());
CREATE POLICY "receipt_sequences_tenant" ON "receipt_sequences" FOR ALL
  USING (app_is_platform() OR society_id = app_society_id())
  WITH CHECK (app_is_platform() OR society_id = app_society_id());
CREATE POLICY "invitations_tenant" ON "invitations" FOR ALL
  USING (app_is_platform() OR (society_id IS NOT NULL AND society_id = app_society_id()))
  WITH CHECK (app_is_platform() OR (society_id IS NOT NULL AND society_id = app_society_id()));
CREATE POLICY "organisations_tenant" ON "organisations" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisations.id AND s.id = app_society_id()))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisations.id AND s.id = app_society_id()));
CREATE POLICY "organisation_memberships_tenant" ON "organisation_memberships" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisation_memberships.organisation_id AND s.id = app_society_id()))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisation_memberships.organisation_id AND s.id = app_society_id()));
CREATE POLICY "management_relationships_tenant" ON "management_relationships" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = management_relationships.society_organisation_id AND s.id = app_society_id()))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = management_relationships.society_organisation_id AND s.id = app_society_id()));
