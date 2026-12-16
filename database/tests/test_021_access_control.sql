-- Tests for 021_access_control
DO $$
DECLARE
    v_t1 UUID := gen_random_uuid();
    v_t2 UUID := gen_random_uuid();
    v_user UUID;
    v_user2 UUID;
    v_role UUID;
    v_role_t2 UUID;
    v_custom UUID;
    v_count INTEGER;
    v_perms TEXT;
    v_audit BIGINT;
BEGIN
    -- TEST 1: the 17 fixed permissions exist
    SELECT count(*) INTO v_count FROM permission;
    IF v_count <> 17 THEN RAISE EXCEPTION 'TEST 1 Failed: expected 17 permissions, found %', v_count; END IF;

    -- TEST 2: ensure_standard_roles creates the 7 standard roles with the approved permission matrix
    IF ensure_standard_roles(v_t1) <> 7 THEN RAISE EXCEPTION 'TEST 2 Failed: expected 7 roles created'; END IF;
    SELECT string_agg(r.code || ':' || (SELECT count(*) FROM role_permission rp WHERE rp.tenant_id = r.tenant_id AND rp.role_id = r.id), ',' ORDER BY r.code)
      INTO v_perms FROM role r WHERE r.tenant_id = v_t1;
    IF v_perms <> 'approver:4,finance:4,operator_admin:7,pricing_manager:4,product_manager:7,release_manager:5,viewer:3' THEN
        RAISE EXCEPTION 'TEST 2 Failed: unexpected matrix %', v_perms;
    END IF;
    -- separation of duties: the operator admin can neither price nor approve
    IF EXISTS (SELECT 1 FROM role_permission rp JOIN role r ON r.id = rp.role_id
                WHERE r.tenant_id = v_t1 AND r.code = 'operator_admin'
                  AND rp.permission_code IN ('price.edit', 'offering.edit', 'version.approve', 'version.release')) THEN
        RAISE EXCEPTION 'TEST 2 Failed: operator_admin has pricing or approval permissions';
    END IF;

    -- TEST 3: it is idempotent and restores a removed standard permission
    DELETE FROM role_permission WHERE tenant_id = v_t1 AND permission_code = 'audit.read'
       AND role_id = (SELECT id FROM role WHERE tenant_id = v_t1 AND code = 'viewer');
    IF ensure_standard_roles(v_t1) <> 0 THEN RAISE EXCEPTION 'TEST 3 Failed: roles created twice'; END IF;
    IF NOT EXISTS (SELECT 1 FROM role_permission rp JOIN role r ON r.id = rp.role_id
                    WHERE r.tenant_id = v_t1 AND r.code = 'viewer' AND rp.permission_code = 'audit.read') THEN
        RAISE EXCEPTION 'TEST 3 Failed: missing standard permission not restored';
    END IF;

    -- TEST 4: standard roles cannot be deleted, renamed or made custom; custom roles can be deleted
    SELECT id INTO v_role FROM role WHERE tenant_id = v_t1 AND code = 'pricing_manager';
    BEGIN DELETE FROM role WHERE id = v_role; RAISE EXCEPTION 'TEST 4a Failed: standard role deleted';
    EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL; END;
    BEGIN UPDATE role SET code = 'pricing' WHERE id = v_role; RAISE EXCEPTION 'TEST 4b Failed: standard role renamed';
    EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL; END;
    BEGIN UPDATE role SET is_standard = FALSE WHERE id = v_role; RAISE EXCEPTION 'TEST 4c Failed: standard role made custom';
    EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL; END;
    UPDATE role SET name = 'Pricing lead' WHERE id = v_role; -- the display name may change
    INSERT INTO role (tenant_id, code, name) VALUES (v_t1, 'tariff_analyst', 'Tariff analyst') RETURNING id INTO v_custom;
    INSERT INTO role_permission (tenant_id, role_id, permission_code) VALUES (v_t1, v_custom, 'catalogue.read');
    DELETE FROM role WHERE id = v_custom;
    IF EXISTS (SELECT 1 FROM role_permission WHERE role_id = v_custom) THEN RAISE EXCEPTION 'TEST 4d Failed: permissions of a deleted role remain'; END IF;

    -- TEST 5: unknown permission codes and badly formed role codes are rejected
    BEGIN INSERT INTO role_permission (tenant_id, role_id, permission_code) VALUES (v_t1, v_role, 'price.delete_everything');
        RAISE EXCEPTION 'TEST 5a Failed: unknown permission accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN INSERT INTO role (tenant_id, code, name) VALUES (v_t1, 'Bad Code', 'Bad'); RAISE EXCEPTION 'TEST 5b Failed: bad role code accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;

    -- TEST 6: a role's permissions and grants cannot cross operators
    PERFORM ensure_standard_roles(v_t2);
    SELECT id INTO v_role_t2 FROM role WHERE tenant_id = v_t2 AND code = 'viewer';
    BEGIN INSERT INTO role_permission (tenant_id, role_id, permission_code) VALUES (v_t1, v_role_t2, 'price.edit');
        RAISE EXCEPTION 'TEST 6a Failed: cross-tenant role permission accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN INSERT INTO user_role (tenant_id, pending_email, role_id) VALUES (v_t1, 'someone@example.com', v_role_t2);
        RAISE EXCEPTION 'TEST 6b Failed: cross-tenant grant accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;

    -- TEST 7: people are identified by SSO issuer + subject, emails are lower case
    INSERT INTO app_user (idp_issuer, idp_subject, email, display_name)
    VALUES ('https://login.example.com', 'sub-001', 'priya@example.com', 'Priya') RETURNING id INTO v_user;
    BEGIN INSERT INTO app_user (idp_issuer, idp_subject, email) VALUES ('https://login.example.com', 'sub-001', 'other@example.com');
        RAISE EXCEPTION 'TEST 7a Failed: duplicate SSO identity accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN INSERT INTO app_user (idp_issuer, idp_subject, email) VALUES ('https://login.example.com', 'sub-002', 'Mixed@Example.com');
        RAISE EXCEPTION 'TEST 7b Failed: mixed-case email accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO app_user (idp_issuer, idp_subject, email, status) VALUES ('https://login.example.com', 'sub-003', 'x@example.com', 'LOCKED');
        RAISE EXCEPTION 'TEST 7c Failed: unknown status accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;

    -- TEST 8: a grant names exactly one subject (a user, or an email waiting for first sign-in)
    INSERT INTO user_role (tenant_id, user_id, role_id) VALUES (v_t1, v_user, v_role);
    INSERT INTO user_role (tenant_id, pending_email, role_id) VALUES (v_t1, 'newhire@example.com', v_role);
    BEGIN INSERT INTO user_role (tenant_id, user_id, pending_email, role_id) VALUES (v_t1, v_user, 'x@example.com', v_role);
        RAISE EXCEPTION 'TEST 8a Failed: grant with both user and email accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO user_role (tenant_id, role_id) VALUES (v_t1, v_role);
        RAISE EXCEPTION 'TEST 8b Failed: grant without a subject accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO user_role (tenant_id, user_id, role_id) VALUES (v_t1, v_user, v_role);
        RAISE EXCEPTION 'TEST 8c Failed: duplicate grant accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN INSERT INTO user_role (tenant_id, pending_email, role_id) VALUES (v_t1, 'newhire@example.com', v_role);
        RAISE EXCEPTION 'TEST 8d Failed: duplicate pending grant accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN INSERT INTO user_role (tenant_id, user_id, role_id, granted_at, expires_at) VALUES (v_t2, v_user, v_role_t2, NOW(), NOW() - INTERVAL '1 day');
        RAISE EXCEPTION 'TEST 8e Failed: expiry before grant accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    -- the same person may hold roles in another operator
    INSERT INTO user_role (tenant_id, user_id, role_id) VALUES (v_t2, v_user, v_role_t2);

    -- TEST 9: API clients store only a hex SHA-256 hash, unique, and revocation is consistent
    INSERT INTO api_client (tenant_id, name, key_prefix, key_hash, role_id)
    VALUES (v_t1, 'CRM', 'pc_3fa2', repeat('a', 64), v_role);
    BEGIN INSERT INTO api_client (tenant_id, name, key_prefix, key_hash, role_id) VALUES (v_t1, 'Billing', 'pc_9b1c', 'not-a-hash', v_role);
        RAISE EXCEPTION 'TEST 9a Failed: plain key accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO api_client (tenant_id, name, key_prefix, key_hash, role_id) VALUES (v_t2, 'CRM', 'pc_3fa2', repeat('a', 64), v_role_t2);
        RAISE EXCEPTION 'TEST 9b Failed: duplicate key hash accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN UPDATE api_client SET status = 'REVOKED' WHERE tenant_id = v_t1 AND name = 'CRM';
        RAISE EXCEPTION 'TEST 9c Failed: revoked without revoked_at';
    EXCEPTION WHEN check_violation THEN NULL; END;
    UPDATE api_client SET status = 'REVOKED', revoked_at = NOW() WHERE tenant_id = v_t1 AND name = 'CRM';
    BEGIN DELETE FROM role WHERE id = v_role; RAISE EXCEPTION 'TEST 9d Failed: role in use deleted';
    EXCEPTION WHEN SQLSTATE 'AC001' OR foreign_key_violation THEN NULL; END;

    -- TEST 10: sessions store only a hash, expire after they start, and disappear with their user
    INSERT INTO user_session (id_hash, user_id, expires_at) VALUES (repeat('b', 64), v_user, NOW() + INTERVAL '12 hours');
    BEGIN INSERT INTO user_session (id_hash, user_id, expires_at) VALUES ('raw-cookie', v_user, NOW() + INTERVAL '1 hour');
        RAISE EXCEPTION 'TEST 10a Failed: raw session id accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO user_session (id_hash, user_id, expires_at) VALUES (repeat('c', 64), v_user, NOW() - INTERVAL '1 hour');
        RAISE EXCEPTION 'TEST 10b Failed: session expiring before it starts accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;

    -- TEST 11: the audit log is append-only
    INSERT INTO audit_event (tenant_id, actor_type, actor_id, actor_label, action, entity_type, entity_id, after_json)
    VALUES (v_t1, 'USER', v_user, 'priya@example.com', 'price.update', 'offering_rate', gen_random_uuid(), '{"amount": "299.00"}')
    RETURNING id INTO v_audit;
    BEGIN UPDATE audit_event SET actor_label = 'someone else' WHERE id = v_audit; RAISE EXCEPTION 'TEST 11a Failed: audit row updated';
    EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL; END;
    BEGIN DELETE FROM audit_event WHERE id = v_audit; RAISE EXCEPTION 'TEST 11b Failed: audit row deleted';
    EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL; END;
    BEGIN TRUNCATE audit_event; RAISE EXCEPTION 'TEST 11c Failed: audit log truncated';
    EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL; END;
    BEGIN INSERT INTO audit_event (actor_type, actor_label, action) VALUES ('USER', 'x', 'price.update');
        RAISE EXCEPTION 'TEST 11d Failed: non-sign-in event without an operator accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO audit_event (actor_type, actor_id, actor_label, action) VALUES ('USER', v_user, 'priya@example.com', 'auth.signIn');
    BEGIN INSERT INTO audit_event (tenant_id, actor_type, actor_label, action) VALUES (v_t1, 'ROBOT', 'x', 'price.update');
        RAISE EXCEPTION 'TEST 11e Failed: unknown actor type accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;

    -- TEST 12: removing a person removes their sessions and grants, keeps their audit history
    INSERT INTO app_user (idp_issuer, idp_subject, email) VALUES ('https://login.example.com', 'sub-009', 'leaver@example.com') RETURNING id INTO v_user2;
    INSERT INTO user_role (tenant_id, user_id, role_id, granted_by) VALUES (v_t1, v_user2, v_role, v_user);
    INSERT INTO user_session (id_hash, user_id, expires_at) VALUES (repeat('d', 64), v_user2, NOW() + INTERVAL '1 hour');
    DELETE FROM app_user WHERE id = v_user;  -- the granter leaves: granted_by is cleared, the grant stays
    IF (SELECT granted_by FROM user_role WHERE user_id = v_user2) IS NOT NULL THEN RAISE EXCEPTION 'TEST 12a Failed: granted_by not cleared'; END IF;
    IF EXISTS (SELECT 1 FROM user_session WHERE user_id = v_user) OR EXISTS (SELECT 1 FROM user_role WHERE user_id = v_user) THEN
        RAISE EXCEPTION 'TEST 12b Failed: sessions or grants of a removed user remain';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM audit_event WHERE id = v_audit AND actor_label = 'priya@example.com') THEN
        RAISE EXCEPTION 'TEST 12c Failed: audit history lost with the user';
    END IF;

    RAISE NOTICE 'All tests for 021 passed successfully.';
END;
$$;
