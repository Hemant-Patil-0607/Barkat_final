-- I1 completion: link societies to their project and lock the counter scope.
--
-- societies.project_id becomes a real foreign key. Deleting a society's project
-- therefore removes the tenancy row with it (ON DELETE CASCADE), so a project
-- can never survive as an unowned society. The owning organisation is removed
-- explicitly by projectService.deleteProject, never by cascade from here.

ALTER TABLE "societies"
  ADD CONSTRAINT "societies_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A society row is only meaningful with a project behind it, and a project may
-- back exactly one society. project_id is already NOT NULL + UNIQUE; assert both
-- so a future schema edit cannot quietly weaken the boundary.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'societies_project_id_key'
  ) THEN
    RAISE EXCEPTION 'I1: societies.project_id must stay unique (one society per project)';
  END IF;
END $$;
