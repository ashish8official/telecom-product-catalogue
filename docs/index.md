# Telecom Product Catalogue

A multi-tenant, multi-market product catalogue for telecom operators. It defines **what can be sold, to
whom, where and for how much**, and publishes it through TM Forum Open APIs (TMF620 Product Catalog,
TMF674 Geographic Site), so any CRM, order-management or billing system can use it without knowing the
internal schema. It covers commercial configuration only; subscribers, usage and provisioning belong to
the systems around it.

## Start here

| You want to | Read |
|---|---|
| Use the administration console: versions, prices, review and release | [User guide](user-guide.md) |
| Understand how it is built | [Architecture](architecture.md), [domain model](domain-model.md), [decision records](adr/index.md) |
| Integrate a CRM or order system | [TM Forum alignment](tmforum-alignment.md); a running instance serves interactive API docs at `/docs/` and the OpenAPI description at `/openapi.json` |
| Work out how a price is calculated | [Resolution engine](resolution-engine.md), [pricing](pricing-engine.md), [markets](market-resolution.md), [eligibility rules](policy-engine.md) |
| Run it | [Configuration](configuration.md), [hosted PostgreSQL](hosted-postgres.md), [operations](operations.md), [access control](access-control.md) |
| Put a read-only demo online | [Deploying on Vercel](deploy-vercel.md) |

## Quick start

You need Node.js 20+ (26 recommended, see `.nvmrc`) and PostgreSQL 14+, or Docker.

```bash
npm run setup                 # install the tooling and the backend
cp backend/.env.example backend/.env   # then set your database connection
npm run db:migrate && npm run db:seed
npm run dev                   # http://localhost:3000/admin/
```

Or with Docker: `docker compose up --build`, then `docker compose exec api node dist/scripts/db.js seed`.

The source, issues and licence are on [GitHub](https://github.com/ashish8official/telecom-product-catalogue).
