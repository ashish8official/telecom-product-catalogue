-- Tests for 023_row_level_security
DO $$
DECLARE
    v_a UUID := gen_random_uuid();
    v_b UUID := gen_random_uuid();
    v_cat_b UUID;
    v_count INTEGER;
    v_missing TEXT;
BEGIN
    -- Setup as the owner (bypasses row security): one catalogue in each of two operators.
    INSERT INTO catalogue (tenant_id, name) VALUES (v_a, 'RLS operator A');
    INSERT INTO catalogue (tenant_id, name) VALUES (v_b, 'RLS operator B') RETURNING id INTO v_cat_b;

    -- TEST 1: every table with tenant_id has row security on and the tenant policy
    SELECT string_agg(c.relname, ', ') INTO v_missing
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind = 'r'
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
       AND (NOT c.relrowsecurity
            OR NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = c.relname AND p.policyname = 'tenant_isolation'));
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'TEST 1 Failed: tables without row security: %', v_missing;
    END IF;

    -- From here on act as the API does: role catalogue_app, operator A.
    PERFORM set_config('role', 'catalogue_app', TRUE);
    PERFORM set_config('app.tenant_id', v_a::TEXT, TRUE);

    -- TEST 2: a query with no tenant filter sees only operator A
    SELECT count(*) INTO v_count FROM catalogue WHERE name LIKE 'RLS operator %';
    IF v_count <> 1 OR NOT EXISTS (SELECT 1 FROM catalogue WHERE name = 'RLS operator A') THEN
        RAISE EXCEPTION 'TEST 2 Failed: saw % catalogues', v_count;
    END IF;

    -- TEST 3: another operator's rows cannot be changed or deleted (they are invisible)
    UPDATE catalogue SET name = 'hijacked' WHERE id = v_cat_b;
    DELETE FROM catalogue WHERE id = v_cat_b;
    PERFORM set_config('role', 'none', TRUE);
    IF NOT EXISTS (SELECT 1 FROM catalogue WHERE id = v_cat_b AND name = 'RLS operator B') THEN
        RAISE EXCEPTION 'TEST 3 Failed: operator B catalogue was changed';
    END IF;
    PERFORM set_config('role', 'catalogue_app', TRUE);

    -- TEST 4: rows cannot be written into another operator
    BEGIN
        INSERT INTO catalogue (tenant_id, name) VALUES (v_b, 'RLS planted');
        RAISE EXCEPTION 'TEST 4 Failed: insert into another operator was allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        UPDATE catalogue SET tenant_id = v_b WHERE tenant_id = v_a AND name = 'RLS operator A';
        RAISE EXCEPTION 'TEST 4 Failed: moving a row to another operator was allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    -- TEST 5: with no operator set, nothing is visible
    PERFORM set_config('app.tenant_id', '', TRUE);
    SELECT count(*) INTO v_count FROM catalogue;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'TEST 5 Failed: saw % catalogues with no operator set', v_count;
    END IF;

    -- TEST 6: audit records written by triggers still work under row security
    PERFORM set_config('app.tenant_id', v_a::TEXT, TRUE);
    UPDATE catalogue SET name = 'RLS operator A2' WHERE name = 'RLS operator A';
    SELECT count(*) INTO v_count FROM audit_event WHERE tenant_id = v_a AND action = 'catalogue.update';
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'TEST 6 Failed: % audit events', v_count;
    END IF;

    PERFORM set_config('role', 'none', TRUE);
    PERFORM set_config('app.tenant_id', '', TRUE);
    RAISE NOTICE 'test_023_row_level_security: all tests passed';
END $$;
