-- Tests for 022_audit_trail
DO $$
DECLARE
    v_t UUID := gen_random_uuid();
    v_user UUID := gen_random_uuid();
    v_cat UUID;
    v_ver UUID;
    v_spec UUID;
    v_off UUID;
    v_charge UUID;
    v_count INTEGER;
    v_row audit_event%ROWTYPE;
BEGIN
    -- TEST 1: a change without an acting person is recorded as SYSTEM with the database user
    INSERT INTO catalogue (tenant_id, name) VALUES (v_t, 'Audit test') RETURNING id INTO v_cat;
    SELECT * INTO v_row FROM audit_event WHERE tenant_id = v_t ORDER BY id DESC LIMIT 1;
    IF v_row.action <> 'catalogue.create' OR v_row.actor_type <> 'SYSTEM' OR v_row.actor_label NOT LIKE 'database user %'
       OR v_row.entity_id <> v_cat OR v_row.after_json ->> 'name' <> 'Audit test' OR v_row.before_json IS NOT NULL THEN
        RAISE EXCEPTION 'TEST 1 Failed: %', row_to_json(v_row);
    END IF;

    -- TEST 2: the acting person comes from the app.* settings
    PERFORM set_config('app.actor_type', 'USER', TRUE);
    PERFORM set_config('app.actor_id', v_user::TEXT, TRUE);
    PERFORM set_config('app.actor_label', 'priya@example.test', TRUE);
    PERFORM set_config('app.request_id', 'req-022', TRUE);
    INSERT INTO catalogue_version (tenant_id, catalogue_id, version) VALUES (v_t, v_cat, 'v1') RETURNING id INTO v_ver;
    SELECT * INTO v_row FROM audit_event WHERE tenant_id = v_t ORDER BY id DESC LIMIT 1;
    IF v_row.action <> 'version.create' OR v_row.actor_type <> 'USER' OR v_row.actor_id <> v_user
       OR v_row.actor_label <> 'priya@example.test' OR v_row.request_id <> 'req-022' OR v_row.catalogue_version_id <> v_ver THEN
        RAISE EXCEPTION 'TEST 2 Failed: %', row_to_json(v_row);
    END IF;

    -- TEST 3: content inside a version carries the version id, also for rows hanging off an offering
    INSERT INTO product_specification (tenant_id, spec_code, spec_name) VALUES (v_t, 'AUD_SPEC', 'Audit spec') RETURNING id INTO v_spec;
    INSERT INTO product_offering (tenant_id, catalogue_version_id, product_specification_id, offering_code, offering_name, offering_type, service_type)
    VALUES (v_t, v_ver, v_spec, 'AUD_OFF', 'Audit offering', 'BASE', 'BOTH') RETURNING id INTO v_off;
    INSERT INTO charge_specification (tenant_id, charge_code, charge_name, charge_type, calculation_type, stacking_rule, charge_priority)
    VALUES (v_t, 'AUD_CHG', 'Audit charge', 'ONE_TIME', 'FLAT', 'ADDITIVE', 10) RETURNING id INTO v_charge;
    INSERT INTO offering_charge_component (tenant_id, offering_id, charge_spec_id) VALUES (v_t, v_off, v_charge);
    SELECT count(*) INTO v_count FROM audit_event
     WHERE tenant_id = v_t AND catalogue_version_id = v_ver AND action IN ('offering.create', 'offeringCharge.create');
    IF v_count <> 2 THEN RAISE EXCEPTION 'TEST 3 Failed: % version-scoped events', v_count; END IF;
    IF EXISTS (SELECT 1 FROM audit_event WHERE tenant_id = v_t AND action = 'productSpec.create' AND catalogue_version_id IS NOT NULL) THEN
        RAISE EXCEPTION 'TEST 3 Failed: shared reference data must not count as version content';
    END IF;

    -- TEST 4: updates keep before and after; touching only updated_at is not recorded
    UPDATE product_offering SET offering_name = 'Audit offering 2' WHERE id = v_off;
    SELECT * INTO v_row FROM audit_event WHERE tenant_id = v_t ORDER BY id DESC LIMIT 1;
    IF v_row.action <> 'offering.update' OR v_row.before_json ->> 'offering_name' <> 'Audit offering'
       OR v_row.after_json ->> 'offering_name' <> 'Audit offering 2' THEN
        RAISE EXCEPTION 'TEST 4 Failed: %', row_to_json(v_row);
    END IF;
    SELECT count(*) INTO v_count FROM audit_event WHERE tenant_id = v_t;
    UPDATE product_offering SET updated_at = NOW() + INTERVAL '1 second' WHERE id = v_off;
    IF (SELECT count(*) FROM audit_event WHERE tenant_id = v_t) <> v_count THEN RAISE EXCEPTION 'TEST 4 Failed: updated_at-only change recorded'; END IF;

    -- TEST 5: four-eyes helper: the person who changed content is a contributor
    IF NOT changed_version_content(v_t, v_ver, v_user) THEN RAISE EXCEPTION 'TEST 5 Failed: contributor not found'; END IF;
    IF changed_version_content(v_t, v_ver, gen_random_uuid()) THEN RAISE EXCEPTION 'TEST 5 Failed: stranger counted'; END IF;

    -- TEST 6: a status change is recorded as the lifecycle step and does not count as content
    PERFORM set_config('app.actor_id', gen_random_uuid()::TEXT, TRUE);
    UPDATE catalogue_version SET status = 'APPROVED' WHERE id = v_ver;
    SELECT * INTO v_row FROM audit_event WHERE tenant_id = v_t ORDER BY id DESC LIMIT 1;
    IF v_row.action <> 'version.approve' THEN RAISE EXCEPTION 'TEST 6 Failed: %', v_row.action; END IF;
    IF changed_version_content(v_t, v_ver, v_row.actor_id) THEN RAISE EXCEPTION 'TEST 6 Failed: approval counted as content'; END IF;

    -- TEST 7: deletes keep the old values
    DELETE FROM charge_specification WHERE id = v_charge AND NOT EXISTS (SELECT 1 FROM offering_charge_component WHERE charge_spec_id = v_charge);
    DELETE FROM product_specification WHERE id = gen_random_uuid();
    PERFORM set_config('app.tenant_id', v_t::TEXT, TRUE);
    INSERT INTO currency_master (currency_code, currency_name) VALUES ('XAU', 'Gold test') ON CONFLICT (currency_code) DO UPDATE SET currency_name = 'Gold test 2';
    SELECT * INTO v_row FROM audit_event WHERE tenant_id = v_t ORDER BY id DESC LIMIT 1;
    IF v_row.entity_type <> 'currency' OR v_row.entity_id IS NOT NULL OR v_row.after_json ->> 'currency_code' <> 'XAU' THEN
        RAISE EXCEPTION 'TEST 7 Failed: shared currency change not recorded for the acting operator: %', row_to_json(v_row);
    END IF;

    RAISE NOTICE 'All 022 audit trail tests passed';
END $$;
