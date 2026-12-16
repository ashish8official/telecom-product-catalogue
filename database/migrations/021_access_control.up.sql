-- 021_access_control.up.sql
--
-- WHY: the catalogue had only shared API keys with two levels (admin/reader): no named users, no
-- separation of duties and no record of who changed what. This migration adds the data model for
-- role-based access control approved in docs/access-control.md (phase 1): fixed permission codes,
-- people identified by their single-sign-on identity (never a password), roles per operator made of
-- permissions, role grants per operator, machine API clients stored only as key hashes, sign-in
-- sessions stored only as id hashes, and an append-only audit log. Every operator gets the seven
-- standard roles. Nothing reads these tables yet; sign-in (phase 2) and enforcement (phase 3) follow.
--
-- Approved exceptions to "tenant_id on every table" (AGENTS.md principle 9): `permission` is global
-- reference data like currency_master; `app_user` and `user_session` describe people, not catalogue
-- content. Everything tenant-specific about a person (their roles) is in the tenant-scoped user_role.
--
-- Violations of access-control invariants raise SQLSTATE 'AC001' (HTTP 409).

-- 1. Permissions (global reference data) ---------------------------------------------------------
CREATE TABLE permission (
    code        VARCHAR(64) PRIMARY KEY,
    description VARCHAR(255) NOT NULL,
    category    VARCHAR(32) NOT NULL,
    CONSTRAINT chk_permission_code CHECK (code ~ '^[a-z][a-zA-Z]*(\.[a-zA-Z]+)+$')
);

INSERT INTO permission (code, description, category) VALUES
    ('catalogue.read',      'Read everything in the operator''s catalogue, in the console and the TM Forum APIs', 'catalogue'),
    ('quote.run',           'Run the price simulator and the quote endpoint', 'catalogue'),
    ('catalogue.manage',    'Create catalogues and versions, clone versions, delete drafts', 'catalogue'),
    ('offering.edit',       'Create, edit and delete offerings in drafts, with their charges, services, availability, rules and categories', 'catalogue'),
    ('price.edit',          'Set and remove prices in drafts', 'pricing'),
    ('specialPrice.manage', 'Create, end and delete special prices', 'pricing'),
    ('version.approve',     'Approve a draft version', 'lifecycle'),
    ('version.release',     'Release an approved version', 'lifecycle'),
    ('version.retire',      'Retire a version', 'lifecycle'),
    ('productSpec.manage',  'Manage products, charges and network services', 'reference'),
    ('market.manage',       'Manage markets and currencies', 'reference'),
    ('policy.manage',       'Manage eligibility templates and rules', 'reference'),
    ('finance.manage',      'Manage taxes, GL accounts and their links to charges', 'reference'),
    ('category.manage',     'Manage categories', 'reference'),
    ('audit.read',          'Read the audit log', 'administration'),
    ('user.manage',         'Grant and revoke roles for this operator', 'administration'),
    ('apiClient.manage',    'Create, rotate and revoke API keys for this operator', 'administration');

-- 2. People (global: one identity, roles per operator) ----------------------------------------------
CREATE TABLE app_user (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idp_issuer    VARCHAR(500) NOT NULL,
    idp_subject   VARCHAR(255) NOT NULL,
    email         VARCHAR(320) NOT NULL,
    display_name  VARCHAR(255),
    status        VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ,
    CONSTRAINT uq_app_user_identity UNIQUE (idp_issuer, idp_subject),
    CONSTRAINT chk_app_user_status CHECK (status IN ('ACTIVE', 'DISABLED')),
    CONSTRAINT chk_app_user_email CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$')
);
CREATE INDEX idx_app_user_email ON app_user(email);

-- 3. Roles and their permissions (per operator) ------------------------------------------------------
CREATE TABLE role (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL,
    code        VARCHAR(64) NOT NULL,
    name        VARCHAR(255) NOT NULL,
    description VARCHAR(500),
    is_standard BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_role_code UNIQUE (tenant_id, code),
    CONSTRAINT uq_role_tenant_id UNIQUE (tenant_id, id),
    CONSTRAINT chk_role_code CHECK (code ~ '^[a-z][a-z0-9_]*$')
);
CREATE INDEX idx_role_tenant ON role(tenant_id);

CREATE TABLE role_permission (
    tenant_id       UUID NOT NULL,
    role_id         UUID NOT NULL,
    permission_code VARCHAR(64) NOT NULL,
    CONSTRAINT pk_role_permission PRIMARY KEY (tenant_id, role_id, permission_code),
    CONSTRAINT fk_role_permission_role FOREIGN KEY (tenant_id, role_id) REFERENCES role(tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT fk_role_permission_permission FOREIGN KEY (permission_code) REFERENCES permission(code) ON DELETE RESTRICT
);

-- 4. Role grants (per operator). A grant made by email before the person's first sign-in is
--    "pending" and is linked to their app_user on first login (phase 2).
CREATE TABLE user_role (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL,
    user_id       UUID REFERENCES app_user(id) ON DELETE CASCADE,
    pending_email VARCHAR(320),
    role_id       UUID NOT NULL,
    granted_by    UUID REFERENCES app_user(id) ON DELETE SET NULL,
    granted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at    TIMESTAMPTZ,
    CONSTRAINT fk_user_role_role FOREIGN KEY (tenant_id, role_id) REFERENCES role(tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT chk_user_role_subject CHECK ((user_id IS NULL) <> (pending_email IS NULL)),
    CONSTRAINT chk_user_role_pending_email CHECK (pending_email IS NULL OR (pending_email = lower(pending_email) AND pending_email ~ '^[^@\s]+@[^@\s]+$')),
    CONSTRAINT chk_user_role_expiry CHECK (expires_at IS NULL OR expires_at > granted_at)
);
CREATE UNIQUE INDEX uq_user_role_user ON user_role(tenant_id, user_id, role_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_user_role_pending ON user_role(tenant_id, pending_email, role_id) WHERE pending_email IS NOT NULL;
CREATE INDEX idx_user_role_user ON user_role(user_id);
CREATE INDEX idx_user_role_pending_email ON user_role(pending_email) WHERE pending_email IS NOT NULL;

-- 5. Machine clients. Only a SHA-256 hash of the key is stored; the prefix identifies it in lists.
CREATE TABLE api_client (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL,
    name         VARCHAR(255) NOT NULL,
    key_prefix   VARCHAR(32) NOT NULL,
    key_hash     CHAR(64) NOT NULL,
    role_id      UUID NOT NULL,
    status       VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_by   UUID REFERENCES app_user(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ,
    CONSTRAINT uq_api_client_key_hash UNIQUE (key_hash),
    CONSTRAINT uq_api_client_name UNIQUE (tenant_id, name),
    CONSTRAINT fk_api_client_role FOREIGN KEY (tenant_id, role_id) REFERENCES role(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_api_client_status CHECK (status IN ('ACTIVE', 'REVOKED')),
    CONSTRAINT chk_api_client_key_hash CHECK (key_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT chk_api_client_revoked CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL))
);
CREATE INDEX idx_api_client_tenant ON api_client(tenant_id);

-- 6. Console sign-in sessions. Only a SHA-256 hash of the cookie value is stored.
CREATE TABLE user_session (
    id_hash      CHAR(64) PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL,
    user_agent   VARCHAR(500),
    CONSTRAINT chk_user_session_hash CHECK (id_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT chk_user_session_expiry CHECK (expires_at > created_at)
);
CREATE INDEX idx_user_session_user ON user_session(user_id);
CREATE INDEX idx_user_session_expiry ON user_session(expires_at);

-- 7. Audit log (append-only) -------------------------------------------------------------------------
CREATE TABLE audit_event (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id            UUID,
    occurred_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_type           VARCHAR(16) NOT NULL,
    actor_id             UUID,
    actor_label          VARCHAR(320) NOT NULL,
    action               VARCHAR(100) NOT NULL,
    entity_type          VARCHAR(64),
    entity_id            UUID,
    catalogue_version_id UUID,
    before_json          JSONB,
    after_json           JSONB,
    request_id           VARCHAR(100),
    CONSTRAINT chk_audit_actor_type CHECK (actor_type IN ('USER', 'API_CLIENT', 'SYSTEM')),
    CONSTRAINT chk_audit_action CHECK (action ~ '^[a-z][a-zA-Z]*(\.[a-zA-Z]+)+$'),
    -- Only sign-in events may occur before an operator is chosen.
    CONSTRAINT chk_audit_tenant CHECK (tenant_id IS NOT NULL OR action LIKE 'auth.%')
);
CREATE INDEX idx_audit_tenant_time ON audit_event(tenant_id, occurred_at DESC);
CREATE INDEX idx_audit_version ON audit_event(tenant_id, catalogue_version_id) WHERE catalogue_version_id IS NOT NULL;
CREATE INDEX idx_audit_entity ON audit_event(tenant_id, entity_type, entity_id);
CREATE INDEX idx_audit_actor ON audit_event(actor_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION reject_audit_change()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'The audit log is append-only: % is not allowed', TG_OP USING ERRCODE = 'AC001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_event_append_only
BEFORE UPDATE OR DELETE ON audit_event
FOR EACH ROW EXECUTE FUNCTION reject_audit_change();

CREATE TRIGGER trg_audit_event_no_truncate
BEFORE TRUNCATE ON audit_event
FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();

-- 8. Standard roles ------------------------------------------------------------------------------------
-- Standard roles cannot be deleted or renamed (code); their permissions are kept to the standard.
CREATE OR REPLACE FUNCTION guard_standard_role()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' AND OLD.is_standard THEN
        RAISE EXCEPTION 'Standard role % cannot be deleted', OLD.code USING ERRCODE = 'AC001';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.tenant_id <> OLD.tenant_id THEN
            RAISE EXCEPTION 'Cannot change tenant_id' USING ERRCODE = 'AC001';
        END IF;
        IF OLD.is_standard AND (NEW.code <> OLD.code OR NOT NEW.is_standard) THEN
            RAISE EXCEPTION 'Standard role % cannot be renamed or made custom', OLD.code USING ERRCODE = 'AC001';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_role_guard
BEFORE UPDATE OR DELETE ON role
FOR EACH ROW EXECUTE FUNCTION guard_standard_role();

-- The standard role catalogue (docs/access-control.md §5), in one place.
CREATE OR REPLACE FUNCTION standard_roles()
RETURNS TABLE (code TEXT, name TEXT, description TEXT, permissions TEXT[]) AS $$
    VALUES
        ('viewer', 'Viewer', 'Reads the catalogue and the audit log',
            ARRAY['catalogue.read', 'quote.run', 'audit.read']),
        ('product_manager', 'Product manager', 'Prepares drafts: offerings, charges, rules, products',
            ARRAY['catalogue.read', 'quote.run', 'catalogue.manage', 'offering.edit', 'productSpec.manage', 'policy.manage', 'category.manage']),
        ('pricing_manager', 'Pricing manager', 'Sets prices and special prices',
            ARRAY['catalogue.read', 'quote.run', 'price.edit', 'specialPrice.manage']),
        ('approver', 'Approver', 'Approves draft versions',
            ARRAY['catalogue.read', 'quote.run', 'version.approve', 'audit.read']),
        ('release_manager', 'Release manager', 'Releases and retires versions',
            ARRAY['catalogue.read', 'quote.run', 'version.release', 'version.retire', 'audit.read']),
        ('finance', 'Finance', 'Manages taxes and GL accounts',
            ARRAY['catalogue.read', 'quote.run', 'finance.manage', 'audit.read']),
        ('operator_admin', 'Operator admin', 'Manages users, roles, API keys and markets; does not price or approve',
            ARRAY['catalogue.read', 'quote.run', 'catalogue.manage', 'market.manage', 'audit.read', 'user.manage', 'apiClient.manage'])
$$ LANGUAGE sql IMMUTABLE;

/**
 * Creates any missing standard role (and missing standard permission) for one operator.
 * Idempotent: safe to call for every operator on every deploy or seed.
 * Returns the number of roles created.
 */
CREATE OR REPLACE FUNCTION ensure_standard_roles(p_tenant_id UUID)
RETURNS INTEGER AS $$
DECLARE
    v_created INTEGER;
BEGIN
    INSERT INTO role (tenant_id, code, name, description, is_standard)
    SELECT p_tenant_id, s.code, s.name, s.description, TRUE FROM standard_roles() s
    ON CONFLICT (tenant_id, code) DO NOTHING;
    GET DIAGNOSTICS v_created = ROW_COUNT;

    INSERT INTO role_permission (tenant_id, role_id, permission_code)
    SELECT p_tenant_id, r.id, unnest(s.permissions)
      FROM standard_roles() s
      JOIN role r ON r.tenant_id = p_tenant_id AND r.code = s.code AND r.is_standard
    ON CONFLICT DO NOTHING;

    RETURN v_created;
END;
$$ LANGUAGE plpgsql;

-- Every operator that already has catalogue data gets the standard roles.
DO $$
DECLARE
    v_tenant UUID;
BEGIN
    FOR v_tenant IN
        SELECT tenant_id FROM catalogue
        UNION SELECT tenant_id FROM market_master
        UNION SELECT tenant_id FROM product_specification
    LOOP
        PERFORM ensure_standard_roles(v_tenant);
    END LOOP;
END;
$$;

-- 9. updated_at maintenance (same trigger as migration 018) ---------------------------------------------
CREATE TRIGGER trg_app_user_set_updated_at BEFORE UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_role_set_updated_at BEFORE UPDATE ON role FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_api_client_set_updated_at BEFORE UPDATE ON api_client FOR EACH ROW EXECUTE FUNCTION set_updated_at();
