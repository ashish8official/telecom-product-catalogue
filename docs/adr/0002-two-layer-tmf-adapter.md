# 0002. Internal domain model behind a TMF620 adapter layer

- **Status:** Accepted
- **Date:** 2026-08-27

## Context

The catalogue must plug into any CRM, order-management or billing system, ours or a third party's.
TM Forum Open APIs (TMF620, and later TMF674) are what such systems speak. But TMF JSON is a poor shape
for the engine's own needs: charge stacking, offering-scoped rates, market fallback and price overrides
do not map one-to-one onto `ProductOfferingPrice`.

## Decision

Two layers. The **internal domain model** (catalogue versions, offerings, charge specifications, rates,
overrides, markets …) is shaped for the engine. The **TMF adapter layer** (`backend/api/tmf620/`,
`backend/api/tmf674/`) is the only thing external systems see; it translates in both directions and
holds no business rules.

## Consequences

- TMF JSON never leaks into tables, and internal table or column names never leak into API responses.
- Exposing something new externally means an adapter mapping, not a schema change.
- The admin console has its own internal API in the engine's model; it is not an integration surface.

## Where it is enforced

`backend/api/tmf620/adapter.ts` (translation only), [tmforum-alignment.md](../tmforum-alignment.md),
the TMF620 tests, and the OpenAPI description test that compares routers and documentation.
