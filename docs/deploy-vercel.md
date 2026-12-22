# Deploying a read-only demo on Vercel

This puts the whole catalogue on Vercel as one serverless function: the TMF620 and TMF674 APIs, the
quote API, the admin console, the catalogue viewer, and interactive API docs. In `AUTH_MODE=demo`
anyone can read the three demo operators and run quotes; every write is refused.

| Path | What visitors see |
|---|---|
| `/docs/` | Interactive API docs (Swagger UI). The India operator is pre-selected; **Try it out** works |
| `/openapi.json` | The OpenAPI 3.1 description, for Postman, code generators and API tools |
| `/viewer/` | The catalogue as a CRM sees it, over the TMF APIs only |
| `/admin/` | The administration console, read-only |

> **Licence.** Hosting this where others can reach it needs the copyright holder's permission (see `LICENSE`).

## How it fits together

- `vercel.json` installs and compiles `backend/` (`npm run build` → `backend/dist`), then sends every
  path to `api/index.js`, which exports the Express app. The static output folder is empty on purpose,
  so no repository file is ever served directly; the app serves its own pages with its security headers.
- The database is ordinary PostgreSQL 14+. Use a database that holds **only the demo data**.
- Nothing runs migrations on Vercel. You load the schema and demo data once, from your computer.

## 1. Create the database

Any hosted PostgreSQL 14+ works; provider details are in [hosted-postgres.md](hosted-postgres.md).
On Vercel: **Storage → Create → Neon** (or **Supabase**), in the region nearest your Vercel functions.
Connecting it to the project sets the connection variables for you, and the app picks the right one
(the direct or session connection, never a transaction pooler).

Supabase only: also set `DATABASE_CA_CERT` to Supabase's CA certificate (see hosted-postgres.md).

## 2. Load the schema and the demo data (from your computer)

From `backend/`, with the direct connection string (Neon: the host *without* `-pooler`; Supabase:
the session pooler on port 5432):

```bash
npm ci
DATABASE_URL="postgres://USER:PASSWORD@HOST/DB?sslmode=require" npm run db:migrate
DATABASE_URL="postgres://USER:PASSWORD@HOST/DB?sslmode=require" npm run db:seed
```

PowerShell:

```powershell
$env:DATABASE_URL = "postgres://USER:PASSWORD@HOST/DB?sslmode=require"
npm run db:migrate
npm run db:seed
npm run db:check
Remove-Item Env:DATABASE_URL
```

`db:migrate` also lets the database user switch to `catalogue_app`, the role row-level security is
built on, and keeps the provider's HTTP data API away from the tables (migration 024). `db:check`
should end with **Ready.**

## 3. Create the Vercel project

1. **Add New → Project**, import the GitHub repository. Leave **Root Directory** as the repository root
   and **Framework Preset** as *Other*; `vercel.json` supplies the build settings.
2. **Environment Variables** (Production, and Preview if you want preview deployments to work):

| Name | Value | Why |
|---|---|---|
| `AUTH_MODE` | `demo` | Public read-only mode. Without it the API refuses to start in production |
| *database URL* | set by the Neon or Supabase integration | Otherwise set `DATABASE_URL` to the direct (or session-pooler) string |
| `DATABASE_CA_CERT` | Supabase only: the CA certificate | Supabase signs with its own authority ([hosted-postgres.md](hosted-postgres.md)) |
| `NODEJS_HELPERS` | `0` | Gives Express the plain Node request, which is how the app was tested |
| `DEMO_TENANT_IDS` | *(optional)* | Comma-separated operator ids to serve. Default: the three seeded demo operators |

The pool size is chosen for serverless automatically (3 connections per instance; `PGPOOL_MAX` overrides).

Rate limits (`RATE_LIMIT_*`, [operations.md](operations.md#3-rate-limits)) are counted per serverless instance, so on a public demo also add a rate-limit rule in **Vercel → Firewall** for a limit that holds across instances.

`NODE_ENV=production` is set by Vercel, so `API_KEYS` is refused there. If a system needs a key against the hosted database, create one with `npm run apikey:create` (stored only as a hash; see [access-control.md](access-control.md#apis-systems)).

3. **Deploy.** Under **Settings → Functions**, the region should match the database region.

## 4. Check it

```bash
curl https://YOUR-PROJECT.vercel.app/ready
curl -H "x-tenant-id: 37000000-0000-4000-a000-000000000000" "https://YOUR-PROJECT.vercel.app/productCatalogManagement/v5/productOffering?limit=2"
```

Or run the smoke checks from `backend/`: `npm run smoke -- https://YOUR-PROJECT.vercel.app` (reads only).

Then open `/docs/`, choose an operation, **Try it out**, **Execute**. A write such as
`POST /productSpecification` should answer 403.

## 5. Add the link to the README

Replace the placeholder under **Live demo** in `README.md` with your URL.

## Keeping it healthy

- **Abuse.** The app has no rate limiting of its own. In Vercel, **Firewall → Rules**, add a rate-limit
  rule (for example 120 requests per minute per IP, and a lower one for `/api/internal/quote`).
- **Data.** The demo is read-only, so the demo data does not drift. To reset it anyway, run `db:seed` again.
- **Metrics.** `/metrics` is hidden in production unless `METRICS_TOKEN` is set.
- **Cold starts.** The first request after a quiet period takes a little longer while the function starts.
- **Updates.** Every push to the production branch redeploys. A release with new migrations needs step 2
  (`db:migrate`) against the demo database before or right after it deploys.
