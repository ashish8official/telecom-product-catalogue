# Hosted PostgreSQL (Neon, Supabase and others)

The same build runs against a local PostgreSQL, Neon, Supabase or any other PostgreSQL 14+. The
connection is worked out from the environment at startup (`backend/db/connection.ts`); nothing in
the code is provider-specific.

## Quick start

1. Put the provider's connection string in an environment variable (see *Which connection string*).
2. From `backend/`: `npm run db:migrate`, then `npm run db:seed` (demo data, optional).
3. `npm run db:check` prints a read-only readiness report and exits non-zero when something must be fixed.

```
Checking neondb (read-only):
    connection  from DATABASE_URL_UNPOOLED: ep-cool-1.eu-central-1.aws.neon.tech:5432/neondb (neon)
ok  TLS         encrypted (TLSv1.3), sslmode=verify-full
    server      PostgreSQL 17.5, user neondb_owner
ok  migrations  all 23 applied
ok  app role    neondb_owner can switch to catalogue_app
Ready.
```

## What happens automatically

| Concern | Behaviour |
|---|---|
| **Which connection string** | The first that is set of `DATABASE_URL_UNPOOLED`, `POSTGRES_URL_NON_POOLING`, `DATABASE_URL`, `POSTGRES_URL`; otherwise `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`. Direct-connection names come first: they are what Vercel's Neon and Supabase integrations set |
| **Transaction poolers** | Row-level security keeps the operator in session settings on the request's connection, which a transaction pooler loses. A Neon `-pooler` host is switched to its direct host, and Supabase port 6543 to its session pooler on 5432; the change is logged. A URL with `pgbouncer=true` is refused |
| **TLS** | `sslmode` from the URL, else `PGSSLMODE`. When neither is set: on and verified for Neon and Supabase, off otherwise. `require`, `verify-ca` and `verify-full` all verify the certificate; only `sslmode=no-verify` skips that (and says so in the log) |
| **Private CA** | `DATABASE_CA_CERT` (PEM text; `\n` escapes allowed, for platforms whose variables are one line) or `PGSSLROOTCERT` / `sslrootcert=` (a file) |
| **Pool size** | 10 per process; 3 on serverless platforms (Vercel, AWS Lambda, Netlify), where many instances each keep a pool. `PGPOOL_MAX` overrides |
| **Waking databases** | Connection timeout 15 s, as Neon computes that scaled to zero take a moment to start. `PG_CONNECT_TIMEOUT_MS` overrides |
| **Existing database** | `db:migrate` uses the database in the URL as it is; it only creates one when it does not exist (local servers) |
| **Row-level-security role** | Migration 023 creates `catalogue_app`. After migrating, `db:migrate` checks that the login user may switch to it and grants it when needed (the user created the role, so it may). If it cannot, it prints the `GRANT` an administrator must run |
| **Provider HTTP APIs** | Migration 024 removes every grant the provider API roles (`anon`, `anonymous`, `authenticated`) have on the catalogue tables, now and for later tables. Without it, Supabase's public API key could read people's emails and forge sign-in sessions |

The tests never use these variables: they use `TEST_DATABASE_URL` or the `PG*` variables only.

## Providers

### Neon (also Vercel Storage → Neon)

- Use the **direct** connection string (host without `-pooler`). A pooled one is switched automatically.
- TLS works out of the box (public certificate authority).
- The owner role (for example `neondb_owner`) can create `catalogue_app` and is granted it by `db:migrate`.
- If you turn on Neon's Data API, migration 024 already keeps its roles away from the tables.

### Supabase

- Use the **session pooler** string (`…pooler.supabase.com:5432`, user `postgres.<project-ref>`). The
  direct host `db.<project-ref>.supabase.co` is IPv6-only unless you buy the IPv4 add-on, and Vercel
  cannot reach IPv6 addresses. A transaction pooler string (port 6543) is switched to 5432 automatically.
- TLS: Supabase signs its certificates with its own authority. Download it under **Project Settings →
  Database → SSL configuration** and put its contents in `DATABASE_CA_CERT`. Without it, connections fail
  with *self-signed certificate in certificate chain*. (`sslmode=no-verify` also works, but does not
  protect against an impostor server.)
- Data API: Supabase publishes the `public` schema over HTTP. Migration 024 revokes its roles' access to
  the catalogue tables. You can also turn the Data API off (**Project Settings → Data API**) if nothing
  else uses this project.
- Use a project (or at least a database) for the catalogue alone.

### Others

| Provider | Notes |
|---|---|
| Azure Database for PostgreSQL | Add `?sslmode=require`; its certificate is publicly trusted |
| Amazon RDS / Aurora | Add `?sslmode=verify-full` and the RDS CA bundle in `DATABASE_CA_CERT` |
| DigitalOcean, Aiven | Add `?sslmode=verify-full` and the provider's CA certificate in `DATABASE_CA_CERT` |
| Render, Railway, Crunchy Bridge and others | Use the external connection string with `?sslmode=require`; add `DATABASE_CA_CERT` if the certificate is not publicly trusted |
| PgBouncer / pgcat / Supavisor in front of any server | Session pooling only. Transaction pooling breaks row-level security |

If the login user is not allowed to create roles, an administrator runs migration 023's role creation
once (`CREATE ROLE catalogue_app NOLOGIN`) and grants it to that user.

## Troubleshooting

| Message | Cause and fix |
|---|---|
| `self-signed certificate in certificate chain` | The provider uses a private CA: set `DATABASE_CA_CERT` |
| `permission denied to set role "catalogue_app"` | Run `npm run db:migrate` (it grants the role), or `GRANT catalogue_app TO "<user>";` |
| `… marked pgbouncer=true (a transaction pooler)` | Use the direct or session-pooler URL, for example `POSTGRES_URL_NON_POOLING` |
| `timeout expired` on the first request | The database was asleep; retry, or raise `PG_CONNECT_TIMEOUT_MS` |
| `database connection adjusted` in the log | Information: a pooler URL was switched to a session connection |
