-- Rollback of 022: stop recording changes. Recorded audit events are kept (the log is append-only).
DROP FUNCTION IF EXISTS changed_version_content(UUID, UUID, UUID);

DROP TRIGGER IF EXISTS trg_audit_catalogue                 ON catalogue;
DROP TRIGGER IF EXISTS trg_audit_catalogue_version         ON catalogue_version;
DROP TRIGGER IF EXISTS trg_audit_product_offering          ON product_offering;
DROP TRIGGER IF EXISTS trg_audit_offering_charge_component ON offering_charge_component;
DROP TRIGGER IF EXISTS trg_audit_offering_rate             ON offering_rate;
DROP TRIGGER IF EXISTS trg_audit_offering_service          ON offering_service_component;
DROP TRIGGER IF EXISTS trg_audit_offering_market           ON offering_market_mapping;
DROP TRIGGER IF EXISTS trg_audit_offering_relationship     ON offering_relationship;
DROP TRIGGER IF EXISTS trg_audit_policy_mapping            ON policy_mapping;
DROP TRIGGER IF EXISTS trg_audit_offering_category_mapping ON offering_category_mapping;
DROP TRIGGER IF EXISTS trg_audit_price_override            ON price_override;
DROP TRIGGER IF EXISTS trg_audit_product_specification     ON product_specification;
DROP TRIGGER IF EXISTS trg_audit_charge_specification      ON charge_specification;
DROP TRIGGER IF EXISTS trg_audit_service_specification     ON service_specification;
DROP TRIGGER IF EXISTS trg_audit_market_master             ON market_master;
DROP TRIGGER IF EXISTS trg_audit_currency_master           ON currency_master;
DROP TRIGGER IF EXISTS trg_audit_offering_category         ON offering_category;
DROP TRIGGER IF EXISTS trg_audit_policy_schema             ON policy_schema;
DROP TRIGGER IF EXISTS trg_audit_policy_rule               ON policy_rule;
DROP TRIGGER IF EXISTS trg_audit_tax_configuration         ON tax_configuration;
DROP TRIGGER IF EXISTS trg_audit_tax_mapping               ON tax_mapping;
DROP TRIGGER IF EXISTS trg_audit_journal_configuration     ON journal_configuration;
DROP TRIGGER IF EXISTS trg_audit_journal_mapping           ON journal_mapping;

DROP FUNCTION IF EXISTS audit_row_change();
DROP FUNCTION IF EXISTS audit_setting(TEXT);
