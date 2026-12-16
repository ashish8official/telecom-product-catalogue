# 0003. A modular monolith on PostgreSQL

- **Status:** Accepted
- **Date:** 2026-08-27

## Context

A catalogue's correctness depends on relationships: versions, offerings, charges, rates, markets and
their constraints. Splitting it early into services, or adding a message bus or event sourcing, would
trade those guarantees for distributed consistency problems before there is load that needs it.

## Decision

One Node.js application with clear internal modules (adapter, services, repositories, domain) and one
PostgreSQL database. No Kafka, no Kubernetes, no microservice split and no event sourcing at this stage.
The TMF adapter is the only externally facing seam.

## Consequences

- Rules can be enforced by the database for every writer: constraints, triggers, row-level security.
- Scaling is horizontal (more stateless API instances) plus database capacity; see operations.md.
- Revisiting this needs a new record and a measured reason.
