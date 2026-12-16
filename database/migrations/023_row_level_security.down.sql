-- Rollback of 023: turns row-level security off and removes the policies and grants.
DO $$
DECLARE
    v_table TEXT;
BEGIN
    FOR v_table IN
        SELECT DISTINCT tablename FROM pg_policies
         WHERE schemaname = 'public' AND policyname IN ('tenant_isolation', 'reviewer_read')
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', v_table);
        EXECUTE format('DROP POLICY IF EXISTS reviewer_read ON %I', v_table);
        EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', v_table);
    END LOOP;
END $$;

DROP FUNCTION IF EXISTS app_tenant_id();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalogue_app') THEN
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM catalogue_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM catalogue_app;
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM catalogue_app;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM catalogue_app;
        REVOKE ALL ON SCHEMA public FROM catalogue_app;
        BEGIN
            DROP ROLE catalogue_app;
        EXCEPTION WHEN dependent_objects_still_exist THEN
            -- Roles are shared by every database on the server; another database still uses it.
            NULL;
        END;
    END IF;
END $$;
