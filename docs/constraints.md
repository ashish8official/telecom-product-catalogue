# Constraints

Where each rule is enforced. "DB" means a constraint or trigger that holds for every writer. "Service" means application code that runs before the database so callers get a clear error.

| Rule | DB | Service | Test |
|---|---|---|---|
| Every catalogue table carries `tenant_id`; children reference parents by `(tenant_id, id)` composite FKs, so cross-tenant links are impossible | ✔ (003+) | queries always filter by tenant | test_003, tmf620 isolation tests |
| An API request sees and writes only its operator's rows, even with an unfiltered query (row-level security; requests run as `catalogue_app` with `app.tenant_id`) | ✔ policies (023) | `runAsActor` sets role and operator per request; late queries after the request ends are refused | test_023, rls tests |
| Hosted providers' HTTP data API roles (`anon`, `anonymous`, `authenticated`) have no access to any catalogue table, including the global ones row-level security cannot cover (`app_user`, `user_session`) | ✔ `revoke_data_api_access()` (024), also for later tables | `db:check` reports any remaining access | test_024 |
| Catalogue version status only moves DRAFT → APPROVED → RELEASED → RETIRED | ✔ trigger (001) | `catalogueService.transition` | test_001, lifecycle tests |
| Version content is editable only while DRAFT | ✔ triggers (019), SQLSTATE `CV001` | `assertDraft` / `editableOffering` | test_019, lifecycle tests |
| Definitions used by a locked version are frozen (lifecycle fields excepted) | ✔ triggers (019) | — | test_019 |
| RELEASED/RETIRED versions cannot be deleted alone | ✔ trigger (019) | `deleteVersion` | test_019, lifecycle tests |
| One rate per offering + charge + market; a rate requires the charge to be attached | ✔ unique + FK (017) | `upsertRate` also requires a pricing market | test_008, lifecycle tests |
| Price overrides never mutate `offering_rate` | ✔ (separate table) | — | test_015, lifecycle tests |
| Override dates are ordered; no overlapping periods per scope | ✔ check (016) | row lock + overlap check | test_015, override race test |
| Charge kind is consistent: `RECURRING` ⇔ period present; known stacking/calculation values | ✔ checks (018) | zod enums | test_018 |
| Product spec status, offering type, payment type, relationship type, restriction values | ✔ checks | zod enums | test_002/008/009 |
| ISO 4217 currency codes | ✔ check + FK | zod | test_006 |
| IANA time zones | ✔ shape check | validated against the tz database | test_006/007, lifecycle tests |
| No circular market / category / REQUIRES-UPGRADE chains | functions `check_*_cycle` | called before writes, under an advisory lock | test_007/009/010, lifecycle tests |
| Policy rules conform to their schema | — (by design) | Ajv | unit + lifecycle tests |
| `updated_at` reflects the last change | ✔ trigger (018) | — | test_018 |
| Access control: standard roles cannot be deleted or renamed; grants and role permissions cannot cross operators; a grant names exactly one person or pending email; API keys and session ids stored only as SHA-256 hex; the audit log is append-only (no UPDATE, DELETE or TRUNCATE) | ✔ checks, FKs, triggers (021), SQLSTATE `AC001` | `accessService` | test_021, access tests |
| Audit trail: every insert, update and delete on a catalogue table is recorded in the same transaction with the acting person; a person who changed a version cannot approve it (or release it, unless `FOUR_EYES_ON_RELEASE=false`) | ✔ triggers and `changed_version_content` (022) | `catalogueService.transition` → 403 `fourEyes` | test_022, audit tests |
| Amounts fit `NUMERIC(16,6)` | ✔ type | zod: ≤10 integer, ≤6 fraction digits | lifecycle tests |

## Error mapping (HTTP)

| Cause | Status |
|---|---|
| Malformed input (bad UUID, date, JSON, unknown field) | 400 |
| Missing or invalid API key | 401 |
| Read-only key writing, or tenant header ≠ key tenant | 403 |
| Unknown resource, or a resource of another tenant | 404 |
| Locked version (`CV001`), access-control rule (`AC001`), duplicate, still referenced, invalid transition, overlap, cycle | 409 |
| Business validation (no rate, non-pricing market, policy schema violation) | 422 |
| Anything unexpected | 500, with a generic message; details go to the server log with the request id |
