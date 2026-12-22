# Configuration reference

<!-- Generated from backend/env/variables.ts by `npm run config:docs`: edit that file, not this one. -->

The backend reads these environment variables at startup, and `backend/.env` when present (real environment
variables win). An invalid value stops the process with every problem listed; `npm run config:check` prints
the effective configuration with secrets masked, where each value came from, and warnings.

**Secrets** (marked 🔒) can also be read from a file: set `NAME_FILE=/path/to/file` instead of `NAME`, the
convention of Docker secrets, Kubernetes and Azure Key Vault mounts.

Hosted databases (Neon, Supabase and others): [hosted-postgres.md](hosted-postgres.md). Sign-in modes: [access-control.md](access-control.md).

## Database

| Variable | Description | Format | Default |
|---|---|---|---|
| `DATABASE_URL` 🔒 | Connection URL. With a URL set, the PG* connection settings below are ignored. Neon, Supabase and other hosted servers: docs/hosted-postgres.md. | postgres:// URL | — |
| `DATABASE_URL_UNPOOLED` 🔒 | Direct connection URL; preferred over DATABASE_URL. Set by Vercel's Neon integration. | postgres:// URL | — |
| `POSTGRES_URL_NON_POOLING` 🔒 | Direct or session connection URL; preferred over DATABASE_URL. Set by Vercel's Supabase and Neon integrations. | postgres:// URL | — |
| `POSTGRES_URL` 🔒 | Connection URL, used last. Known transaction poolers are switched to a session connection automatically. | postgres:// URL | — |
| `PGHOST` | Server host, when no URL is set. | text | localhost |
| `PGPORT` | Server port. The PostgreSQL started by docker-compose.yml is published on 5433. | whole number 1–65535 | 5432 |
| `PGUSER` | User name. | text | postgres |
| `PGPASSWORD` 🔒 | Password. | text | — |
| `PGDATABASE` | Database name, when no URL is set. | text | catalogue_db |
| `PGSSLMODE` | TLS mode when the URL has no sslmode. Every mode except disable and no-verify checks the certificate. | disable \| allow \| prefer \| require \| verify-ca \| verify-full \| no-verify | on for Neon and Supabase, off otherwise |
| `PGSSLROOTCERT` | File holding the CA certificate of a provider with a private CA. | text | — |
| `DATABASE_CA_CERT` | The same CA certificate as PEM text (\\n escapes allowed), for platforms without files (Supabase, RDS, Aiven). | text | — |
| `PGPOOL_MAX` | Database connections per API process. | whole number 1–200 | 10 (3 on serverless platforms) |
| `PG_CONNECT_TIMEOUT_MS` | How long to wait for a connection; hosted databases that scale to zero need a few seconds to wake. | whole number 1000–120000 | 15000 |
| `PG_STATEMENT_TIMEOUT_MS` | Longest a single query may run. | whole number 1000–3600000 | 30000 |
| `DB_APP_ROLE` | Role each API request runs as, so row-level security confines it to one operator (migration 023). Empty switches that off: diagnosis only, never in production. | role name, or empty to switch off | catalogue_app |

## HTTP

| Variable | Description | Format | Default |
|---|---|---|---|
| `NODE_ENV` | production turns on the production safeguards (no open or dev sign-in, Secure cookies, HSTS, hidden /metrics). | development \| production \| test | development |
| `PORT` | HTTP port. | whole number 1–65535 | 3000 |
| `PUBLIC_BASE_URL` | Externally visible base URL for API href values and secure cookies. Derived from each request when unset. | http(s) URL | — |
| `BASE_URL` | **Deprecated:** use PUBLIC_BASE_URL. Old name of PUBLIC_BASE_URL. | http(s) URL | — |
| `CORS_ORIGINS` | Extra browser origins allowed to call the API. The bundled apps are same-origin and need none. | comma-separated origins | — |
| `TRUST_PROXY` | Proxies trusted to set X-Forwarded-* (client address, https): true, false, a hop count, or addresses and subnets. | true \| false \| hop count \| addresses | loopback (every hop on Vercel) |
| `LOG_LEVEL` | Lowest level written to the log. | debug \| info \| warn \| error \| silent | info (silent in tests) |

## Authentication

| Variable | Description | Format | Default |
|---|---|---|---|
| `AUTH_MODE` | How callers are identified. dev: "sign in as" a demo person (development). oidc: Microsoft Entra ID. keys: API keys only. demo: public read-only demo. open: no sign-in, x-tenant-id trusted (development, opt-in). docs/access-control.md. | dev \| oidc \| keys \| demo \| open | dev; keys when API_KEYS is set; required in production |
| `API_KEYS` 🔒 | Development and tests only (refused in production): plain-text keys for local tools. Real integrations use keys created with npm run apikey:create, stored only as hashes. | &lt;key>:&lt;tenant uuid>:&lt;admin\|reader>, separated by ; | — |
| `ENTRA_TENANT_ID` | Microsoft Entra tenant; sets OIDC_ISSUER to https://login.microsoftonline.com/&lt;id>/v2.0. docs/entra-id-setup.md. | text | — |
| `OIDC_ISSUER` | OpenID Connect issuer, instead of ENTRA_TENANT_ID. | http(s) URL | — |
| `OIDC_CLIENT_ID` | Application (client) id of the app registration. | text | — |
| `OIDC_CLIENT_SECRET` 🔒 | Client secret of the app registration. | text | — |
| `OIDC_REDIRECT_URI` | Where the provider sends people back; https in production. | http(s) URL | — |
| `OIDC_SCOPES` | Scopes requested at sign-in. | text | openid profile email |
| `OIDC_PROVIDER_NAME` | Name on the sign-in button. | text | Microsoft |
| `SESSION_SECRET` 🔒 | Signs the short-lived sign-in state cookie. Required with AUTH_MODE=oidc in production and on more than one instance; random per process otherwise. | at least 32 characters | — |
| `SESSION_IDLE_MINUTES` | Console sessions end after this long without activity. | whole number 1–1440 | 30 |
| `SESSION_ABSOLUTE_HOURS` | Console sessions end this long after sign-in. | whole number 1–720 | 12 |
| `FOUR_EYES_ON_RELEASE` | false lets someone who changed a version still release it. Approval always needs a second person. | true or false | true |

## Public demo

| Variable | Description | Format | Default |
|---|---|---|---|
| `DEMO_TENANT_IDS` | Operators AUTH_MODE=demo serves; every other operator is refused. docs/deploy-vercel.md. | comma-separated UUIDs | the three seeded demo operators |

## Operations

| Variable | Description | Format | Default |
|---|---|---|---|
| `METRICS_TOKEN` 🔒 | Bearer token Prometheus sends to read /metrics. Without it /metrics is hidden in production. docs/operations.md. | text | — |
| `RATE_LIMIT_PER_MINUTE` | API requests one client IP may make per minute (all APIs and sign-in together); 0 turns the limit off. Per server process. | whole number 0–1000000 | 1200 |
| `RATE_LIMIT_QUOTE_PER_MINUTE` | Price quotes (POST /api/internal/quote) one client IP may run per minute, on top of RATE_LIMIT_PER_MINUTE; 0 turns it off. | whole number 0–1000000 | 300 |
| `RATE_LIMIT_SIGNIN_PER_MINUTE` | Sign-in attempts (/auth/login, /auth/callback, /auth/dev-login) one client IP may make per minute; 0 turns it off. | whole number 0–1000000 | 30 |
| `LOG_SLOW_QUERY_MS` | Queries slower than this are logged as warnings and counted in /metrics. | whole number 0–600000 | 500 |

## Scripts

| Variable | Description | Format | Default |
|---|---|---|---|
| `API_KEY` 🔒 | npm run smoke: the API key to call with. Without it the smoke test sends SMOKE_TENANT_ID. | text | — |
| `SMOKE_TENANT_ID` | npm run smoke: the operator to read when no API_KEY is set. | text | 17000000-0000-4000-a000-000000000000 |
| `LOAD_BASE_URL` | npm run load-test: server to load (or --url). | text | http://localhost:3000 |
| `LOAD_API_KEY` 🔒 | npm run load-test: a reader API key (or --key). | text | — |
| `LOAD_CONNECTIONS` | npm run load-test: concurrent clients (or --connections). | text | 25 |
| `LOAD_DURATION` | npm run load-test: seconds per scenario (or --duration). | text | 20 |

## Tests

| Variable | Description | Format | Default |
|---|---|---|---|
| `TEST_DATABASE_URL` 🔒 | npm test: the database the tests use; never the configured one. | postgres:// URL | — |
| `PGDATABASE_TEST` | npm test: database name when TEST_DATABASE_URL is not set; created automatically. | text | catalogue_test |

## Set by the platform

| Variable | Description | Format | Default |
|---|---|---|---|
| `VERCEL` | Set by Vercel: smaller connection pools; trusts the Vercel edge as proxy. | text | — |
| `AWS_LAMBDA_FUNCTION_NAME` | Set by AWS Lambda: smaller connection pools. | text | — |
| `NETLIFY` | Set by Netlify: smaller connection pools. | text | — |
