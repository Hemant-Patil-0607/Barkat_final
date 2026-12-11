-- I2 — explicit platform right.
--
-- Until now "super_admin" was a role *name* that silently switched tenancy off:
-- projectIds became null (unrestricted) for anyone whose role list contained
-- that string. A role name is not a right — it cannot be granted, revoked or
-- audited on its own.
--
-- This migration introduces a real permission, `platform:admin`, and grants it
-- to the super_admin role so existing installs keep working. From now on the
-- application asks for the permission, not for the name.
--
-- Nothing is destructive: the permission row is added if missing, and the grant
-- is added only to the super_admin role.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM permissions WHERE key = 'platform:admin') THEN
    INSERT INTO permissions (id, key, display_name, description, module, action)
    VALUES (
      gen_random_uuid()::text,
      'platform:admin',
      'Platform Administration',
      'Platform-wide access across every society and organisation',
      'platform',
      'admin'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM roles WHERE name = 'super_admin') THEN
    INSERT INTO "_RolePermissions" ("A", "B")
    SELECT p.id, r.id
      FROM permissions p
      CROSS JOIN roles r
     WHERE p.key = 'platform:admin'
       AND r.name = 'super_admin'
    ON CONFLICT DO NOTHING;
  END IF;
END $$;
