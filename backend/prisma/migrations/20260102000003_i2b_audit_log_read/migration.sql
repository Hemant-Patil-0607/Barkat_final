-- I2b — audit log reads must see the rows the caller just wrote.
--
-- Prisma issues INSERT ... RETURNING, and PostgreSQL applies the table's
-- SELECT policy to the returned rows. A platform-level audit row (a login, a
-- user created) has no project, so it was rejected by the very policy meant to
-- scope the *reading* of tenant audit rows.
--
-- Fix: a row without a project is readable by anyone who can write it, while
-- project rows stay tenant-scoped.

DROP POLICY IF EXISTS "audit_logs_read" ON "audit_logs";
CREATE POLICY "audit_logs_read" ON "audit_logs" FOR SELECT
  USING (app_is_platform() OR project_id IS NULL OR project_id = ANY(app_project_ids()));
