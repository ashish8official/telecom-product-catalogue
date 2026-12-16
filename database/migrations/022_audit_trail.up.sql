-- ==============================================================================
-- 022 · Audit trail for catalogue changes (docs/access-control.md §9)
--
-- Why: phase 4 of access control. Every change to catalogue content must leave a record of who
-- did what, with the values before and after, so that "who changed this price?" can be answered
-- and four-eyes approval can be enforced. Triggers write the record in the same transaction as
-- the change, so no code path (console, TMF620, scripts) can change data without a record.
-- The API sets who is acting with transaction or session settings (app.actor_*); changes made
-- without them (seeds, maintenance) are recorded as SYSTEM with the database user.
-- No new tables or columns: records go to audit_event (migration 021).
-- ==============================================================================

CREATE OR REPLACE FUNCTION audit_setting(p_name TEXT)
RETURNS TEXT AS $$
    SELECT NULLIF(current_setting('app.' || p_name, TRUE), '');
$$ LANGUAGE sql STABLE;

/**
 * Row trigger. Arguments:
 *   TG_ARGV[0]  entity type used in the action, e.g. 'offeringRate' -> 'offeringRate.update'
 *   TG_ARGV[1]  how to find the catalogue version the row belongs to:
 *               'self'               the row is a catalogue_version
 *               'column'             the row has catalogue_version_id
 *               'offering:<column>'  the row points to a product_offering through <column>
 *               'none'               not version content
 *   TG_ARGV[2]  'global' for tables without tenant_id (the acting operator is recorded)
 */
CREATE OR REPLACE FUNCTION audit_row_change()
RETURNS TRIGGER AS $$
DECLARE
    v_entity   TEXT := TG_ARGV[0];
    v_scope    TEXT := TG_ARGV[1];
    v_old      JSONB := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END;
    v_new      JSONB := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END;
    v_row      JSONB := COALESCE(v_new, v_old);
    v_tenant   UUID;
    v_version  UUID;
    v_action   TEXT;
    v_entity_id UUID;
    v_actor_type TEXT := COALESCE(audit_setting('actor_type'), 'SYSTEM');
BEGIN
    -- Touching only updated_at is not a change worth recording.
    IF TG_OP = 'UPDATE' AND (v_old - 'updated_at') = (v_new - 'updated_at') THEN
        RETURN NULL;
    END IF;

    IF TG_NARGS > 2 AND TG_ARGV[2] = 'global' THEN
        v_tenant := audit_setting('tenant_id')::UUID;
        IF v_tenant IS NULL THEN
            RETURN NULL; -- shared reference data changed outside any operator (e.g. seeds)
        END IF;
    ELSE
        v_tenant := (v_row ->> 'tenant_id')::UUID;
    END IF;

    IF v_scope = 'self' THEN
        v_version := (v_row ->> 'id')::UUID;
    ELSIF v_scope = 'column' THEN
        v_version := (v_row ->> 'catalogue_version_id')::UUID;
    ELSIF v_scope LIKE 'offering:%' THEN
        SELECT po.catalogue_version_id INTO v_version
          FROM product_offering po
         WHERE po.tenant_id = v_tenant AND po.id = (v_row ->> substr(v_scope, 10))::UUID;
    END IF;

    v_action := v_entity || '.' || CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END;
    -- A status change of a version is a lifecycle step, named after the step.
    IF v_entity = 'version' AND TG_OP = 'UPDATE' AND v_old ->> 'status' IS DISTINCT FROM v_new ->> 'status' THEN
        v_action := 'version.' || CASE v_new ->> 'status' WHEN 'APPROVED' THEN 'approve' WHEN 'RELEASED' THEN 'release' WHEN 'RETIRED' THEN 'retire' ELSE 'update' END;
    END IF;

    BEGIN
        v_entity_id := (v_row ->> 'id')::UUID;
    EXCEPTION WHEN invalid_text_representation THEN
        v_entity_id := NULL; -- e.g. currency_master is keyed by its code
    END;

    INSERT INTO audit_event (tenant_id, actor_type, actor_id, actor_label, action, entity_type, entity_id,
                             catalogue_version_id, before_json, after_json, request_id)
    VALUES (v_tenant,
            v_actor_type,
            audit_setting('actor_id')::UUID,
            COALESCE(audit_setting('actor_label'), 'database user ' || session_user),
            v_action,
            v_entity,
            v_entity_id,
            v_version,
            v_old,
            v_new,
            audit_setting('request_id'));
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_catalogue                 AFTER INSERT OR UPDATE OR DELETE ON catalogue                  FOR EACH ROW EXECUTE FUNCTION audit_row_change('catalogue', 'none');
CREATE TRIGGER trg_audit_catalogue_version         AFTER INSERT OR UPDATE OR DELETE ON catalogue_version          FOR EACH ROW EXECUTE FUNCTION audit_row_change('version', 'self');
CREATE TRIGGER trg_audit_product_offering          AFTER INSERT OR UPDATE OR DELETE ON product_offering           FOR EACH ROW EXECUTE FUNCTION audit_row_change('offering', 'column');
CREATE TRIGGER trg_audit_offering_charge_component AFTER INSERT OR UPDATE OR DELETE ON offering_charge_component  FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringCharge', 'offering:offering_id');
CREATE TRIGGER trg_audit_offering_rate             AFTER INSERT OR UPDATE OR DELETE ON offering_rate              FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringPrice', 'offering:offering_id');
CREATE TRIGGER trg_audit_offering_service          AFTER INSERT OR UPDATE OR DELETE ON offering_service_component FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringService', 'offering:offering_id');
CREATE TRIGGER trg_audit_offering_market           AFTER INSERT OR UPDATE OR DELETE ON offering_market_mapping    FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringAvailability', 'offering:offering_id');
CREATE TRIGGER trg_audit_offering_relationship     AFTER INSERT OR UPDATE OR DELETE ON offering_relationship      FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringRelationship', 'offering:source_offering_id');
CREATE TRIGGER trg_audit_policy_mapping            AFTER INSERT OR UPDATE OR DELETE ON policy_mapping             FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringEligibility', 'offering:product_offering_id');
CREATE TRIGGER trg_audit_offering_category_mapping AFTER INSERT OR UPDATE OR DELETE ON offering_category_mapping  FOR EACH ROW EXECUTE FUNCTION audit_row_change('offeringCategory', 'none');
CREATE TRIGGER trg_audit_price_override            AFTER INSERT OR UPDATE OR DELETE ON price_override             FOR EACH ROW EXECUTE FUNCTION audit_row_change('specialPrice', 'none');
CREATE TRIGGER trg_audit_product_specification     AFTER INSERT OR UPDATE OR DELETE ON product_specification      FOR EACH ROW EXECUTE FUNCTION audit_row_change('productSpec', 'none');
CREATE TRIGGER trg_audit_charge_specification      AFTER INSERT OR UPDATE OR DELETE ON charge_specification       FOR EACH ROW EXECUTE FUNCTION audit_row_change('chargeSpec', 'none');
CREATE TRIGGER trg_audit_service_specification     AFTER INSERT OR UPDATE OR DELETE ON service_specification      FOR EACH ROW EXECUTE FUNCTION audit_row_change('serviceSpec', 'none');
CREATE TRIGGER trg_audit_market_master             AFTER INSERT OR UPDATE OR DELETE ON market_master              FOR EACH ROW EXECUTE FUNCTION audit_row_change('market', 'none');
CREATE TRIGGER trg_audit_currency_master           AFTER INSERT OR UPDATE OR DELETE ON currency_master            FOR EACH ROW EXECUTE FUNCTION audit_row_change('currency', 'none', 'global');
CREATE TRIGGER trg_audit_offering_category         AFTER INSERT OR UPDATE OR DELETE ON offering_category          FOR EACH ROW EXECUTE FUNCTION audit_row_change('category', 'none');
CREATE TRIGGER trg_audit_policy_schema             AFTER INSERT OR UPDATE OR DELETE ON policy_schema              FOR EACH ROW EXECUTE FUNCTION audit_row_change('policySchema', 'none');
CREATE TRIGGER trg_audit_policy_rule               AFTER INSERT OR UPDATE OR DELETE ON policy_rule                FOR EACH ROW EXECUTE FUNCTION audit_row_change('policyRule', 'none');
CREATE TRIGGER trg_audit_tax_configuration         AFTER INSERT OR UPDATE OR DELETE ON tax_configuration          FOR EACH ROW EXECUTE FUNCTION audit_row_change('tax', 'none');
CREATE TRIGGER trg_audit_tax_mapping               AFTER INSERT OR UPDATE OR DELETE ON tax_mapping                FOR EACH ROW EXECUTE FUNCTION audit_row_change('chargeTax', 'none');
CREATE TRIGGER trg_audit_journal_configuration     AFTER INSERT OR UPDATE OR DELETE ON journal_configuration      FOR EACH ROW EXECUTE FUNCTION audit_row_change('glAccount', 'none');
CREATE TRIGGER trg_audit_journal_mapping           AFTER INSERT OR UPDATE OR DELETE ON journal_mapping            FOR EACH ROW EXECUTE FUNCTION audit_row_change('chargeGlAccount', 'none');

/**
 * Four-eyes rule: has this person changed the content of this version?
 * Lifecycle steps (approve, release, retire) are not content changes.
 */
CREATE OR REPLACE FUNCTION changed_version_content(p_tenant_id UUID, p_version_id UUID, p_user_id UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM audit_event
         WHERE tenant_id = p_tenant_id
           AND catalogue_version_id = p_version_id
           AND actor_type = 'USER'
           AND actor_id = p_user_id
           AND action NOT IN ('version.approve', 'version.release', 'version.retire')
    );
$$ LANGUAGE sql STABLE;
