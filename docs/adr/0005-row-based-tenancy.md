# 0005. Row-based multi-tenancy, enforced three times

- **Status:** Accepted
- **Date:** 2026-08-27 (row-level security added 2026-12-16)

## Context

Several operators share one deployment. One forgotten `WHERE tenant_id = …` must never show or change
another operator's catalogue.

## Decision

Every catalogue table carries `tenant_id`, and isolation is enforced three times:

1. every query filters by `tenant_id`;
2. composite foreign keys `(tenant_id, id)` make links between operators impossible;
3. PostgreSQL row-level security: each API request runs as the role `catalogue_app` with `app.tenant_id`
   set, so the database returns and accepts only that operator's rows (migration 023).

## Consequences

- A new tenant table needs the policy too; `test_023` fails if one has row security off.
- Global tables without `tenant_id` (people, sessions, currencies, permissions) are not covered by row
  security and need other protection; see [0014](0014-session-connections-only.md) and migration 024.
- Each request needs a session-level connection to carry the settings ([0014](0014-session-connections-only.md)).
