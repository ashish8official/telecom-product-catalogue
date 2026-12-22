# Telecom Product Catalogue

[![CI](https://github.com/ashish8official/telecom-product-catalogue/actions/workflows/ci.yml/badge.svg)](https://github.com/ashish8official/telecom-product-catalogue/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ashish8official/telecom-product-catalogue/actions/workflows/codeql.yml/badge.svg)](https://github.com/ashish8official/telecom-product-catalogue/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/ashish8official/telecom-product-catalogue/badge)](https://securityscorecards.dev/viewer/?uri=github.com/ashish8official/telecom-product-catalogue)
[![Release](https://img.shields.io/github/v/release/ashish8official/telecom-product-catalogue?sort=semver)](https://github.com/ashish8official/telecom-product-catalogue/releases)
[![Docs](https://github.com/ashish8official/telecom-product-catalogue/actions/workflows/docs.yml/badge.svg)](https://ashish8official.github.io/telecom-product-catalogue/)

A multi-tenant, multi-market product catalogue for telecom operators. It defines **what can be sold, to whom, where and for how much**, and publishes it through **TM Forum Open APIs** (TMF620, TMF674), so any CRM, order-management or billing system can use it without knowing the internal schema.

It covers commercial configuration only. Subscribers, usage and provisioning belong to the systems around it.

> **Proprietary, source-available.** The code is public so that it can be evaluated. It is **not open source**: you may read it and run it locally to evaluate it, but you may not use, copy, modify or redistribute it without written permission. See [LICENSE](LICENSE) and [Licence and contact](#licence-and-contact).

![Administration overview](docs/images/admin-overview.jpg)

## Live demo

A public, read-only deployment: **_link coming soon_** <!-- Replace with the deployment URL, e.g. https://your-project.vercel.app -->

| Open | To |
|---|---|
| `/docs/` | Try the TMF620, TMF674 and quote APIs in the browser (interactive API docs) |
| `/viewer/` | Browse plans and prices the way a CRM sees them |
| `/admin/` | Look around the administration console (read-only) |
| `/openapi.json` | Import the API description into Postman or a code generator |

Reads and quotes work for the three demo operators; changes are refused. To host your own: [docs/deploy-vercel.md](docs/deploy-vercel.md).

## Highlights

- **Versioned catalogues.** Every change is prepared in a draft, approved, then released. Released versions are locked by the database, not just the UI. A new version starts as a copy of the current one, and releasing it replaces the old one for every consumer.
- **Pricing that follows your market structure.** Prices are set per offering, charge and market, and flow down the market tree: a national price covers every region below it unless a region has its own.
- **Special prices.** Subscriber, account and market prices override the list price without changing it.
- **Rich charge logic.** Charges stack by priority and can be fixed amounts or a percentage of earlier charges. Tax and general-ledger codes come with every price line.
- **Eligibility.** Rules such as "corporate accounts only" or "KYC verified", each validated against a JSON Schema. Markets can be excluded, and exclusions cover every market below.
- **Standards-based integration.** TMF620 Product Catalog and TMF674 Geographic Site APIs with paging, field selection and the TMF error format. Internal table names never leak into the APIs.
- **Multi-tenant by design.** `tenant_id` on every row, foreign keys that cannot cross tenants, and PostgreSQL row-level security: each request can only see and change its own operator's rows, even if a query forgets to filter.
- **Roles, review and a full change history.** Sign-in with Microsoft Entra ID; seven standard roles; a permission on every route. Every change is recorded with who made it and the old and new values. Nobody can approve or release a version they changed (four-eyes).
- **Ready to operate.** Prometheus metrics with alert rules and a Grafana dashboard, slow-query warnings, and a load test with response-time targets.
- **Two web apps, no build step.** An administration console with global search, keyboard shortcuts, sortable tables and a price simulator, and a catalogue viewer that uses only the public APIs, as an external CRM would.
- **English and Hindi.** Both web apps switch between English and Hindi from the top bar. Interface text only; catalogue data and the APIs are unchanged. More languages need only a new dictionary file.
- **Exact money.** Amounts are `NUMERIC(16,6)` in PostgreSQL and fixed-point in the engine. Floating point never touches a price.

| Search anything (`Ctrl K`) | Offering detail |
|---|---|
| ![Command palette](docs/images/admin-search.jpg) | ![Offering page](docs/images/admin-offering.jpg) |
| **Markets: India and its 22 telecom circles** | **Catalogue viewer (TMF APIs only)** |
| ![Market tree](docs/images/admin-markets.jpg) | ![Viewer](docs/images/viewer.jpg) |
| **Review: the approver sees who changed the draft** | **Activity: every change, with who and when** |
| ![Version under review with the four-eyes note and history](docs/images/admin-version-review.jpg) | ![Activity page](docs/images/admin-activity.jpg) |

## Who this is for

| You are | Start with |
|---|---|
| **Telecom product owner** | [Highlights](#highlights), the screenshots, and the [user guide](docs/user-guide.md): versioned catalogues, market pricing, special prices, eligibility, four-eyes release |
| **BSS/OSS or solution architect** | [Architecture](#architecture), [TM Forum alignment](docs/tmforum-alignment.md), [APIs](#apis) and [access control](docs/access-control.md) |
| **Engineering manager or recruiter** | [Engineering quality](#engineering-quality), [Operations](#operations) and the CI workflows in `.github/workflows/` |
| **Potential partner** | [Roadmap](#roadmap) and [Licence and contact](#licence-and-contact) |

## Quick start

You need **Node.js 22** (see `.nvmrc`; 20 or newer works) and **PostgreSQL 14+**. All commands run from the repository root.

```bash
npm run setup
```

```bash
cp backend/.env.example backend/.env
```

Set your PostgreSQL connection in `backend/.env` (`npm run config:check` shows what is used), then create the tables, load the demo data and start:

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

```bash
npm run dev
```

| App | URL |
|---|---|
| Administration console | http://localhost:3000/admin/ |
| Catalogue viewer | http://localhost:3000/viewer/ |
| Interactive API docs | http://localhost:3000/docs/ (description: `/openapi.json`) |
| TMF620 API | http://localhost:3000/productCatalogManagement/v5/productOffering |
| TMF674 API | http://localhost:3000/geographicSiteManagement/v5/geographicSite |

The port comes from `PORT` in `backend/.env` (default 3000). A **Docker** setup is included; it reads the same `backend/.env` and listens on 127.0.0.1 only:

```bash
docker compose up --build
```

```bash
docker compose exec api node dist/scripts/db.js seed
```

No local PostgreSQL? `npm run test:docker` runs every test suite in Docker.

### Try the roles with demo people

Out of the box (`AUTH_MODE=dev`) you sign in as one of the demo people that `npm run db:seed` creates. On `/admin/`, choose one:

| Person | Roles | Try this |
|---|---|---|
| Priya Product (`product@demo.local`) | Product manager | Edit an offering in the India v2 draft |
| Rahul Pricing (`pricing@demo.local`) | Pricing manager | Change a price in the same draft |
| Amina Approver (`approver@demo.local`) | Approver | Approve the draft. Allowed, because she did not change it |
| Kofi Release (`release@demo.local`) | Release manager | Release the approved version |
| Fatima Finance, Vikram Viewer, Asha Admin | Finance, Viewer, Operator admin | See how the console changes with the role |
| Demo – all roles (`everything@demo.local`) | All of them | Edit a draft, then notice that Approve is gone (four-eyes) |

For real sign-in with Microsoft Entra ID, set `AUTH_MODE=oidc` ([setup guide](docs/entra-id-setup.md)).

### Upgrading a database created before the migration runner

Back up first (`pg_dump -Fc`), then record what is already applied, once:

```bash
npm run db:baseline -- 016
```

```bash
npm run db:migrate
```

Migration 023 creates the database role `catalogue_app` that row-level security is built on. The user that runs migrations needs the right to create roles (a superuser does). Locally one superuser login is fine. In production the API should use its own login: not a superuser, a member of `catalogue_app`, with `BYPASSRLS`; migrations keep the owner login (see [docs/operations.md §1, "Database logins"](docs/operations.md#database-logins) and, for Neon or Supabase, [docs/hosted-postgres.md](docs/hosted-postgres.md)).

## Demo data

`npm run db:seed` creates three independent operators. Pick one from the connection menu in either app.

| Operator | Tenant ID | What it shows |
|---|---|---|
| **Africa Telecom** | `17000000-0000-4000-a000-000000000000` | 12 countries in 12 currencies with local VAT. IoT and consumer plans, a percentage discount, city-level special prices, a market exclusion. |
| **India Telecom** | `37000000-0000-4000-a000-000000000000` | India → circle categories (Metro, A, B, C) → all 22 telecom circles. National prices with metro overrides, a Category C price, GST 18%, KYC eligibility, a draft tariff revision. |
| **Northwind Mobile** | `27000000-0000-4000-a000-000000000000` | One US plan. Shows that operators never see each other's data. |

Details: [docs/seed-fixture.md](docs/seed-fixture.md).

## Using the administration console

| Area | What you do there |
|---|---|
| **Overview** | See what is live, what needs attention (drafts, approved versions), and jump to common tasks |
| **Catalogues** | Create versions (empty or copied), follow the Draft → Approved → Released → Retired lifecycle |
| **Offering page** | Charges, prices per market, special prices, eligibility rules, availability, combination rules, network services, categories |
| **Price simulator** | Exactly what a customer pays, and why: availability, eligibility, every charge, special prices, tax and GL account |
| **Reference data** | Products, charges, network services, markets, currencies, eligibility rules, tax, GL accounts, categories, each with edit and delete |
| **Activity** (*Governance*) | Every change in the operator: who, when, what, with old and new values; filter by person, area and dates |

Anything still in use cannot be deleted, and anything a released version depends on cannot be changed. The reason is shown in the form.

**Roles and review.** The console shows only what your roles allow. Changes are prepared in a draft, approved by someone who did not change it, and released by a release manager. Version and offering pages have a **History** panel. Step by step: [docs/user-guide.md](docs/user-guide.md).

### Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl K` / `⌘ K` | Search everything: pages, versions, offerings, products, charges, markets |
| `/` | Filter the list on the current page |
| `N` | Open the next "add" form on the page |
| `G` | Go to the overview |
| `Esc` | Close a form, dialog or panel |
| `?` | Show all shortcuts |

Tables sort by clicking a column header. A light, dark or system theme can be chosen from the top bar.

## APIs

The easiest way to explore them is the interactive docs at `/docs/` on a running server.

Every request names its operator (tenant). Systems such as a CRM send `x-api-key: <key>` (or `Authorization: Bearer <key>`): the key decides the operator and whether the caller may write, and works in every mode. People use the console with Entra ID sign-in (`AUTH_MODE=oidc`), or as demo people in development (`AUTH_MODE=dev`, the default). Every route needs a permission; a refusal (403) names the one that was missing.

For quick experiments with `curl`, opt in to `AUTH_MODE=open` in `backend/.env` (development only): the operator is then just a header.

```bash
curl -H "x-tenant-id: 37000000-0000-4000-a000-000000000000" "http://localhost:3000/productCatalogManagement/v5/productOffering"
```

The examples below use that header; with an API key, send `x-api-key` instead.

### TMF620 Product Catalog Management v5

| Resource | Operations |
|---|---|
| `productSpecification` | GET, POST, PATCH, DELETE |
| `productOffering` | GET, POST, PATCH, DELETE |
| `productOfferingPrice` | GET (resolved for a market, subscriber, account and date) |
| `catalog`, `category` | GET |

Prices for one offering in Bihar & Jharkhand, which inherits India's price plus the Category C special price:

```bash
curl -H "x-tenant-id: 37000000-0000-4000-a000-000000000000" "http://localhost:3000/productCatalogManagement/v5/productOfferingPrice?productOffering.id=37000000-0000-4000-a000-000000000070&marketId=37000000-0000-4000-a000-000000000028"
```

Reads return the **published** version by default. Send `x-catalogue-version-id` to read a specific version, such as a draft under test.

### TMF674 Geographic Site Management v5 (read-only)

Lists every market with its parent, in tree order, including markets that inherit their prices. This example lists the Category C circles:

```bash
curl -H "x-tenant-id: 37000000-0000-4000-a000-000000000000" "http://localhost:3000/geographicSiteManagement/v5/geographicSite?siteRelationship.id=37000000-0000-4000-a000-000000000005"
```

Both APIs follow TMF630: `offset` / `limit` paging with `X-Total-Count`, `?fields=` selection, and the TMF `Error` shape.

### Full quote (internal API)

```bash
curl -X POST -H "x-tenant-id: 37000000-0000-4000-a000-000000000000" -H "content-type: application/json" -d '{"offering_id":"37000000-0000-4000-a000-000000000073","market_id":"37000000-0000-4000-a000-000000000016","context":{"kyc_status":"VERIFIED"}}' http://localhost:3000/api/internal/quote
```

## How a price is worked out

1. **Can it be sold here?** Market exclusions cover child markets, and the offering's eligibility rules are checked against the customer.
2. **Which charges apply?** Charges are taken in priority order; a replacing charge clears the ones before it.
3. **Which price?** The market's own price, else the nearest parent market's.
4. **Any special price?** Subscriber, then account, then market (the nearest wins), then the list price.
5. **Percentages and tax.** Percentage charges apply to the charges before them. Tax comes from the market or its parents, and GL codes are attached.

See [docs/pricing-engine.md](docs/pricing-engine.md) and [docs/resolution-engine.md](docs/resolution-engine.md).

## Architecture

```mermaid
flowchart LR
    CRM[CRM / Order management / Billing] -- TMF620 + TMF674 --> ADP
    VIEW[Catalogue viewer] -- TMF620 + TMF674 --> ADP
    ADMIN[Administration console] -- internal API --> AUTH
    IDP[Microsoft Entra ID] -. sign-in .-> AUTH
    PROM[Prometheus + Grafana] -. /metrics .-> API
    subgraph API[Node.js + Express]
        AUTH[Sign-in · API keys<br/>permission per route]
        ADP[TM Forum adapters<br/>translation only]
        INT[Internal API]
        SVC[Services<br/>lifecycle · four-eyes · rules · resolution engine]
        REPO[Repositories<br/>tenant-scoped SQL]
        AUTH --> INT
        ADP --> SVC
        INT --> SVC
        SVC --> REPO
    end
    REPO -- one connection per request, as catalogue_app --> DB[(PostgreSQL<br/>row-level security · audit triggers<br/>immutability triggers · resolve_price)]
```

A modular monolith. The TM Forum adapters are the only surface other systems use: they translate and contain no business rules. Business rules live in the services and are backed by database constraints and triggers, so they hold for every writer:
- the database records every change in the audit log;
- row-level security keeps each operator's data apart;
- released versions cannot be edited.

More in [docs/architecture.md](docs/architecture.md).

## Operations

| What | How |
|---|---|
| Health | `GET /health` (process up), `GET /ready` (database reachable) |
| Metrics | `GET /metrics` in Prometheus format: requests and response times per route, errors, refusals, database pool and query times, slow queries |
| Alerts and dashboard | `docker/monitoring/`: Prometheus with 8 alert rules, Alertmanager, and a ready-made Grafana dashboard (`docker compose up -d` there) |
| Logs | JSON lines with request id, operator, status and duration; slow queries as warnings |
| Load test | `npm run load-test`: offering list and read, price list and quote, each with a response-time target |

Baseline on a developer laptop (one API process, 25 concurrent clients): 320–770 requests/s per scenario, 97.5% of requests answered within 60–123 ms, no errors. Details, alert runbook and production notes: [docs/operations.md](docs/operations.md).

## Configuration

Set in `backend/.env` (start from `backend/.env.example`) or as environment variables. Invalid values stop the server with every problem listed.

<!-- config-table:start -->
<!-- Generated from backend/env/variables.ts by `npm run config:docs`: edit that file, not this one. -->

| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | Connection URL. With a URL set, the PG* connection settings below are ignored. Neon, Supabase and other hosted servers: docs/hosted-postgres.md. | — |
| `PGHOST` | Server host, when no URL is set. | localhost |
| `PGPORT` | Server port. The PostgreSQL started by docker-compose.yml is published on 5433. | 5432 |
| `PGUSER` | User name. | postgres |
| `PGPASSWORD` | Password. | — |
| `PGDATABASE` | Database name, when no URL is set. | catalogue_db |
| `PGSSLMODE` | TLS mode when the URL has no sslmode. Every mode except disable and no-verify checks the certificate. | on for Neon and Supabase, off otherwise |
| `DATABASE_CA_CERT` | The same CA certificate as PEM text (\\n escapes allowed), for platforms without files (Supabase, RDS, Aiven). | — |
| `PGPOOL_MAX` | Database connections per API process. | 10 (3 on serverless platforms) |
| `NODE_ENV` | production turns on the production safeguards (no open or dev sign-in, Secure cookies, HSTS, hidden /metrics). | development |
| `PORT` | HTTP port. | 3000 |
| `PUBLIC_BASE_URL` | Externally visible base URL for API href values and secure cookies. Derived from each request when unset. | — |
| `CORS_ORIGINS` | Extra browser origins allowed to call the API. The bundled apps are same-origin and need none. | — |
| `TRUST_PROXY` | Proxies trusted to set X-Forwarded-* (client address, https): true, false, a hop count, or addresses and subnets. | loopback (every hop on Vercel) |
| `LOG_LEVEL` | Lowest level written to the log. | info (silent in tests) |
| `AUTH_MODE` | How callers are identified. dev: "sign in as" a demo person (development). oidc: Microsoft Entra ID. keys: API keys only. demo: public read-only demo. open: no sign-in, x-tenant-id trusted (development, opt-in). docs/access-control.md. | dev; keys when API_KEYS is set; required in production |
| `API_KEYS` | Development and tests only (refused in production): plain-text keys for local tools. Real integrations use keys created with npm run apikey:create, stored only as hashes. | — |
| `FOUR_EYES_ON_RELEASE` | false lets someone who changed a version still release it. Approval always needs a second person. | true |
| `DEMO_TENANT_IDS` | Operators AUTH_MODE=demo serves; every other operator is refused. docs/deploy-vercel.md. | the three seeded demo operators |
| `METRICS_TOKEN` | Bearer token Prometheus sends to read /metrics. Without it /metrics is hidden in production. docs/operations.md. | — |

Every variable, with formats and defaults: [docs/configuration.md](docs/configuration.md). Secrets can also be read from
a file (`NAME_FILE`). Check a configuration with `npm run config:check`.
<!-- config-table:end -->

## Development

Day-to-day commands run from the repository root; the rest run in `backend/`. Setup and conventions: [CONTRIBUTING.md](CONTRIBUTING.md).

| Command | What it does |
|---|---|
| `npm run setup` | Install the tooling and the backend |
| `npm run dev` / `npm start` | Run the API and the web apps (`dev` restarts on changes) |
| `npm test` | Unit and API tests (Jest). Uses a separate `catalogue_test` database, created and seeded automatically |
| `npm run test:coverage` | The same, with a coverage report in `backend/coverage/` |
| `npm run test:db` | SQL constraint tests, each rolled back |
| `npm run test:docker` | Every suite in Docker, no local PostgreSQL needed |
| `npm run check` | Types, ESLint, Prettier and the generated config docs, as CI runs them |
| `npm run lint:fix` / `npm run format` | Fix lint and formatting automatically |
| `npm run db:migrate` / `db:seed` / `db:reset` / `db:check` | Migrations, demo data, rebuild a local database, readiness report |
| `npm run config:check` / `config:docs` | Effective configuration (secrets masked) / regenerate the configuration docs |
| `npm run changelog` | What the next release will contain |
| `npm run docs:serve` | The documentation site locally (`pip install -r docs/requirements.txt` first) |

In `backend/`:

| Command | What it does |
|---|---|
| `npm run db:rollback [n]` / `db:status` | Revert migrations / list them |
| `npm run db:verify-rollback` | Applies, reverts and re-applies every migration on a scratch database |
| `npm run smoke -- <url>` | Post-deploy checks against a running server |
| `npm run load-test -- --url <url> --key <reader key>` | Load test with response-time targets; reads only. See [docs/operations.md](docs/operations.md) |
| `npm run access:grant -- --tenant <id> --email <email> --role <role>` | Give a person a role in an operator (also `access:revoke`, `access:list`). See [docs/access-control.md](docs/access-control.md) |
| `npm run db:seed -- --file 018_demo_users.sql` | Load only the demo people for `AUTH_MODE=dev` sign-in (keeps your catalogue data) |
| `npm run build:release` | Self-contained zip in `release/` (compiled code + dependencies) for sharing |

CI (GitHub Actions) runs lint, formatting, the type check, a config-docs drift check, a production-dependency audit, the rollback check, the SQL tests, the Jest suite with coverage and a Docker build on every pull request, plus CodeQL, dependency review and OpenSSF Scorecard. Each green build on `main` becomes a release ([CHANGELOG.md](CHANGELOG.md)).

```
backend/    API server: api/ (tmf620, tmf674, internal), services/, repositories/, domain/, db/, tests/
database/   migrations/ (each with a rollback), tests/, seeds/
frontend/   catalogue-admin/, catalogue-viewer/, shared/ (styles, helpers)
docs/       user guide, architecture, domain model, constraints, access control, operations, pricing, markets, policies, TM Forum mapping, seed data
docker/     Dockerfile, monitoring/ (Prometheus, alert rules, Alertmanager, Grafana dashboard)
```

## Engineering quality

| Area | What is in place |
|---|---|
| Tests | Jest unit and API tests with a coverage report on every CI run; 21 SQL constraint test files run inside rolled-back transactions; every migration proven reversible (`db:verify-rollback`) |
| Code quality | ESLint and Prettier checked in CI; `.editorconfig`; configuration validated by one zod schema with generated docs |
| Database integrity | Constraints, composite tenant foreign keys, immutability triggers on released versions, cycle checks on offering relationships, row-level security on all 28 tenant tables |
| Security | Entra ID (OIDC) sign-in, per-route permissions, hashed API keys and sessions, four-eyes approval, full audit trail, secrets only in environment variables. See [SECURITY.md](SECURITY.md) |
| Supply chain | CI blocks high or critical advisories in production dependencies; Dependabot updates (npm, Actions, Docker, docs); dependency review blocks vulnerable or copyleft-licensed additions; GitHub Actions pinned to commit SHAs with read-only tokens; OpenSSF Scorecard; release images on GHCR with an SBOM and signed provenance (`gh attestation verify`) |
| Static analysis | TypeScript strict type check; CodeQL (`security-extended`) on every pull request and weekly |
| Operability | Health and readiness endpoints, Prometheus metrics, 8 alert rules, Grafana dashboard, structured logs, load test with targets |
| Architecture discipline | A written rule book ([AGENTS.md](AGENTS.md)) and [decision records](docs/adr/index.md): TMF shapes stay in the adapter layer, every schema change ships with rollback and tests |

Built with AI-assisted development tooling, under the author's design, direction and review.

## Roadmap

Planned or under consideration. None of this is implemented yet.

- TMF679 Product Offering Qualification (eligibility check as an API)
- TMF event notifications (hub/listener) so consumers learn about new releases without polling
- Read caching for released catalogue versions
- Automated encrypted backups and a high-availability database setup
- Independent penetration test and accessibility (WCAG 2.2 AA) audit

## Documentation

The documentation is also published as a site: **[ashish8official.github.io/telecom-product-catalogue](https://ashish8official.github.io/telecom-product-catalogue/)**.

- [User guide: roles, review and change history](docs/user-guide.md)
- [Configuration reference](docs/configuration.md) · [Architecture decision records](docs/adr/index.md)
- [Architecture](docs/architecture.md) · [Domain model](docs/domain-model.md) · [Constraints](docs/constraints.md)
- [Access control](docs/access-control.md) · [Entra ID setup](docs/entra-id-setup.md)
- [Operations: row-level security, monitoring, load testing](docs/operations.md)
- [Deploying a read-only demo on Vercel](docs/deploy-vercel.md) · API description at `/openapi.json`, interactive docs at `/docs/`
- [Hosted PostgreSQL: Neon, Supabase and others](docs/hosted-postgres.md) · `npm run db:check` for a readiness report
- [Pricing engine](docs/pricing-engine.md) · [Resolution engine](docs/resolution-engine.md)
- [Market resolution](docs/market-resolution.md) · [Policy engine](docs/policy-engine.md)
- [TM Forum alignment](docs/tmforum-alignment.md) · [Seed data](docs/seed-fixture.md)
- [AGENTS.md](AGENTS.md): the architecture rules this code follows
- [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [GOVERNANCE.md](GOVERNANCE.md) · [CHANGELOG.md](CHANGELOG.md)

## TM Forum note

This project implements resources from the TM Forum Open APIs TMF620 (Product Catalog Management) and TMF674 (Geographic Site Management) and follows SID concepts. It has **not** been through TM Forum conformance certification, and it is not affiliated with or endorsed by TM Forum. TM Forum names are used only to describe interoperability.

## Licence and contact

Copyright © 2026 Ashish Sharma. All rights reserved.

This repository is **proprietary and source-available**, not open source. Viewing it, and running an unmodified copy on your own computer to evaluate it, are permitted. Any other use, copying, modification, redistribution or commercial use needs prior written permission. The [LICENSE](LICENSE) has the full terms.

Interested in using it, a pilot, a commercial licence or working together? Open a [licence or permission request](https://github.com/ashish8official/telecom-product-catalogue/issues/new?template=licence_request.yml) or contact me through my [GitHub profile](https://github.com/ashish8official). External pull requests are not accepted without a contributor agreement; see [CONTRIBUTING.md](CONTRIBUTING.md).
