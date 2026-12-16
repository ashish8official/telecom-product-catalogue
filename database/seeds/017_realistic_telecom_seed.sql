-- ==============================================================================
-- Realistic telecom seed: three independent operators (tenants).
--
--   17000000-0000-4000-a000-000000000000  "Africa Telecom"    12 African countries, IoT + consumer plans
--   37000000-0000-4000-a000-000000000000  "India Telecom"     India and all 22 telecom circles (LSAs)
--   27000000-0000-4000-a000-000000000000  "Northwind Mobile"  one US plan (isolation demo)
--
-- Fixed tenant IDs make the seed idempotent: each run deletes and recreates only these tenants.
-- Requires migrations up to 020.
-- ==============================================================================

BEGIN;

-- 0. Safety guard + clean-up ---------------------------------------------------------------------
DO $$
DECLARE
    v_tenant UUID;
BEGIN
    IF current_database() NOT IN ('catalogue_db', 'catalogue_test', 'catalogue_rollback_scratch') THEN
        RAISE EXCEPTION 'SEED SAFETY GUARD: refusing to seed database % (expected catalogue_db or catalogue_test)', current_database();
    END IF;

    FOREACH v_tenant IN ARRAY ARRAY[
        '17000000-0000-4000-a000-000000000000'::uuid,
        '27000000-0000-4000-a000-000000000000'::uuid,
        '37000000-0000-4000-a000-000000000000'::uuid]
    LOOP
        DELETE FROM price_override WHERE tenant_id = v_tenant;
        -- Deleting the catalogue cascades through its versions, including RELEASED content
        -- (the immutability guards allow whole-catalogue removal; see migration 019).
        DELETE FROM catalogue WHERE tenant_id = v_tenant;
        DELETE FROM journal_mapping WHERE tenant_id = v_tenant;
        DELETE FROM journal_configuration WHERE tenant_id = v_tenant;
        DELETE FROM tax_mapping WHERE tenant_id = v_tenant;
        DELETE FROM tax_configuration WHERE tenant_id = v_tenant;
        DELETE FROM policy_rule WHERE tenant_id = v_tenant;
        DELETE FROM policy_schema WHERE tenant_id = v_tenant;
        UPDATE offering_category SET parent_category_id = NULL WHERE tenant_id = v_tenant;
        DELETE FROM offering_category WHERE tenant_id = v_tenant;
        DELETE FROM charge_specification WHERE tenant_id = v_tenant;
        DELETE FROM service_specification WHERE tenant_id = v_tenant;
        DELETE FROM product_specification WHERE tenant_id = v_tenant;
        UPDATE market_master SET parent_market_id = NULL WHERE tenant_id = v_tenant;
        DELETE FROM market_master WHERE tenant_id = v_tenant;
    END LOOP;
END $$;

-- 1. Currencies (global, ISO 4217) -----------------------------------------------------------------
INSERT INTO currency_master (currency_code, currency_name) VALUES
    ('INR', 'Indian Rupee'),
    ('NGN', 'Nigerian Naira'),
    ('KES', 'Kenyan Shilling'),
    ('ZAR', 'South African Rand'),
    ('GHS', 'Ghanaian Cedi'),
    ('UGX', 'Ugandan Shilling'),
    ('TZS', 'Tanzanian Shilling'),
    ('RWF', 'Rwandan Franc'),
    ('ZMW', 'Zambian Kwacha'),
    ('EGP', 'Egyptian Pound'),
    ('XOF', 'West African CFA Franc'),
    ('XAF', 'Central African CFA Franc'),
    ('CDF', 'Congolese Franc'),
    ('USD', 'US Dollar')
ON CONFLICT (currency_code) DO NOTHING;


-- ##############################################################################################
-- TENANT 1: AFRICA TELECOM  (17000000-…)
-- ##############################################################################################

-- Markets: Africa (grouping only) › 12 countries; Lagos and Nairobi as cities.
INSERT INTO market_master (id, tenant_id, market_code, market_name, market_type, is_pricing_market, timezone, default_currency_code) VALUES
    ('17000000-0000-4000-a000-000000000002', '17000000-0000-4000-a000-000000000000', 'AFR',     'Africa',                           'GROUP',   FALSE, NULL,                  NULL),
    ('17000000-0000-4000-a000-000000000003', '17000000-0000-4000-a000-000000000000', 'NGA',     'Nigeria',                          'COUNTRY', TRUE,  'Africa/Lagos',        'NGN'),
    ('17000000-0000-4000-a000-000000000004', '17000000-0000-4000-a000-000000000000', 'LAGOS',   'Lagos',                            'CITY',    TRUE,  'Africa/Lagos',        'NGN'),
    ('17000000-0000-4000-a000-000000000005', '17000000-0000-4000-a000-000000000000', 'KEN',     'Kenya',                            'COUNTRY', TRUE,  'Africa/Nairobi',      'KES'),
    ('17000000-0000-4000-a000-000000000006', '17000000-0000-4000-a000-000000000000', 'ZAF',     'South Africa',                     'COUNTRY', TRUE,  'Africa/Johannesburg', 'ZAR'),
    ('17000000-0000-4000-a000-000000000101', '17000000-0000-4000-a000-000000000000', 'GHA',     'Ghana',                            'COUNTRY', TRUE,  'Africa/Accra',        'GHS'),
    ('17000000-0000-4000-a000-000000000102', '17000000-0000-4000-a000-000000000000', 'UGA',     'Uganda',                           'COUNTRY', TRUE,  'Africa/Kampala',      'UGX'),
    ('17000000-0000-4000-a000-000000000103', '17000000-0000-4000-a000-000000000000', 'TZA',     'Tanzania',                         'COUNTRY', TRUE,  'Africa/Dar_es_Salaam', 'TZS'),
    ('17000000-0000-4000-a000-000000000104', '17000000-0000-4000-a000-000000000000', 'RWA',     'Rwanda',                           'COUNTRY', TRUE,  'Africa/Kigali',       'RWF'),
    ('17000000-0000-4000-a000-000000000105', '17000000-0000-4000-a000-000000000000', 'ZMB',     'Zambia',                           'COUNTRY', TRUE,  'Africa/Lusaka',       'ZMW'),
    ('17000000-0000-4000-a000-000000000106', '17000000-0000-4000-a000-000000000000', 'EGY',     'Egypt',                            'COUNTRY', TRUE,  'Africa/Cairo',        'EGP'),
    ('17000000-0000-4000-a000-000000000107', '17000000-0000-4000-a000-000000000000', 'CIV',     'Côte d''Ivoire',                   'COUNTRY', TRUE,  'Africa/Abidjan',      'XOF'),
    ('17000000-0000-4000-a000-000000000108', '17000000-0000-4000-a000-000000000000', 'CMR',     'Cameroon',                         'COUNTRY', TRUE,  'Africa/Douala',       'XAF'),
    ('17000000-0000-4000-a000-000000000109', '17000000-0000-4000-a000-000000000000', 'COD',     'DR Congo',                         'COUNTRY', TRUE,  'Africa/Kinshasa',     'CDF'),
    ('17000000-0000-4000-a000-000000000110', '17000000-0000-4000-a000-000000000000', 'NAIROBI', 'Nairobi',                          'CITY',    TRUE,  'Africa/Nairobi',      'KES');

UPDATE market_master SET parent_market_id = '17000000-0000-4000-a000-000000000002'
 WHERE tenant_id = '17000000-0000-4000-a000-000000000000' AND market_type = 'COUNTRY';
UPDATE market_master SET parent_market_id = '17000000-0000-4000-a000-000000000003' WHERE id = '17000000-0000-4000-a000-000000000004';
UPDATE market_master SET parent_market_id = '17000000-0000-4000-a000-000000000005' WHERE id = '17000000-0000-4000-a000-000000000110';

-- Product, service and charge specifications
INSERT INTO product_specification (id, tenant_id, spec_code, spec_name) VALUES
    ('17000000-0000-4000-a000-000000000010', '17000000-0000-4000-a000-000000000000', 'M2M_CONNECTIVITY', 'M2M IoT Connectivity'),
    ('17000000-0000-4000-a000-000000000011', '17000000-0000-4000-a000-000000000000', 'VOICE_PLANS',      'Consumer Voice Plans');

INSERT INTO service_specification (id, tenant_id, spec_code, spec_name, characteristics) VALUES
    ('17000000-0000-4000-a000-000000000030', '17000000-0000-4000-a000-000000000000', 'SVC_M2M_DATA',  'M2M Data Bearer', '{"apn": "iot.africatel", "maxThroughputKbps": 256}'),
    ('17000000-0000-4000-a000-000000000031', '17000000-0000-4000-a000-000000000000', 'SVC_STATIC_IP', 'Static IPv4 Address', '{"ipVersion": "v4"}'),
    ('17000000-0000-4000-a000-000000000032', '17000000-0000-4000-a000-000000000000', 'SVC_VOICE',     'Circuit-switched Voice', NULL);

INSERT INTO charge_specification (id, tenant_id, charge_code, charge_name, charge_priority, stacking_rule, calculation_type, charge_type, charge_period) VALUES
    ('17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000000', 'RC_M2M_MONTHLY', 'M2M Monthly Recurring',  10, 'ADDITIVE', 'FLAT',       'RECURRING', 'MONTH'),
    ('17000000-0000-4000-a000-000000000028', '17000000-0000-4000-a000-000000000000', 'DISC_LAUNCH',    'Launch Discount',        15, 'ADDITIVE', 'PERCENTAGE', 'RECURRING', 'MONTH'),
    ('17000000-0000-4000-a000-000000000025', '17000000-0000-4000-a000-000000000000', 'OT_ACTIVATION',  'SIM Activation Fee',     20, 'ADDITIVE', 'FLAT',       'ONE_TIME',  NULL),
    ('17000000-0000-4000-a000-000000000026', '17000000-0000-4000-a000-000000000000', 'RC_STATIC_IP',   'Static IP Monthly',      10, 'ADDITIVE', 'FLAT',       'RECURRING', 'MONTH'),
    ('17000000-0000-4000-a000-000000000027', '17000000-0000-4000-a000-000000000000', 'RC_VOICE_30D',   'Voice 30-Day Bundle',    10, 'ADDITIVE', 'FLAT',       'RECURRING', 'MONTH');

-- Catalogue and v1 (built as DRAFT, released at the end)
INSERT INTO catalogue (id, tenant_id, name, description) VALUES
    ('17000000-0000-4000-a000-000000000007', '17000000-0000-4000-a000-000000000000', 'Africa Telecom Catalogue', 'IoT and consumer plans across 12 African markets');

INSERT INTO catalogue_version (id, tenant_id, catalogue_id, version, status, valid_from) VALUES
    ('17000000-0000-4000-a000-000000000008', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000007', 'v1', 'DRAFT', NOW() - INTERVAL '30 days');

INSERT INTO product_offering (id, tenant_id, catalogue_version_id, product_specification_id, offering_code, offering_name, offering_type, service_type) VALUES
    ('17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000008', '17000000-0000-4000-a000-000000000010', 'M2M_BASE',      'M2M Basic Plan',       'BASE',       'POSTPAID'),
    ('17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000008', '17000000-0000-4000-a000-000000000010', 'M2M_PREMIUM',   'M2M Premium Plan',     'BASE',       'POSTPAID'),
    ('17000000-0000-4000-a000-000000000013', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000008', '17000000-0000-4000-a000-000000000010', 'M2M_STATIC_IP', 'Static IP Add-on',     'ADDON',      'POSTPAID'),
    ('17000000-0000-4000-a000-000000000014', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000008', '17000000-0000-4000-a000-000000000011', 'VOICE_PREPAID', 'Prepaid Voice 30-Day', 'STANDALONE', 'PREPAID');

INSERT INTO offering_service_component (tenant_id, offering_id, service_spec_id, mandatory_flag, min_qty, max_qty) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000030', TRUE, 1, 1),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000030', TRUE, 1, 1),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000013', '17000000-0000-4000-a000-000000000031', TRUE, 1, 4),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000014', '17000000-0000-4000-a000-000000000032', TRUE, 1, 1);

-- M2M_BASE and M2M_PREMIUM share RC_M2M_MONTHLY but are priced independently (migration 017).
INSERT INTO offering_charge_component (tenant_id, offering_id, charge_spec_id) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000015'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000025'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000015'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000028'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000013', '17000000-0000-4000-a000-000000000026'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000014', '17000000-0000-4000-a000-000000000027');

-- Rates with fixed ids (referenced by tests and examples). Cities have no rates of their own and
-- inherit their country's through the market hierarchy.
INSERT INTO offering_rate (id, tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount) VALUES
    ('17000000-0000-4000-a000-000000000017', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000003', 'NGN', 1299.00),
    ('17000000-0000-4000-a000-000000000018', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000005', 'KES',  499.00),
    ('17000000-0000-4000-a000-000000000019', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000006', 'ZAR',  299.00),
    ('17000000-0000-4000-a000-000000000041', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000025', '17000000-0000-4000-a000-000000000003', 'NGN',  500.00),
    ('17000000-0000-4000-a000-000000000045', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000003', 'NGN', 2499.00),
    ('17000000-0000-4000-a000-000000000046', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000028', '17000000-0000-4000-a000-000000000003', 'NGN',  -10.00);

-- Remaining country prices, by market code (charge, offering code, market code, amount)
INSERT INTO offering_rate (tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount)
SELECT '17000000-0000-4000-a000-000000000000', po.id, cs.id, m.id, m.default_currency_code, v.amount
  FROM (VALUES
        -- M2M Basic: monthly fee in every country
        ('M2M_BASE', 'RC_M2M_MONTHLY', 'GHA', 15.00), ('M2M_BASE', 'RC_M2M_MONTHLY', 'UGA', 5000.00),
        ('M2M_BASE', 'RC_M2M_MONTHLY', 'TZA', 3000.00), ('M2M_BASE', 'RC_M2M_MONTHLY', 'RWA', 1500.00),
        ('M2M_BASE', 'RC_M2M_MONTHLY', 'ZMB', 30.00), ('M2M_BASE', 'RC_M2M_MONTHLY', 'EGY', 60.00),
        ('M2M_BASE', 'RC_M2M_MONTHLY', 'CIV', 1000.00), ('M2M_BASE', 'RC_M2M_MONTHLY', 'CMR', 1000.00),
        ('M2M_BASE', 'RC_M2M_MONTHLY', 'COD', 3500.00),
        -- M2M Basic: activation fee
        ('M2M_BASE', 'OT_ACTIVATION', 'KEN', 100.00), ('M2M_BASE', 'OT_ACTIVATION', 'ZAF', 49.00),
        ('M2M_BASE', 'OT_ACTIVATION', 'GHA', 10.00), ('M2M_BASE', 'OT_ACTIVATION', 'UGA', 2000.00),
        ('M2M_BASE', 'OT_ACTIVATION', 'TZA', 1000.00), ('M2M_BASE', 'OT_ACTIVATION', 'RWA', 500.00),
        ('M2M_BASE', 'OT_ACTIVATION', 'ZMB', 10.00), ('M2M_BASE', 'OT_ACTIVATION', 'EGY', 25.00),
        ('M2M_BASE', 'OT_ACTIVATION', 'CIV', 500.00), ('M2M_BASE', 'OT_ACTIVATION', 'CMR', 500.00),
        ('M2M_BASE', 'OT_ACTIVATION', 'COD', 1500.00),
        -- M2M Premium: larger markets only; the launch discount runs in Nigeria
        ('M2M_PREMIUM', 'RC_M2M_MONTHLY', 'KEN', 999.00), ('M2M_PREMIUM', 'RC_M2M_MONTHLY', 'ZAF', 599.00),
        ('M2M_PREMIUM', 'RC_M2M_MONTHLY', 'EGY', 120.00), ('M2M_PREMIUM', 'RC_M2M_MONTHLY', 'GHA', 30.00),
        ('M2M_PREMIUM', 'DISC_LAUNCH', 'KEN', 0.00), ('M2M_PREMIUM', 'DISC_LAUNCH', 'ZAF', 0.00),
        ('M2M_PREMIUM', 'DISC_LAUNCH', 'EGY', 0.00), ('M2M_PREMIUM', 'DISC_LAUNCH', 'GHA', 0.00),
        -- Static IP add-on
        ('M2M_STATIC_IP', 'RC_STATIC_IP', 'NGA', 350.00), ('M2M_STATIC_IP', 'RC_STATIC_IP', 'KEN', 150.00),
        ('M2M_STATIC_IP', 'RC_STATIC_IP', 'GHA', 5.00), ('M2M_STATIC_IP', 'RC_STATIC_IP', 'EGY', 20.00),
        -- Prepaid voice in every country
        ('VOICE_PREPAID', 'RC_VOICE_30D', 'NGA', 1000.00), ('VOICE_PREPAID', 'RC_VOICE_30D', 'KEN', 300.00),
        ('VOICE_PREPAID', 'RC_VOICE_30D', 'ZAF', 99.00), ('VOICE_PREPAID', 'RC_VOICE_30D', 'GHA', 50.00),
        ('VOICE_PREPAID', 'RC_VOICE_30D', 'UGA', 20000.00), ('VOICE_PREPAID', 'RC_VOICE_30D', 'TZA', 15000.00),
        ('VOICE_PREPAID', 'RC_VOICE_30D', 'RWA', 5000.00), ('VOICE_PREPAID', 'RC_VOICE_30D', 'ZMB', 100.00),
        ('VOICE_PREPAID', 'RC_VOICE_30D', 'EGY', 150.00), ('VOICE_PREPAID', 'RC_VOICE_30D', 'CIV', 3000.00),
        ('VOICE_PREPAID', 'RC_VOICE_30D', 'CMR', 3000.00), ('VOICE_PREPAID', 'RC_VOICE_30D', 'COD', 10000.00)
       ) AS v(offering_code, charge_code, market_code, amount)
  JOIN product_offering po ON po.tenant_id = '17000000-0000-4000-a000-000000000000'
                          AND po.catalogue_version_id = '17000000-0000-4000-a000-000000000008' AND po.offering_code = v.offering_code
  JOIN charge_specification cs ON cs.tenant_id = po.tenant_id AND cs.charge_code = v.charge_code
  JOIN market_master m ON m.tenant_id = po.tenant_id AND m.market_code = v.market_code;

-- Market restriction: Static IP is not sold in South Africa
INSERT INTO offering_market_mapping (tenant_id, offering_id, market_id, restriction) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000013', '17000000-0000-4000-a000-000000000006', 'EXCLUDE');

-- Relationships
INSERT INTO offering_relationship (tenant_id, source_offering_id, target_offering_id, relationship_type) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000013', '17000000-0000-4000-a000-000000000012', 'REQUIRES'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000024', 'UPGRADE');

-- Policy: M2M plans are for business accounts
INSERT INTO policy_schema (id, tenant_id, schema_name, version, schema_json) VALUES
    ('17000000-0000-4000-a000-000000000020', '17000000-0000-4000-a000-000000000000', 'B2B_ELIGIBILITY', '1.0',
     '{"type": "object", "properties": {"account_category": {"type": "string", "enum": ["CORPORATE", "SME", "CONSUMER"]}}, "required": ["account_category"], "additionalProperties": false}');

INSERT INTO policy_rule (id, tenant_id, schema_id, rule_json) VALUES
    ('17000000-0000-4000-a000-000000000021', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000020', '{"account_category": "CORPORATE"}');

INSERT INTO policy_mapping (tenant_id, product_offering_id, policy_rule_id) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000021'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000021');

-- Categories (presentation only)
INSERT INTO offering_category (id, tenant_id, name) VALUES
    ('17000000-0000-4000-a000-000000000060', '17000000-0000-4000-a000-000000000000', 'IoT & M2M'),
    ('17000000-0000-4000-a000-000000000061', '17000000-0000-4000-a000-000000000000', 'Consumer');
INSERT INTO offering_category (id, tenant_id, name, parent_category_id) VALUES
    ('17000000-0000-4000-a000-000000000062', '17000000-0000-4000-a000-000000000000', 'Add-ons', '17000000-0000-4000-a000-000000000060');

INSERT INTO offering_category_mapping (tenant_id, product_offering_id, category_id) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000012', '17000000-0000-4000-a000-000000000060'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000024', '17000000-0000-4000-a000-000000000060'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000013', '17000000-0000-4000-a000-000000000062'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000014', '17000000-0000-4000-a000-000000000061');

-- Tax: the standard VAT rate of each country; cities inherit their country's through the hierarchy.
INSERT INTO tax_configuration (id, tenant_id, tax_name, tax_rate, market_master_id) VALUES
    ('17000000-0000-4000-a000-000000000022', '17000000-0000-4000-a000-000000000000', 'Nigeria VAT',       7.50, '17000000-0000-4000-a000-000000000003'),
    ('17000000-0000-4000-a000-000000000071', '17000000-0000-4000-a000-000000000000', 'Kenya VAT',        16.00, '17000000-0000-4000-a000-000000000005'),
    ('17000000-0000-4000-a000-000000000072', '17000000-0000-4000-a000-000000000000', 'South Africa VAT', 15.00, '17000000-0000-4000-a000-000000000006');

INSERT INTO tax_configuration (tenant_id, tax_name, tax_rate, market_master_id)
SELECT '17000000-0000-4000-a000-000000000000', v.tax_name, v.rate, m.id
  FROM (VALUES ('GHA', 'Ghana VAT', 15.00), ('UGA', 'Uganda VAT', 18.00), ('TZA', 'Tanzania VAT', 18.00),
               ('RWA', 'Rwanda VAT', 18.00), ('ZMB', 'Zambia VAT', 16.00), ('EGY', 'Egypt VAT', 14.00),
               ('CIV', 'Côte d''Ivoire VAT', 18.00), ('CMR', 'Cameroon VAT', 19.25), ('COD', 'DR Congo VAT', 16.00)
       ) AS v(market_code, tax_name, rate)
  JOIN market_master m ON m.tenant_id = '17000000-0000-4000-a000-000000000000' AND m.market_code = v.market_code;

INSERT INTO tax_mapping (tenant_id, charge_specification_id, tax_configuration_id)
SELECT c.tenant_id, c.id, tc.id
  FROM charge_specification c JOIN tax_configuration tc ON tc.tenant_id = c.tenant_id
 WHERE c.tenant_id = '17000000-0000-4000-a000-000000000000';

-- Journal (GL)
INSERT INTO journal_configuration (id, tenant_id, gl_code, gl_description) VALUES
    ('17000000-0000-4000-a000-000000000023', '17000000-0000-4000-a000-000000000000', '4000-REV-M2M',        'M2M Revenue'),
    ('17000000-0000-4000-a000-000000000073', '17000000-0000-4000-a000-000000000000', '4100-REV-VOICE',      'Voice Revenue'),
    ('17000000-0000-4000-a000-000000000074', '17000000-0000-4000-a000-000000000000', '4200-REV-ACTIVATION', 'Activation Revenue'),
    ('17000000-0000-4000-a000-000000000075', '17000000-0000-4000-a000-000000000000', '4900-CONTRA-DISC',    'Discounts (contra revenue)');

INSERT INTO journal_mapping (tenant_id, charge_specification_id, journal_configuration_id) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000023'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000026', '17000000-0000-4000-a000-000000000023'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000027', '17000000-0000-4000-a000-000000000073'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000025', '17000000-0000-4000-a000-000000000074'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000028', '17000000-0000-4000-a000-000000000075');

-- Release v1 through the normal lifecycle (the status trigger enforces DRAFT → APPROVED → RELEASED)
UPDATE catalogue_version SET status = 'APPROVED' WHERE id = '17000000-0000-4000-a000-000000000008';
UPDATE catalogue_version SET status = 'RELEASED' WHERE id = '17000000-0000-4000-a000-000000000008';

-- Special prices on the released Nigeria rate (they never change offering_rate)
INSERT INTO price_override (tenant_id, offering_rate_id, scope_type, scope_reference_id, override_amount, effective_from) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000017', 'SUBSCRIBER', 'SUB-NGA-001', 999.00,  NOW() - INTERVAL '10 days'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000017', 'ACCOUNT',    'ACC-CORP-01', 1150.00, NOW() - INTERVAL '10 days'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000017', 'MARKET',     '17000000-0000-4000-a000-000000000004', 1199.00, NOW() - INTERVAL '10 days');

-- v2: a DRAFT in progress (Basic plan re-priced, a new plan added)
INSERT INTO catalogue_version (id, tenant_id, catalogue_id, version, status) VALUES
    ('17000000-0000-4000-a000-000000000009', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000007', 'v2', 'DRAFT');

INSERT INTO product_offering (id, tenant_id, catalogue_version_id, product_specification_id, offering_code, offering_name, offering_type, service_type) VALUES
    ('17000000-0000-4000-a000-000000000080', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000009', '17000000-0000-4000-a000-000000000010', 'M2M_BASE',      'M2M Basic Plan',     'BASE', 'POSTPAID'),
    ('17000000-0000-4000-a000-000000000081', '17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000009', '17000000-0000-4000-a000-000000000010', 'M2M_UNLIMITED', 'M2M Unlimited Plan', 'BASE', 'POSTPAID');

INSERT INTO offering_charge_component (tenant_id, offering_id, charge_spec_id) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000080', '17000000-0000-4000-a000-000000000015'),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000081', '17000000-0000-4000-a000-000000000015');

INSERT INTO offering_rate (tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount) VALUES
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000080', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000003', 'NGN', 1399.00),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000080', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000005', 'KES',  549.00),
    ('17000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000081', '17000000-0000-4000-a000-000000000015', '17000000-0000-4000-a000-000000000003', 'NGN', 3999.00);


-- ##############################################################################################
-- TENANT 2: INDIA TELECOM  (37000000-…)
-- India › circle category (Metro / A / B / C, TRAI classification) › 22 telecom circles (LSAs).
-- National prices are set on India and inherited by every circle; circles override where needed.
-- ##############################################################################################

INSERT INTO market_master (id, tenant_id, market_code, market_name, market_type, is_pricing_market, timezone, default_currency_code) VALUES
    ('37000000-0000-4000-a000-000000000001', '37000000-0000-4000-a000-000000000000', 'IN',     'India',              'COUNTRY', TRUE,  'Asia/Kolkata', 'INR'),
    ('37000000-0000-4000-a000-000000000002', '37000000-0000-4000-a000-000000000000', 'METRO',  'Metro circles',      'GROUP',   FALSE, 'Asia/Kolkata', 'INR'),
    ('37000000-0000-4000-a000-000000000003', '37000000-0000-4000-a000-000000000000', 'CAT_A',  'Category A circles', 'GROUP',   FALSE, 'Asia/Kolkata', 'INR'),
    ('37000000-0000-4000-a000-000000000004', '37000000-0000-4000-a000-000000000000', 'CAT_B',  'Category B circles', 'GROUP',   FALSE, 'Asia/Kolkata', 'INR'),
    ('37000000-0000-4000-a000-000000000005', '37000000-0000-4000-a000-000000000000', 'CAT_C',  'Category C circles', 'GROUP',   FALSE, 'Asia/Kolkata', 'INR');

UPDATE market_master SET parent_market_id = '37000000-0000-4000-a000-000000000001'
 WHERE tenant_id = '37000000-0000-4000-a000-000000000000' AND market_type = 'GROUP';

-- The 22 licensed service areas (telecom circles)
INSERT INTO market_master (id, tenant_id, market_code, market_name, market_type, is_pricing_market, timezone, default_currency_code, parent_market_id)
SELECT v.id::uuid, '37000000-0000-4000-a000-000000000000', v.code, v.name, 'REGION', TRUE, 'Asia/Kolkata', 'INR', g.id
  FROM (VALUES
        ('37000000-0000-4000-a000-000000000011', 'DL', 'Delhi',                 'METRO'),
        ('37000000-0000-4000-a000-000000000012', 'MB', 'Mumbai',                'METRO'),
        ('37000000-0000-4000-a000-000000000013', 'KO', 'Kolkata',               'METRO'),
        ('37000000-0000-4000-a000-000000000014', 'AP', 'Andhra Pradesh',        'CAT_A'),
        ('37000000-0000-4000-a000-000000000015', 'GJ', 'Gujarat',               'CAT_A'),
        ('37000000-0000-4000-a000-000000000016', 'KA', 'Karnataka',             'CAT_A'),
        ('37000000-0000-4000-a000-000000000017', 'MH', 'Maharashtra & Goa',     'CAT_A'),
        ('37000000-0000-4000-a000-000000000018', 'TN', 'Tamil Nadu',            'CAT_A'),
        ('37000000-0000-4000-a000-000000000019', 'HR', 'Haryana',               'CAT_B'),
        ('37000000-0000-4000-a000-000000000020', 'KL', 'Kerala',                'CAT_B'),
        ('37000000-0000-4000-a000-000000000021', 'MP', 'Madhya Pradesh',        'CAT_B'),
        ('37000000-0000-4000-a000-000000000022', 'PB', 'Punjab',                'CAT_B'),
        ('37000000-0000-4000-a000-000000000023', 'RJ', 'Rajasthan',             'CAT_B'),
        ('37000000-0000-4000-a000-000000000024', 'UE', 'Uttar Pradesh (East)',  'CAT_B'),
        ('37000000-0000-4000-a000-000000000025', 'UW', 'Uttar Pradesh (West)',  'CAT_B'),
        ('37000000-0000-4000-a000-000000000026', 'WB', 'West Bengal',           'CAT_B'),
        ('37000000-0000-4000-a000-000000000027', 'AS', 'Assam',                 'CAT_C'),
        ('37000000-0000-4000-a000-000000000028', 'BR', 'Bihar & Jharkhand',     'CAT_C'),
        ('37000000-0000-4000-a000-000000000029', 'HP', 'Himachal Pradesh',      'CAT_C'),
        ('37000000-0000-4000-a000-000000000030', 'JK', 'Jammu & Kashmir',       'CAT_C'),
        ('37000000-0000-4000-a000-000000000031', 'NE', 'North East',            'CAT_C'),
        ('37000000-0000-4000-a000-000000000032', 'OR', 'Odisha',                'CAT_C')
       ) AS v(id, code, name, grp)
  JOIN market_master g ON g.tenant_id = '37000000-0000-4000-a000-000000000000' AND g.market_code = v.grp;

-- Products, network services, charges
INSERT INTO product_specification (id, tenant_id, spec_code, spec_name) VALUES
    ('37000000-0000-4000-a000-000000000040', '37000000-0000-4000-a000-000000000000', 'PREPAID_MOBILITY',  'Prepaid Mobility'),
    ('37000000-0000-4000-a000-000000000041', '37000000-0000-4000-a000-000000000000', 'POSTPAID_MOBILITY', 'Postpaid Mobility'),
    ('37000000-0000-4000-a000-000000000042', '37000000-0000-4000-a000-000000000000', 'DATA_ADDONS',       'Data Add-ons'),
    ('37000000-0000-4000-a000-000000000043', '37000000-0000-4000-a000-000000000000', 'INTL_ROAMING',      'International Roaming');

INSERT INTO service_specification (id, tenant_id, spec_code, spec_name, characteristics) VALUES
    ('37000000-0000-4000-a000-000000000044', '37000000-0000-4000-a000-000000000000', 'SVC_VOLTE',   'Voice over LTE',       '{"codec": "EVS"}'),
    ('37000000-0000-4000-a000-000000000045', '37000000-0000-4000-a000-000000000000', 'SVC_5G_DATA', '5G Data Bearer',       '{"apn": "internet", "network": "5G SA"}'),
    ('37000000-0000-4000-a000-000000000046', '37000000-0000-4000-a000-000000000000', 'SVC_SMS',     'SMS',                  NULL),
    ('37000000-0000-4000-a000-000000000047', '37000000-0000-4000-a000-000000000000', 'SVC_IR',      'International Roaming', '{"zones": "World"}');

INSERT INTO charge_specification (id, tenant_id, charge_code, charge_name, charge_priority, stacking_rule, calculation_type, charge_type, charge_period) VALUES
    ('37000000-0000-4000-a000-000000000050', '37000000-0000-4000-a000-000000000000', 'RC_PREPAID_28D',     'Prepaid pack (28 days)',     10, 'ADDITIVE', 'FLAT',       'RECURRING', 'MONTH'),
    ('37000000-0000-4000-a000-000000000051', '37000000-0000-4000-a000-000000000000', 'RC_PREPAID_84D',     'Prepaid pack (84 days)',     10, 'ADDITIVE', 'FLAT',       'RECURRING', 'QUARTER'),
    ('37000000-0000-4000-a000-000000000052', '37000000-0000-4000-a000-000000000000', 'RC_POSTPAID_RENTAL', 'Monthly rental',             10, 'ADDITIVE', 'FLAT',       'RECURRING', 'MONTH'),
    ('37000000-0000-4000-a000-000000000053', '37000000-0000-4000-a000-000000000000', 'DISC_FAMILY',        'Family plan discount',       15, 'ADDITIVE', 'PERCENTAGE', 'RECURRING', 'MONTH'),
    ('37000000-0000-4000-a000-000000000054', '37000000-0000-4000-a000-000000000000', 'OT_SIM_ACTIVATION',  'SIM activation',             20, 'ADDITIVE', 'FLAT',       'ONE_TIME',  NULL),
    ('37000000-0000-4000-a000-000000000055', '37000000-0000-4000-a000-000000000000', 'OT_DATA_BOOSTER',    'Data booster (10 GB)',       10, 'ADDITIVE', 'FLAT',       'ONE_TIME',  NULL),
    ('37000000-0000-4000-a000-000000000056', '37000000-0000-4000-a000-000000000000', 'OT_IR_PACK',         'International roaming pack', 10, 'ADDITIVE', 'FLAT',       'ONE_TIME',  NULL);

-- Catalogue and v1
INSERT INTO catalogue (id, tenant_id, name, description) VALUES
    ('37000000-0000-4000-a000-000000000060', '37000000-0000-4000-a000-000000000000', 'India Mobility Catalogue', 'Prepaid, postpaid and add-ons across all 22 telecom circles');

INSERT INTO catalogue_version (id, tenant_id, catalogue_id, version, status, valid_from) VALUES
    ('37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000060', 'v1', 'DRAFT', NOW() - INTERVAL '60 days');

INSERT INTO product_offering (id, tenant_id, catalogue_version_id, product_specification_id, offering_code, offering_name, offering_type, service_type) VALUES
    ('37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000040', 'PREPAID_299',     'Unlimited 1.5 GB/day · 28 days',   'STANDALONE', 'PREPAID'),
    ('37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000040', 'PREPAID_719',     'Unlimited 1.5 GB/day · 84 days',   'STANDALONE', 'PREPAID'),
    ('37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000041', 'POSTPAID_449',    'Postpaid 449',                     'BASE',       'POSTPAID'),
    ('37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000041', 'POSTPAID_FAMILY', 'Family 999 (up to 4 connections)', 'BUNDLE',     'POSTPAID'),
    ('37000000-0000-4000-a000-000000000074', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000042', 'DATA_BOOSTER_10', 'Data booster 10 GB',               'ADDON',      'PREPAID'),
    ('37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000061', '37000000-0000-4000-a000-000000000043', 'IR_PACK_30D',     'International roaming · 30 days',  'ADDON',      'BOTH');

INSERT INTO offering_service_component (tenant_id, offering_id, service_spec_id, mandatory_flag, min_qty, max_qty)
SELECT '37000000-0000-4000-a000-000000000000', o.id::uuid, s.id::uuid, TRUE, 1, v.max_qty
  FROM (VALUES
        ('37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000044', 1), ('37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000045', 1),
        ('37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000046', 1),
        ('37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000044', 1), ('37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000045', 1),
        ('37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000046', 1),
        ('37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000044', 1), ('37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000045', 1),
        ('37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000046', 1),
        ('37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000044', 4), ('37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000045', 4),
        ('37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000046', 4),
        ('37000000-0000-4000-a000-000000000074', '37000000-0000-4000-a000-000000000045', 1),
        ('37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000047', 1)
       ) AS v(o_id, s_id, max_qty)
  JOIN product_offering o ON o.id = v.o_id::uuid
  JOIN service_specification s ON s.id = v.s_id::uuid;

INSERT INTO offering_charge_component (tenant_id, offering_id, charge_spec_id) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000050'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000051'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000052'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000054'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000052'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000053'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000054'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000074', '37000000-0000-4000-a000-000000000055'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000056');

-- National prices on India (inherited by all 22 circles)
INSERT INTO offering_rate (id, tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount) VALUES
    ('37000000-0000-4000-a000-000000000080', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000050', '37000000-0000-4000-a000-000000000001', 'INR',  299.00),
    ('37000000-0000-4000-a000-000000000081', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000051', '37000000-0000-4000-a000-000000000001', 'INR',  719.00),
    ('37000000-0000-4000-a000-000000000082', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000052', '37000000-0000-4000-a000-000000000001', 'INR',  449.00),
    ('37000000-0000-4000-a000-000000000083', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000054', '37000000-0000-4000-a000-000000000001', 'INR',   99.00),
    ('37000000-0000-4000-a000-000000000084', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000052', '37000000-0000-4000-a000-000000000001', 'INR',  999.00),
    ('37000000-0000-4000-a000-000000000085', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000053', '37000000-0000-4000-a000-000000000001', 'INR',  -10.00),
    ('37000000-0000-4000-a000-000000000086', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000054', '37000000-0000-4000-a000-000000000001', 'INR',   99.00),
    ('37000000-0000-4000-a000-000000000087', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000074', '37000000-0000-4000-a000-000000000055', '37000000-0000-4000-a000-000000000001', 'INR',   75.00),
    ('37000000-0000-4000-a000-000000000088', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000056', '37000000-0000-4000-a000-000000000001', 'INR', 2999.00);

-- Circle prices: postpaid costs more in the three metro circles
INSERT INTO offering_rate (tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount)
SELECT '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000052', m.id, 'INR', 499.00
  FROM market_master m
 WHERE m.tenant_id = '37000000-0000-4000-a000-000000000000' AND m.market_code IN ('DL', 'MB', 'KO');

-- International roaming is not sold in Jammu & Kashmir
INSERT INTO offering_market_mapping (tenant_id, offering_id, market_id, restriction) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000030', 'EXCLUDE');

INSERT INTO offering_relationship (tenant_id, source_offering_id, target_offering_id, relationship_type) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000074', '37000000-0000-4000-a000-000000000070', 'REQUIRES'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000071', 'UPGRADE'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000073', 'UPGRADE');

-- Eligibility: postpaid and roaming need completed KYC
INSERT INTO policy_schema (id, tenant_id, schema_name, version, schema_json) VALUES
    ('37000000-0000-4000-a000-000000000090', '37000000-0000-4000-a000-000000000000', 'KYC_ELIGIBILITY', '1.0',
     '{"type": "object", "properties": {"kyc_status": {"type": "string", "enum": ["VERIFIED", "PENDING", "REJECTED"]}}, "required": ["kyc_status"], "additionalProperties": false}');

INSERT INTO policy_rule (id, tenant_id, schema_id, rule_json) VALUES
    ('37000000-0000-4000-a000-000000000091', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000090', '{"kyc_status": "VERIFIED"}');

INSERT INTO policy_mapping (tenant_id, product_offering_id, policy_rule_id) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000091'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000091'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000091');

INSERT INTO offering_category (id, tenant_id, name) VALUES
    ('37000000-0000-4000-a000-000000000092', '37000000-0000-4000-a000-000000000000', 'Prepaid'),
    ('37000000-0000-4000-a000-000000000093', '37000000-0000-4000-a000-000000000000', 'Postpaid'),
    ('37000000-0000-4000-a000-000000000094', '37000000-0000-4000-a000-000000000000', 'Add-ons');
INSERT INTO offering_category (id, tenant_id, name, parent_category_id) VALUES
    ('37000000-0000-4000-a000-000000000095', '37000000-0000-4000-a000-000000000000', 'International', '37000000-0000-4000-a000-000000000094');

INSERT INTO offering_category_mapping (tenant_id, product_offering_id, category_id) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000070', '37000000-0000-4000-a000-000000000092'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000071', '37000000-0000-4000-a000-000000000092'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000072', '37000000-0000-4000-a000-000000000093'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000073', '37000000-0000-4000-a000-000000000093'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000074', '37000000-0000-4000-a000-000000000094'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000075', '37000000-0000-4000-a000-000000000095');

-- GST 18% on India applies in every circle (inherited through the hierarchy)
INSERT INTO tax_configuration (id, tenant_id, tax_name, tax_rate, market_master_id) VALUES
    ('37000000-0000-4000-a000-000000000096', '37000000-0000-4000-a000-000000000000', 'GST', 18.00, '37000000-0000-4000-a000-000000000001');

INSERT INTO tax_mapping (tenant_id, charge_specification_id, tax_configuration_id)
SELECT c.tenant_id, c.id, '37000000-0000-4000-a000-000000000096'
  FROM charge_specification c WHERE c.tenant_id = '37000000-0000-4000-a000-000000000000';

INSERT INTO journal_configuration (id, tenant_id, gl_code, gl_description) VALUES
    ('37000000-0000-4000-a000-000000000097', '37000000-0000-4000-a000-000000000000', '4000-REV-PREPAID',    'Prepaid revenue'),
    ('37000000-0000-4000-a000-000000000098', '37000000-0000-4000-a000-000000000000', '4100-REV-POSTPAID',   'Postpaid revenue'),
    ('37000000-0000-4000-a000-000000000099', '37000000-0000-4000-a000-000000000000', '4200-REV-DATA',       'Data add-on revenue'),
    ('37000000-0000-4000-a000-0000000000a0', '37000000-0000-4000-a000-000000000000', '4300-REV-ROAMING',    'Roaming revenue'),
    ('37000000-0000-4000-a000-0000000000a1', '37000000-0000-4000-a000-000000000000', '4400-REV-ACTIVATION', 'Activation revenue'),
    ('37000000-0000-4000-a000-0000000000a2', '37000000-0000-4000-a000-000000000000', '4900-CONTRA-DISC',    'Discounts (contra revenue)');

INSERT INTO journal_mapping (tenant_id, charge_specification_id, journal_configuration_id) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000050', '37000000-0000-4000-a000-000000000097'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000051', '37000000-0000-4000-a000-000000000097'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000052', '37000000-0000-4000-a000-000000000098'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000053', '37000000-0000-4000-a000-0000000000a2'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000054', '37000000-0000-4000-a000-0000000000a1'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000055', '37000000-0000-4000-a000-000000000099'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000056', '37000000-0000-4000-a000-0000000000a0');

UPDATE catalogue_version SET status = 'APPROVED' WHERE id = '37000000-0000-4000-a000-000000000061';
UPDATE catalogue_version SET status = 'RELEASED' WHERE id = '37000000-0000-4000-a000-000000000061';

-- Special prices: Category C circles get the 28-day pack for ₹279; a subscriber and a corporate
-- account have negotiated postpaid rentals.
INSERT INTO price_override (tenant_id, offering_rate_id, scope_type, scope_reference_id, override_amount, effective_from) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000080', 'MARKET',     '37000000-0000-4000-a000-000000000005', 279.00, NOW() - INTERVAL '30 days'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000082', 'SUBSCRIBER', 'SUB-IN-0001',                          399.00, NOW() - INTERVAL '30 days'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000082', 'ACCOUNT',    'ACC-IN-CORP-01',                       379.00, NOW() - INTERVAL '30 days');

-- v2: a DRAFT tariff revision in progress
INSERT INTO catalogue_version (id, tenant_id, catalogue_id, version, status) VALUES
    ('37000000-0000-4000-a000-000000000062', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000060', 'v2', 'DRAFT');

INSERT INTO product_offering (id, tenant_id, catalogue_version_id, product_specification_id, offering_code, offering_name, offering_type, service_type) VALUES
    ('37000000-0000-4000-a000-0000000000b0', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000062', '37000000-0000-4000-a000-000000000040', 'PREPAID_349',  'Unlimited 2 GB/day · 28 days', 'STANDALONE', 'PREPAID'),
    ('37000000-0000-4000-a000-0000000000b1', '37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-000000000062', '37000000-0000-4000-a000-000000000041', 'POSTPAID_499', 'Postpaid 499',                 'BASE',       'POSTPAID');

INSERT INTO offering_charge_component (tenant_id, offering_id, charge_spec_id) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-0000000000b0', '37000000-0000-4000-a000-000000000050'),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-0000000000b1', '37000000-0000-4000-a000-000000000052');

INSERT INTO offering_rate (tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount) VALUES
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-0000000000b0', '37000000-0000-4000-a000-000000000050', '37000000-0000-4000-a000-000000000001', 'INR', 349.00),
    ('37000000-0000-4000-a000-000000000000', '37000000-0000-4000-a000-0000000000b1', '37000000-0000-4000-a000-000000000052', '37000000-0000-4000-a000-000000000001', 'INR', 499.00);


-- ##############################################################################################
-- TENANT 3: NORTHWIND MOBILE  (27000000-…)  proves isolation: shares no rows with the others
-- ##############################################################################################
INSERT INTO market_master (id, tenant_id, market_code, market_name, market_type, is_pricing_market, timezone, default_currency_code) VALUES
    ('27000000-0000-4000-a000-000000000001', '27000000-0000-4000-a000-000000000000', 'USA', 'United States', 'COUNTRY', TRUE, 'America/New_York', 'USD');
INSERT INTO product_specification (id, tenant_id, spec_code, spec_name) VALUES
    ('27000000-0000-4000-a000-000000000002', '27000000-0000-4000-a000-000000000000', 'MOBILE_POSTPAID', 'Mobile Postpaid');
INSERT INTO charge_specification (id, tenant_id, charge_code, charge_name, charge_priority, stacking_rule, calculation_type, charge_type, charge_period) VALUES
    ('27000000-0000-4000-a000-000000000003', '27000000-0000-4000-a000-000000000000', 'RC_MONTHLY', 'Monthly Plan Fee', 10, 'ADDITIVE', 'FLAT', 'RECURRING', 'MONTH');
INSERT INTO catalogue (id, tenant_id, name) VALUES
    ('27000000-0000-4000-a000-000000000004', '27000000-0000-4000-a000-000000000000', 'Northwind Consumer Catalogue');
INSERT INTO catalogue_version (id, tenant_id, catalogue_id, version, status, valid_from) VALUES
    ('27000000-0000-4000-a000-000000000005', '27000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000004', '2026.1', 'DRAFT', NOW() - INTERVAL '7 days');
INSERT INTO product_offering (id, tenant_id, catalogue_version_id, product_specification_id, offering_code, offering_name, offering_type, service_type) VALUES
    ('27000000-0000-4000-a000-000000000006', '27000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000005', '27000000-0000-4000-a000-000000000002', 'UNLIMITED_5G', 'Unlimited 5G', 'BASE', 'POSTPAID');
INSERT INTO offering_charge_component (tenant_id, offering_id, charge_spec_id) VALUES
    ('27000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000006', '27000000-0000-4000-a000-000000000003');
INSERT INTO offering_rate (tenant_id, offering_id, charge_spec_id, market_id, currency_code, amount) VALUES
    ('27000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000006', '27000000-0000-4000-a000-000000000003', '27000000-0000-4000-a000-000000000001', 'USD', 65.00);
UPDATE catalogue_version SET status = 'APPROVED' WHERE id = '27000000-0000-4000-a000-000000000005';
UPDATE catalogue_version SET status = 'RELEASED' WHERE id = '27000000-0000-4000-a000-000000000005';


-- ##############################################################################################
-- ACCESS CONTROL (migration 021): every demo operator gets the seven standard roles.
-- Role grants to people are kept across re-seeds: the clean-up above does not touch them.
-- ##############################################################################################
SELECT ensure_standard_roles(t)
  FROM unnest(ARRAY['17000000-0000-4000-a000-000000000000',
                    '37000000-0000-4000-a000-000000000000',
                    '27000000-0000-4000-a000-000000000000']::uuid[]) AS t;

COMMIT;
