-- I2b — tenant scopes are sets.
--
-- I2 bound a scope to ONE society and ONE project. That was wrong for the
-- product: a tenant may administer several societies, and an endpoint that
-- lists "every project I can reach" needs all of them. The scope is therefore
-- a set: the app sets `app.project_ids` and `app.society_ids`, and the
-- policies below read them as arrays.
--
-- This migration replaces the I2 policies with set-based ones. It is
-- additive and reversible in effect: no data is touched, only policies and
-- helper functions.
--
-- Two rules the policies follow:
--   * A row is visible when the caller is a platform operator, or when the
--     row belongs to one of the caller's societies / projects.
--   * A row whose tenant comes from its parent (receipts → payments,
--     add-ons → letters, slabs → rates) inherits the parent's reach. The
--     tenant is never duplicated into a column that could drift.

-- ── 1. Set-based helpers ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app_project_ids() RETURNS integer[]
  LANGUAGE sql STABLE
  AS $$
    SELECT CASE
      WHEN COALESCE(current_setting('app.project_ids', true), '') = '' THEN NULL
      ELSE string_to_array(current_setting('app.project_ids', true), ',')::integer[]
    END
  $$;

CREATE OR REPLACE FUNCTION app_society_ids() RETURNS uuid[]
  LANGUAGE sql STABLE
  AS $$
    SELECT CASE
      WHEN COALESCE(current_setting('app.society_ids', true), '') = '' THEN NULL
      ELSE string_to_array(current_setting('app.society_ids', true), ',')::uuid[]
    END
  $$;

-- A society is readable by the bound tenant, by a platform operator, by one of
-- its active members, or by a management company that manages it.
CREATE OR REPLACE FUNCTION app_can_read_society(p_society uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET row_security = off
  AS $$
    SELECT app_is_platform()
        OR p_society = ANY(app_society_ids())
        OR EXISTS (
             SELECT 1 FROM society_memberships m
             WHERE m.society_id = p_society
               AND m.user_id = COALESCE(current_setting('app.user_id', true), '')
               AND m.status = 'active'
           )
        OR EXISTS (
             SELECT 1
               FROM management_relationships r
              WHERE r.society_organisation_id = (SELECT organisation_id FROM societies WHERE id = p_society)
                AND r.status = 'active'
                AND EXISTS (
                      SELECT 1 FROM organisation_memberships om
                       WHERE om.organisation_id = r.management_organisation_id
                         AND om.user_id = COALESCE(current_setting('app.user_id', true), '')
                         AND om.status = 'active'
                    )
           )
  $$;

REVOKE ALL ON FUNCTION app_project_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_society_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_can_read_society(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_project_ids() TO barkat_app;
GRANT EXECUTE ON FUNCTION app_society_ids() TO barkat_app;
GRANT EXECUTE ON FUNCTION app_can_read_society(uuid) TO barkat_app;

-- ── 2. Replace the single-scope policies with set-based ones ─────────────
DROP POLICY IF EXISTS "projects_tenant" ON "projects";
DROP POLICY IF EXISTS "societies_read" ON "societies";
DROP POLICY IF EXISTS "societies_write" ON "societies";
DROP POLICY IF EXISTS "units_tenant" ON "units";
DROP POLICY IF EXISTS "payments_tenant" ON "payments";
DROP POLICY IF EXISTS "maintenance_letters_tenant" ON "maintenance_letters";
DROP POLICY IF EXISTS "maintenance_rates_tenant" ON "maintenance_rates";
DROP POLICY IF EXISTS "society_payment_configs_tenant" ON "society_payment_configs";
DROP POLICY IF EXISTS "project_sector_payment_configs_tenant" ON "project_sector_payment_configs";
DROP POLICY IF EXISTS "project_addon_templates_tenant" ON "project_addon_templates";
DROP POLICY IF EXISTS "project_charges_config_tenant" ON "project_charges_config";
DROP POLICY IF EXISTS "payment_links_tenant" ON "payment_links";
DROP POLICY IF EXISTS "file_assets_tenant" ON "file_assets";
DROP POLICY IF EXISTS "excel_import_log_tenant" ON "excel_import_log";
DROP POLICY IF EXISTS "user_project_access_tenant" ON "user_project_access";
DROP POLICY IF EXISTS "whatsapp_logs_tenant" ON "whatsapp_logs";
DROP POLICY IF EXISTS "audit_logs_tenant" ON "audit_logs";
DROP POLICY IF EXISTS "receipts_tenant" ON "receipts";
DROP POLICY IF EXISTS "add_ons_tenant" ON "add_ons";
DROP POLICY IF EXISTS "maintenance_slabs_tenant" ON "maintenance_slabs";
DROP POLICY IF EXISTS "society_memberships_tenant" ON "society_memberships";
DROP POLICY IF EXISTS "receipt_sequences_tenant" ON "receipt_sequences";
DROP POLICY IF EXISTS "invitations_tenant" ON "invitations";
DROP POLICY IF EXISTS "organisations_tenant" ON "organisations";
DROP POLICY IF EXISTS "organisation_memberships_tenant" ON "organisation_memberships";
DROP POLICY IF EXISTS "management_relationships_tenant" ON "management_relationships";

-- projects: the legacy numeric anchor of a society.
CREATE POLICY "projects_tenant" ON "projects" FOR ALL
  USING (app_is_platform() OR id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR id = ANY(app_project_ids()));

-- societies: the boundary itself.
CREATE POLICY "societies_read" ON "societies" FOR SELECT
  USING (app_is_platform() OR id = ANY(app_society_ids()) OR app_can_read_society(id));
CREATE POLICY "societies_write" ON "societies" FOR ALL
  USING (app_is_platform() OR id = ANY(app_society_ids()))
  WITH CHECK (app_is_platform() OR id = ANY(app_society_ids()));

-- Direct project tables: one predicate, no joins.
CREATE POLICY "units_tenant" ON "units" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "payments_tenant" ON "payments" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "maintenance_letters_tenant" ON "maintenance_letters" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "maintenance_rates_tenant" ON "maintenance_rates" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "society_payment_configs_tenant" ON "society_payment_configs" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "project_sector_payment_configs_tenant" ON "project_sector_payment_configs" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "project_addon_templates_tenant" ON "project_addon_templates" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "project_charges_config_tenant" ON "project_charges_config" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "payment_links_tenant" ON "payment_links" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "file_assets_tenant" ON "file_assets" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "excel_import_log_tenant" ON "excel_import_log" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "user_project_access_tenant" ON "user_project_access" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

CREATE POLICY "whatsapp_logs_tenant" ON "whatsapp_logs" FOR ALL
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id = ANY(app_project_ids()));

-- Inheritance tables: the tenant comes from the row's parent.
CREATE POLICY "receipts_tenant" ON "receipts" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM payments p WHERE p.id = receipts.payment_id AND p.project_id = ANY(app_project_ids())))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM payments p WHERE p.id = receipts.payment_id AND p.project_id = ANY(app_project_ids())));
CREATE POLICY "add_ons_tenant" ON "add_ons" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_letters l WHERE l.id = add_ons.letter_id AND l.project_id = ANY(app_project_ids())))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_letters l WHERE l.id = add_ons.letter_id AND l.project_id = ANY(app_project_ids())));
CREATE POLICY "maintenance_slabs_tenant" ON "maintenance_slabs" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_rates r WHERE r.id = maintenance_slabs.rate_id AND r.project_id = ANY(app_project_ids())))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM maintenance_rates r WHERE r.id = maintenance_slabs.rate_id AND r.project_id = ANY(app_project_ids())));

-- Tenancy tables.
CREATE POLICY "society_memberships_tenant" ON "society_memberships" FOR ALL
  USING (app_is_platform() OR society_id = ANY(app_society_ids()))
  WITH CHECK (app_is_platform() OR society_id = ANY(app_society_ids()));
CREATE POLICY "receipt_sequences_tenant" ON "receipt_sequences" FOR ALL
  USING (app_is_platform() OR society_id = ANY(app_society_ids()))
  WITH CHECK (app_is_platform() OR society_id = ANY(app_society_ids()));
CREATE POLICY "invitations_tenant" ON "invitations" FOR ALL
  USING (
    app_is_platform()
    OR (society_id IS NOT NULL AND society_id = ANY(app_society_ids()))
    OR (organisation_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM societies s
          WHERE s.organisation_id = invitations.organisation_id
            AND s.id = ANY(app_society_ids())
       ))
  )
  WITH CHECK (
    app_is_platform()
    OR (society_id IS NOT NULL AND society_id = ANY(app_society_ids()))
    OR (organisation_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM societies s
          WHERE s.organisation_id = invitations.organisation_id
            AND s.id = ANY(app_society_ids())
       ))
  );
CREATE POLICY "organisations_tenant" ON "organisations" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisations.id AND s.id = ANY(app_society_ids())))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisations.id AND s.id = ANY(app_society_ids())));
CREATE POLICY "organisation_memberships_tenant" ON "organisation_memberships" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisation_memberships.organisation_id AND s.id = ANY(app_society_ids())))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = organisation_memberships.organisation_id AND s.id = ANY(app_society_ids())));
CREATE POLICY "management_relationships_tenant" ON "management_relationships" FOR ALL
  USING (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = management_relationships.society_organisation_id AND s.id = ANY(app_society_ids())))
  WITH CHECK (app_is_platform() OR EXISTS (SELECT 1 FROM societies s WHERE s.organisation_id = management_relationships.society_organisation_id AND s.id = ANY(app_society_ids())));

-- The audit log also records platform-level actions (a login, a user created)
-- that belong to no society, so writing a row without a project must be
-- possible. Reading another society's audit rows is not.
CREATE POLICY "audit_logs_read" ON "audit_logs" FOR SELECT
  USING (app_is_platform() OR project_id = ANY(app_project_ids()));
CREATE POLICY "audit_logs_insert" ON "audit_logs" FOR INSERT
  WITH CHECK (app_is_platform() OR project_id IS NULL OR project_id = ANY(app_project_ids()));
CREATE POLICY "audit_logs_update" ON "audit_logs" FOR UPDATE
  USING (app_is_platform() OR project_id = ANY(app_project_ids()))
  WITH CHECK (app_is_platform() OR project_id IS NULL OR project_id = ANY(app_project_ids()));
CREATE POLICY "audit_logs_delete" ON "audit_logs" FOR DELETE
  USING (app_is_platform() OR project_id = ANY(app_project_ids()));
