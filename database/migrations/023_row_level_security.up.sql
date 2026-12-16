-- ==============================================================================
-- 023 · Row-level security for operator (tenant) isolation (AGENTS.md principle 9)
--
-- Why: until now every query had to remember "AND tenant_id = $1"; one forgotten filter would
-- show or change another operator's catalogue. With row-level security the database itself
-- refuses: the API runs each request as the restricted role catalogue_app with app.tenant_id
-- set (db/pool.ts runAsActor), and the policies below let that role see and write only rows of
-- that operator. With no operator set it sees nothing. Superusers and the table owner (used by
-- migrations, seeds and scripts) bypass row security, as PostgreSQL always does.
-- No new tables or columns. Global tables without tenant_id (app_user, user_session,
-- currency_master, permission, schema_migrations) are not affected.
-- ==============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalogue_app') THEN
        -- No password and no login: the API switches to it with SET ROLE. In production a login
        -- user that is a member of catalogue_app (or this role given LOGIN) should be used instead
        -- of a superuser (docs/constraints.md).
        CREATE ROLE catalogue_app NOLOGIN;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO catalogue_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO catalogue_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO catalogue_app;
REVOKE ALL ON schema_migrations FROM catalogue_app;
-- Tables added by later migrations are usable too; each new tenant table must also get the policy
-- (test_023 fails if a table with tenant_id has row security off).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO catalogue_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO catalogue_app;

/** The operator the current request acts for, or NULL when none is set. */
CREATE OR REPLACE FUNCTION app_tenant_id()
RETURNS UUID AS $$
    SELECT NULLIF(current_setting('app.tenant_id', TRUE), '')::UUID;
$$ LANGUAGE sql STABLE;

DO $$
DECLARE
    v_table TEXT;
    v_reviewer BOOLEAN := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalogue_reviewer');
BEGIN
    FOR v_table IN
        SELECT c.table_name
          FROM information_schema.columns c
          JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
         ORDER BY c.table_name
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO catalogue_app
                 USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', v_table);
        -- The read-only reviewer login (DBeaver) reviews all operators, so it keeps reading everything.
        IF v_reviewer THEN
            EXECUTE format('CREATE POLICY reviewer_read ON %I AS PERMISSIVE FOR SELECT TO catalogue_reviewer USING (TRUE)', v_table);
        END IF;
    END LOOP;
END $$;
