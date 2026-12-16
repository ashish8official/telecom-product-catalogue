-- Rollback of 024: removes revoke_data_api_access().
--
-- The revoked grants are deliberately NOT restored. What a provider had granted is not recorded, and
-- restoring it would publish app_user and user_session over the provider's HTTP API again (see the
-- up migration). A provider that wants them back can grant them explicitly.
DROP FUNCTION IF EXISTS revoke_data_api_access();
