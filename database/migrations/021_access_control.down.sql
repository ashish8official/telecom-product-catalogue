-- 021_access_control.down.sql
--
-- Removes the access-control model. Role grants, API clients, sessions and the audit log are lost;
-- back up first if any of them matter (pg_dump -Fc). Catalogue data is not touched.

DROP TRIGGER IF EXISTS trg_api_client_set_updated_at ON api_client;
DROP TRIGGER IF EXISTS trg_role_set_updated_at ON role;
DROP TRIGGER IF EXISTS trg_app_user_set_updated_at ON app_user;

DROP FUNCTION IF EXISTS ensure_standard_roles(UUID);
DROP FUNCTION IF EXISTS standard_roles();

DROP TABLE IF EXISTS audit_event;
DROP TABLE IF EXISTS user_session;
DROP TABLE IF EXISTS api_client;
DROP TABLE IF EXISTS user_role;
DROP TABLE IF EXISTS role_permission;
DROP TABLE IF EXISTS role;
DROP TABLE IF EXISTS app_user;
DROP TABLE IF EXISTS permission;

DROP FUNCTION IF EXISTS guard_standard_role();
DROP FUNCTION IF EXISTS reject_audit_change();
