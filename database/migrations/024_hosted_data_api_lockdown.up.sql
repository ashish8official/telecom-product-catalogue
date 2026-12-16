-- ==============================================================================
-- 024 · Keep hosted providers' HTTP data APIs away from the catalogue tables
--
-- Why: hosted PostgreSQL providers publish the public schema over HTTP through dedicated roles:
-- Supabase's Data API (PostgREST) as `anon` and `authenticated`, Neon's Data API as `anonymous` and
-- `authenticated`. Supabase grants those roles ALL on every new table in public by default, and the
-- `anon` key is meant to be public. Row-level security (023) already hides operator rows from them,
-- but the global tables have no tenant_id and so no row security: anyone holding the public key could
-- read people's emails from app_user, or INSERT into user_session and sign in as any person. The
-- catalogue is reached only through its own API, so these roles need no access at all.
--
-- revoke_data_api_access() removes every grant those roles have in public, now and for tables created
-- later by the same owner (default privileges). It does nothing on a server without such roles (a
-- local PostgreSQL). It can be run again at any time. No tables or columns change.
-- ==============================================================================

CREATE OR REPLACE FUNCTION revoke_data_api_access()
RETURNS TEXT[] AS $$
DECLARE
    v_role TEXT;
    v_done TEXT[] := '{}';
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'anonymous', 'authenticated']
    LOOP
        CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role);
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', v_role);
        EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', v_role);
        EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', v_role);
        EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', v_role);
        EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', v_role);
        EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', v_role);
        v_done := v_done || v_role;
    END LOOP;
    RETURN v_done;
END;
$$ LANGUAGE plpgsql;

SELECT revoke_data_api_access();
