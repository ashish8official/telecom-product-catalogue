# 0010. Cycle checks in a database function, called by the service layer

- **Status:** Accepted
- **Date:** 2026-08-27

## Context

Offering relationships (REQUIRES, UPGRADE), markets and categories form graphs that must stay acyclic.
A trigger would check every write but hides the rule and makes bulk changes awkward; checking only in
application code duplicates graph logic away from the data.

## Decision

Each graph has a recursive-CTE function in the database (`check_offering_relationship_cycle` and its
market and category counterparts). The service layer calls it before a write, under an advisory lock,
and turns a cycle into a clear 409. It is not a trigger. Mutual EXCLUDES is allowed and is not a cycle.

## Consequences

Writers that bypass the service layer (scripts, seeds) are responsible for calling the check.
