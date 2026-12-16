# 0014. Session database connections only, never transaction pooling

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Row-level security (0005) and the audit trail (0013) keep the operator, the actor and the database role
in session settings on the request's connection. Hosted PostgreSQL providers often hand out
transaction-pooler URLs first (Neon `-pooler` hosts, Supabase port 6543), which give each statement to
any server connection: the settings would be lost, or reach another request.

## Decision

The application uses direct or session-pooled connections only. Known transaction-pooler URLs are
switched to their session equivalent automatically and logged; a URL marked `pgbouncer=true` is refused.
Hosted providers' HTTP data-API roles get no access to the catalogue tables (migration 024).

## Consequences

Connection counts are bounded by pool size per instance (smaller on serverless platforms) rather than
multiplexed. See [hosted-postgres.md](../hosted-postgres.md).

## Where it is enforced

`backend/db/connection.ts`, `tests/unit/connection.test.ts`, migration 024 and `test_024`.
