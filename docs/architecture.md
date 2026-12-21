# Architecture

A modular monolith on PostgreSQL. The TMF620 adapter is the only externally facing seam (AGENTS.md).

```
  External CRM / OM / BSS ──TMF620 JSON──▶ api/tmf620  (translation only)
                         ──TMF674 JSON──▶ api/tmf674  (markets, read-only)
  Catalogue admin UI ──────internal JSON──▶ api/internal
  Catalogue viewer UI ──────TMF620 JSON──▶ api/tmf620
                                              │
                        services/   business rules, lifecycle, resolution engine
                                              │
                        repositories/   tenant-scoped SQL, no rules
                                              │
                        PostgreSQL   constraints, immutability triggers, resolve_price()
```

## Layers

| Layer | Path | Responsibility |
|---|---|---|
| HTTP platform | `backend/app.ts`, `backend/http/` | request id, JSON access log, metrics, security headers, CORS, sign-in and permission checks, tenant context, validation (zod), error mapping |
| Auth | `backend/auth/` | Entra ID (OIDC) sign-in, sessions, the 17 permissions and the route guards |
| TMF674 adapter | `backend/api/tmf674/` | Read-only `GeographicSite` view of markets and their hierarchy |
| TMF620 adapter | `backend/api/tmf620/` | Maps internal rows ↔ `ProductSpecification`, `ProductOffering`, `ProductOfferingPrice`, `Catalog`, `Category`. No business logic, and no internal field names in output |
| Internal API | `backend/api/internal/` | Admin console API in the engine's own model |
| Services | `backend/services/` | Version lifecycle (with the four-eyes check), editing rules, reference data, price overrides, resolution engine, access, audit log reads |
| Domain | `backend/domain/` | `ResolutionContext`, exact money arithmetic |
| Repositories | `backend/repositories/` | SQL. Every statement is filtered by `tenant_id`, and row-level security enforces it again |
| Database access | `backend/db/pool.ts` | One connection per API request, switched to the `catalogue_app` role with the operator and the acting person set (`runAsActor`) |
| Database | `database/` | Migrations (with rollbacks), SQL constraint tests, seed |
| UIs | `frontend/` | Static, no build step, served by the API on the same origin (admin console, viewer, API docs) |
| Hosting | `vercel.json`, `api/index.js` | Optional: the whole app as one Vercel function ([deploy-vercel.md](deploy-vercel.md)) |

## Tenancy and authentication

Row-based tenancy: `tenant_id` on every catalogue table, composite FKs, and no cross-tenant joins. It is enforced three times:
1. Queries filter by `tenant_id`.
2. Composite foreign keys stop links between operators.
3. Row-level security (migration 023): each API request runs as the `catalogue_app` role with `app.tenant_id` set, so PostgreSQL returns and accepts only that operator's rows.

How callers are identified (`AUTH_MODE`; details in [access-control.md](access-control.md)):
- **People** (`oidc`): sign in to the console with Microsoft Entra ID, choose an operator where they hold a role, and get the permissions of their roles. Sessions are cookies; writes also need the `x-requested-with: catalogue` header.
- **Demo people** (`dev`): the same, with a list of demo users instead of Entra ID. Refused in production.
- **Systems**: an API key (`x-api-key` or `Authorization: Bearer`) in any mode. The key decides the operator and the role (`admin` or `reader`); a conflicting `x-tenant-id` header is rejected with 403.
- **Open** (`open`, development only): the `x-tenant-id` header is trusted and the caller can do everything.
- **Public demo** (`demo`): no sign-in, `x-tenant-id` must name a demo operator, and callers may only read and run quotes. Used for the hosted read-only demo ([deploy-vercel.md](deploy-vercel.md)).

## API documentation

`GET /openapi.json` is the OpenAPI 3.1 description of TMF620, TMF674 and the quote endpoint (`backend/api/docs/openapi.ts`), and `/docs/` renders it with Swagger UI, served from the app itself so the Content-Security-Policy stays strict. Both are public. A test fails if a TMF route is added to a router without being described, or described without existing.

Every route declares the permission it needs (one of 17), and requests without it get 403 with the missing permission named.

## Audit and four-eyes

- Database triggers (migration 022) record every insert, update and delete on catalogue tables in `audit_event`, in the same transaction. Each record has the acting person or system (from the request's connection settings), the catalogue version, and the row before and after. The table is append-only.
- Approving a version is refused (403, `details.rule = "fourEyes"`) when the approver has audit records changing that version's content. Release is refused the same way unless `FOUR_EYES_ON_RELEASE=false`.
- `GET /api/internal/audit` (permission `audit.read`) serves the console's Activity page and History panels.

## Catalogue versions

- Content belongs to a version and is editable only while DRAFT. The rules are enforced by both the service layer and database triggers (migration 019).
- **Published** means: per catalogue, the RELEASED version with the latest `valid_from` that is in force. TMF620 reads default to published content. A specific version can be read with `x-catalogue-version-id`.
- A new version is usually created as a clone of the current one, edited, approved, then released. Releasing it supersedes the previous version without touching it.

## Operations

| Concern | How |
|---|---|
| Migrations | `npm run db:migrate`: checksummed, transactional, advisory-locked; `db:rollback`, `db:status`, `db:baseline` |
| Rollback proof | `npm run db:verify-rollback`: applies all, reverts all, re-applies all on a scratch database |
| Health | `GET /health` (liveness), `GET /ready` (database reachable) |
| Metrics and alerts | `GET /metrics` (Prometheus); alert rules and a Grafana dashboard in `docker/monitoring/`. See [operations.md](operations.md) |
| Logs | JSON lines on stdout/stderr with request id, status, duration and tenant; slow queries as warnings (`LOG_SLOW_QUERY_MS`) |
| Load test | `npm run load-test`: four core scenarios with response-time targets |
| Shutdown | SIGTERM/SIGINT stop accepting connections, drain, close the pool |
| Smoke | `npm run smoke -- <baseUrl>` after a deploy |
| CI | `.github/workflows/ci.yml`: typecheck, rollback proof, SQL tests, Jest |

## Deliberately not here (AGENTS.md)

No Kafka, Kubernetes, microservice split or event sourcing. Subscriber state, usage and provisioning execution belong to other systems.
