-- ==============================================================================
-- Demo people for the development "sign in as" screen (AUTH_MODE=dev).
--
-- They use the issuer dev://local, which is only accepted in AUTH_MODE=dev, so they can never sign
-- in through Microsoft Entra ID or in production. Idempotent: existing people and grants are kept.
-- Load on its own (without resetting catalogue data) with:  npm run db:seed -- --file 018_demo_users.sql
-- ==============================================================================

BEGIN;

DO $$
BEGIN
    IF current_database() NOT IN ('catalogue_db', 'catalogue_test', 'catalogue_rollback_scratch') THEN
        RAISE EXCEPTION 'SEED SAFETY GUARD: refusing to seed database %', current_database();
    END IF;
END $$;

-- The standard roles must exist before people can be given them.
SELECT ensure_standard_roles(t)
  FROM unnest(ARRAY['17000000-0000-4000-a000-000000000000',
                    '37000000-0000-4000-a000-000000000000',
                    '27000000-0000-4000-a000-000000000000']::uuid[]) AS t;

INSERT INTO app_user (idp_issuer, idp_subject, email, display_name) VALUES
    ('dev://local', 'demo-admin',     'admin@demo.local',     'Asha Admin'),
    ('dev://local', 'demo-product',   'product@demo.local',   'Priya Product'),
    ('dev://local', 'demo-pricing',   'pricing@demo.local',   'Rahul Pricing'),
    ('dev://local', 'demo-approver',  'approver@demo.local',  'Amina Approver'),
    ('dev://local', 'demo-release',   'release@demo.local',   'Kofi Release'),
    ('dev://local', 'demo-finance',   'finance@demo.local',   'Fatima Finance'),
    ('dev://local', 'demo-viewer',    'viewer@demo.local',    'Vikram Viewer'),
    ('dev://local', 'demo-all-roles', 'everything@demo.local', 'Demo – all roles')
ON CONFLICT (idp_issuer, idp_subject) DO NOTHING;

-- Who has which role where. India Telecom and Africa Telecom get the full team; Northwind gets an
-- admin and a viewer. "Demo – all roles" holds every standard role everywhere, for quick demos.
INSERT INTO user_role (tenant_id, user_id, role_id)
SELECT r.tenant_id, u.id, r.id
  FROM (VALUES
        ('demo-admin',    'operator_admin',  ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000000']),
        ('demo-product',  'product_manager', ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000']),
        ('demo-pricing',  'pricing_manager', ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000']),
        ('demo-approver', 'approver',        ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000']),
        ('demo-release',  'release_manager', ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000']),
        ('demo-finance',  'finance',         ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000']),
        ('demo-viewer',   'viewer',          ARRAY['17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000000'])
       ) AS g(subject, role_code, tenants)
 CROSS JOIN LATERAL unnest(g.tenants::uuid[]) AS t(tenant_id)
  JOIN app_user u ON u.idp_issuer = 'dev://local' AND u.idp_subject = g.subject
  JOIN role r ON r.tenant_id = t.tenant_id AND r.code = g.role_code
ON CONFLICT (tenant_id, user_id, role_id) WHERE user_id IS NOT NULL DO NOTHING;

INSERT INTO user_role (tenant_id, user_id, role_id)
SELECT r.tenant_id, u.id, r.id
  FROM app_user u
  JOIN role r ON r.is_standard
             AND r.tenant_id IN ('17000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000000')
 WHERE u.idp_issuer = 'dev://local' AND u.idp_subject = 'demo-all-roles'
ON CONFLICT (tenant_id, user_id, role_id) WHERE user_id IS NOT NULL DO NOTHING;

COMMIT;
