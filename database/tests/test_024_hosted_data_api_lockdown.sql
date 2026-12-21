-- Tests for 024_hosted_data_api_lockdown
-- Simulates a hosted provider (Supabase-style anon / authenticated roles with grants on public tables)
-- inside the test transaction, which is rolled back afterwards.
DO $$
DECLARE
    v_done TEXT[];
BEGIN
    -- TEST 1: on a server without provider roles it does nothing (and does not fail)
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon', 'anonymous', 'authenticated')) THEN
        v_done := revoke_data_api_access();
        IF v_done <> '{}' THEN
            RAISE EXCEPTION 'TEST 1 Failed: changed roles that do not exist: %', v_done;
        END IF;
    END IF;

    -- Provider roles with the access Supabase gives by default.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    GRANT ALL ON app_user, user_session, currency_master, catalogue TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon;

    -- TEST 2: every grant on existing tables is removed
    v_done := revoke_data_api_access();
    IF NOT (v_done @> ARRAY['anon', 'authenticated']) THEN
        RAISE EXCEPTION 'TEST 2 Failed: roles handled: %', v_done;
    END IF;
    IF has_table_privilege('anon', 'public.app_user', 'SELECT')
       OR has_table_privilege('anon', 'public.user_session', 'INSERT')
       OR has_table_privilege('authenticated', 'public.currency_master', 'UPDATE')
       OR has_table_privilege('authenticated', 'public.catalogue', 'SELECT') THEN
        RAISE EXCEPTION 'TEST 2 Failed: a provider API role still has access to a catalogue table';
    END IF;

    -- TEST 3: tables created later by the same owner are not granted either
    CREATE TABLE test_024_later (id INTEGER);
    IF has_table_privilege('anon', 'public.test_024_later', 'SELECT') THEN
        RAISE EXCEPTION 'TEST 3 Failed: default privileges still grant new tables to anon';
    END IF;

    -- TEST 4: running it again is harmless
    PERFORM revoke_data_api_access();
END $$;
