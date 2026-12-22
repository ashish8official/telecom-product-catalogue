# Operations: isolation, monitoring, rate limits, load testing and backups

How the catalogue is kept separate per operator in the database, how it is watched in production,
how fast clients may call it, how its capacity is measured, and how it is backed up and restored.

## 1. Row-level security (migration 023)

**What it guarantees.** Code serving one operator's request cannot read or change another operator's rows. This holds even if a query forgets `WHERE tenant_id = …`: PostgreSQL itself filters the rows.

**How it works**
- Migration 023 enables row-level security on every table that has `tenant_id` (28 tables). The policy `tenant_isolation` allows the role `catalogue_app` to see and write only rows where `tenant_id = app_tenant_id()`. That function returns the `app.tenant_id` setting, and returns nothing (so no rows) when the setting is not set.
- Each API request gets its own pooled connection (`runAsActor` in `backend/db/pool.ts`). The connection sets `app.tenant_id` and the audit settings, then switches to `catalogue_app` with `SET ROLE`.
- When the request ends, the connection is reset to the login role with no operator before it goes back to the pool. If the reset fails, the connection is dropped.
- Queries a request makes after it has ended are refused (`RequestEndedError`). This usually happens because the caller disconnected. It means a late query can never run on a connection that now serves someone else.
- Superusers, the tables' owner and logins with `BYPASSRLS` bypass row security; PostgreSQL always works this way. Migrations and seeds use the owner and are not restricted.
- Sign-in (`/auth`), operator access and API-key lookups must look across operators before one is chosen, so they run on the login itself, not as `catalogue_app` (see "Database logins").
- The read-only reviewer login `catalogue_reviewer`, if it exists, has a `reviewer_read` policy so it can still review every operator.
- Global tables have no `tenant_id` and are not affected: `app_user`, `user_session`, `currency_master`, `permission`, `schema_migrations`.

**New tables.** A new table with `tenant_id` must get `ENABLE ROW LEVEL SECURITY` and the `tenant_isolation` policy in its migration. `test_023` fails if one is missing.

### Database logins

Use two logins in production:

| Login | Used by | Rights |
|---|---|---|
| **Owner** (for example `catalogue_owner`) | `npm run db:migrate`, `db:seed`, backups | owns the tables; may create roles once, for migration 023 |
| **API** (for example `catalogue_api`) | the running server (`PGUSER`) and `npm run access:*` / `apikey:*` | not a superuser, owns nothing, inherits `catalogue_app`, `BYPASSRLS` |

```sql
-- as a superuser or the provider's admin role, after migration 023 has created catalogue_app
CREATE ROLE catalogue_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT BYPASSRLS PASSWORD '<from your secret store>';
GRANT catalogue_app TO catalogue_api;
GRANT CONNECT ON DATABASE catalogue_db TO catalogue_api;
```

Then set `PGUSER=catalogue_api` for the server. Run migrations as the owner by overriding the login for that one command (the variables in the environment win over `backend/.env`), for example `PGUSER=catalogue_owner PGPASSWORD=… npm run db:migrate`.

Why each right:
- **Inherits `catalogue_app`.** The login gets its table rights (`SELECT, INSERT, UPDATE, DELETE`, no DDL) and may `SET ROLE` to it for each request.
- **`BYPASSRLS`.** Sign-in, operator access and API-key lookups run before an operator is known, on the login itself. Without the attribute they find nothing. Requests switch to `catalogue_app`, which does not have it, so operator isolation still holds there.
- **Not a superuser, owns nothing.** A bug or injected SQL cannot change the schema, read files on the server, turn off the audit triggers, or lift the append-only rule on `audit_event`.

**Checked on 2026-12-22** against the test database:

| Login for the API | Result |
|---|---|
| as above | all 200 tests pass |
| the same without `BYPASSRLS` | 63 tests fail: sign-in, role grants, audit, quotes, row-level security |
| either one running migrations | refused (`permission denied for schema public`), as intended |

At startup the server checks its login and logs a warning in three cases: it is a superuser in production, it does not inherit `catalogue_app`, or it lacks `BYPASSRLS` (`loginWarnings` in `backend/db/pool.ts`).

Hosted providers: granting `BYPASSRLS` needs a superuser or the provider's admin role. Where the provider does not allow it, the API may connect as the table owner instead: the owner also bypasses row-level security, but it can change the schema. See [hosted-postgres.md](hosted-postgres.md).

`DB_APP_ROLE` names the role each request switches to (default `catalogue_app`). Leave it at the default.

## 2. Monitoring and alerting

**What the API exposes**
- `GET /health`: the process is up.
- `GET /ready`: the process can reach PostgreSQL. Load balancers use this.
- `GET /metrics`: Prometheus text format.
  - If `METRICS_TOKEN` is set, the request needs `Authorization: Bearer <METRICS_TOKEN>`.
  - In production `/metrics` answers 404 unless a token is set.
  - In development it is open.

| Metric | Meaning |
|---|---|
| `catalogue_http_requests_total{method,route,status}` | Requests answered. `route` is the route pattern (e.g. `/api/internal/offerings/:id`), never the URL |
| `catalogue_http_request_duration_seconds` (histogram) | Response time, by route and status class |
| `catalogue_access_denied_total{status}` | Refused requests (401/403) |
| `catalogue_database_up` | 1 if PostgreSQL answered during this scrape |
| `catalogue_db_query_duration_seconds` (histogram), `catalogue_db_query_errors_total` | Database query time and failures |
| `catalogue_db_slow_queries_total` | Queries slower than `LOG_SLOW_QUERY_MS` (default 500 ms). Each one is also logged as a `slow database query` warning with the SQL text; parameters are not logged |
| `catalogue_db_pool_connections`, `…_idle_connections`, `…_waiting_requests`, `…_max_connections` | Use of the connection pool (`PGPOOL_MAX`) |
| `catalogue_process_resident_memory_bytes`, `catalogue_process_heap_used_bytes`, `catalogue_event_loop_delay_p99_seconds`, `catalogue_process_uptime_seconds` | Process health |

**Collecting the metrics and alerting** (`docker/monitoring/`)
1. Set `METRICS_TOKEN` for the API. Put the same value in a file named `docker/monitoring/metrics_token`; that file is git-ignored.
2. In `docker/monitoring`, run `docker compose up -d`. This starts Prometheus (port 9090), Alertmanager (9093) and Grafana (3300).
3. Grafana opens with the "Product Catalogue API" dashboard already loaded.
4. Fill in a receiver in `alertmanager.yml` (e-mail, a Microsoft Teams webhook or PagerDuty) so alerts reach a person.

The scrape target defaults to the API on the host at port 3000. Add one target per instance.

| Alert | Fires when | First thing to check |
|---|---|---|
| CatalogueApiDown (critical) | `/metrics` has not answered for 2 min | Is the process running? Check the host and the last log lines |
| CatalogueDatabaseUnreachable (critical) | The API cannot reach PostgreSQL for 1 min | Database status, network, credentials |
| CatalogueHighErrorRate (critical) | More than 2% of requests return 5xx for 5 min | API log, `unhandled error` lines with their `requestId` |
| CatalogueSlowResponses (warning) | 95% of requests take over 500 ms for 10 min | `slow database query` log lines; the dashboard's slowest routes |
| CatalogueDatabasePoolExhausted (warning) | Requests are waiting for a connection for 5 min | Slow queries; raise `PGPOOL_MAX` only if the database has room |
| CatalogueSlowQueries (warning) | More than 20 slow queries in 10 min | The SQL in the warnings; missing indexes |
| CatalogueAccessDeniedSpike (warning) | More than 100 refusals (401/403) in 10 min | An integration with an expired or wrong key, or probing |
| CatalogueRateLimited (warning) | More than 50 requests refused with 429 in 10 min, per limit | An integration polling too fast, a sign-in attack, or limits set too low |
| CatalogueEventLoopBlocked (warning) | Event loop delay p99 over 200 ms for 5 min | CPU-heavy requests; add an instance |

**Log levels.** Set `LOG_LEVEL` to `debug`, `info` (default), `warn`, `error` or `silent`, then restart.

## 3. Rate limits

Every client IP address has three allowances, checked **before** authentication so a flood never reaches the database (`http/rateLimit.ts`):

| Limit | Setting | Default | Covers |
|---|---|---|---|
| API | `RATE_LIMIT_PER_MINUTE` | 1200 per minute | TMF620, TMF674, the internal API, `/auth`, `/openapi.json` |
| Quotes | `RATE_LIMIT_QUOTE_PER_MINUTE` | 300 per minute | `POST /api/internal/quote`, on top of the API limit |
| Sign-in | `RATE_LIMIT_SIGNIN_PER_MINUTE` | 30 per minute | `/auth/login`, `/auth/callback`, `/auth/dev-login` |

- A client over a limit gets **429 Too Many Requests** with a `Retry-After` header (seconds), in the error format of the API it called, and `catalogue_rate_limited_total{limit}` goes up. Bursts up to the full minute's allowance are accepted (token bucket).
- `/health`, `/ready`, `/metrics` and the static console and viewer files are never limited. `0` turns a limit off.
- The limits are **per client IP**, not per key or person: an attacker cannot get a fresh allowance by sending made-up keys. Behind a proxy or load balancer, set `TRUST_PROXY` so the server sees the real client address; otherwise every client shares the proxy's allowance. Several systems behind one NAT address share one allowance too: raise the limits if they need more.
- The counters live in memory **per server process**. With several instances (or serverless), each enforces its own allowance; for a hard global limit add one at the edge as well (load balancer, API gateway, or the hosting platform's firewall).

## 4. Load testing

`npm run load-test -- --url <server> --key <reader API key>` runs, one after another for 20 s each with 25 concurrent clients, the calls a CRM and an Order Management system make most:
- listing offerings,
- reading one offering,
- listing prices,
- a price quote.

Start the server under test with `RATE_LIMIT_PER_MINUTE=0` and `RATE_LIMIT_QUOTE_PER_MINUTE=0`: from one machine the test sends far more than a real client would. It finds real offering and market ids first. It only reads and quotes, so it is safe on a shared database. It exits with an error if any request fails or a target is missed. `--connections` and `--duration` change the load.

**Targets.** These are starting points; replace them with your agreed service levels.

| Scenario | Target: 97.5% of requests within | Errors allowed |
|---|---|---|
| List offerings, list prices | 300 ms | none |
| Read one offering | 200 ms | none |
| Price quote | 400 ms | none |

**Baseline (2026-12-16).** One API process on a developer laptop (Windows 10), PostgreSQL 18 on the same machine, test database with the demo seed, `PGPOOL_MAX=10`, 25 concurrent clients, 20 s per scenario:

| Scenario | Requests/s | p50 | p90 | p97.5 | p99 | Errors |
|---|---|---|---|---|---|---|
| TMF620 list offerings | 522 | 46 ms | 59 ms | 69 ms | 79 ms | 0 |
| TMF620 read one offering | 774 | 29 ms | 42 ms | 60 ms | 74 ms | 0 |
| TMF620 list prices | 320 | 73 ms | 100 ms | 123 ms | 141 ms | 0 |
| Price quote | 328 | 73 ms | 97 ms | 110 ms | 120 ms | 0 |

All targets were met with wide margins. Treat these numbers as a reference for spotting regressions, not as production capacity: the database is small and shares the machine. Repeat the test on the production-like environment once hosting is chosen.

**What the first run found.** When a caller disconnected while its request was waiting for a free database connection, that connection was never returned to the pool. After the first scenario all 10 connections were stuck and every request failed. This is fixed and covered by a regression test (`rls.test.ts`).

## 5. Backup and restore

Everything the catalogue knows lives in one PostgreSQL database: catalogues, prices, users, roles, API keys (only their hashes) and the audit log. The server itself holds no state, so backing up the database is enough. The role `catalogue_app` is the one thing outside the database: it is created on the server by migration 023, and grants in a backup refer to it.

### Targets

Starting points, to replace with agreed service levels:

| | Target | How |
|---|---|---|
| Data loss (RPO) | at most 24 h; at most 5 min where the platform offers point-in-time recovery | nightly logical backup, plus the provider's PITR on a hosted database |
| Time to restore (RTO) | 1 h | the steps below, practised in a drill every quarter |
| Retention | 14 daily, 8 weekly, 12 monthly | rotation in the backup job |

### Taking a backup

Run on a machine with the PostgreSQL client tools (same major version as the server, or newer), as a login that may read every table (the migration login; see the note on row-level security below):

```bash
pg_dump --format=custom --compress=6 --no-owner \
        --host <host> --port <port> --username <migration login> \
        --file catalogue_db-$(date +%F).dump catalogue_db
pg_restore --list catalogue_db-$(date +%F).dump > /dev/null && echo "backup readable"
```

- **Custom format** restores one table if needed and is compressed. Never edit a dump.
- **Row-level security:** a backup taken as a login that is subject to it (for example the API's login once F-03 applies) silently skips other operators' rows. Back up as the table owner or a superuser.
- **Store it off the server** (object storage in another region or account), encrypted at rest. Restrict reading to the people who may see every operator's data, because the dump contains all of it.
- Back up **before every migration** too (as was done before 024: `backups/catalogue_db-2026-12-21-before-024.dump`, a local file that git ignores).
- **Hosted databases** (Supabase, Neon, RDS …): turn on the provider's automated backups and point-in-time recovery, and still keep the nightly `pg_dump` in your own storage, so a backup survives losing the provider account.

### Restoring

Always restore into a **new** database, check it, and only then switch the API over. Never restore on top of the live database.

```bash
# 1. On a brand-new server only: the role that the backup's grants refer to.
psql -d postgres -c "CREATE ROLE catalogue_app NOLOGIN"

# 2. Restore into a new, empty database.
createdb catalogue_restore
pg_restore --exit-on-error --no-owner --role=<migration login> -d catalogue_restore catalogue_db-YYYY-MM-DD.dump

# 3. Bring it up to the code's schema (a backup older than the code lacks newer migrations).
PGDATABASE=catalogue_restore npm run db:status
PGDATABASE=catalogue_restore npm run db:migrate
```

4. **Check it** before anyone uses it:
   - the number of tables, tables with row-level security and triggers, and the row counts of `catalogue_version`, `product_offering`, `offering_rate`, `price_override`, `market_master`, `audit_event` and `user_role` match what is expected (for example the source database, if it still exists);
   - as `catalogue_app` with one `app.tenant_id` set, only that operator's rows are visible;
   - an `UPDATE` on `audit_event` is refused (append-only);
   - the API, pointed at it (`PGDATABASE=catalogue_restore`), answers `/ready` and a TMF620 `productOffering` list with the expected offerings.
5. **Switch over:** stop the API, rename the databases (`ALTER DATABASE catalogue_db RENAME TO catalogue_db_old; ALTER DATABASE catalogue_restore RENAME TO catalogue_db;`) or change `PGDATABASE`, start the API, and check `/ready`. Keep the old database until the restored one has run for a while.
6. Changes made after the backup are lost. The audit log of the restored database shows the last change it contains: tell the people affected what to enter again.

API keys, roles and sign-in sessions come back as they were at backup time: a key revoked after the backup is **active again** in the restored copy. Revoke it again (`npm run apikey:revoke`) before switching over.

### Restore drills

Restore the latest backup into a scratch database with the steps above, at least every quarter and after any change to the backup job, then drop the scratch database. Record each drill here.

| Date | Backup | Restore | Checks | Result |
|---|---|---|---|---|
| 2026-12-22 | `catalogue_db-2026-12-21-before-024.dump` (266 KB, PostgreSQL 18.6, 454 entries) into scratch `catalogue_restore_drill` on the development server | 1.0 s, no errors; migration 024 then applied by `db:migrate` | 33 tables, 28 with RLS, 65 triggers and every row count above equal to the source; app role saw one operator only (16 offerings, 0 from others); audit `UPDATE` refused; API `/ready` 200 and TMF620 list 200 | **Passed.** Scratch database dropped. Times are for a small development database; repeat on production-sized data once hosting is chosen. |
