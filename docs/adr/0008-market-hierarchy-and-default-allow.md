# 0008. Markets form a tree of any depth; restrictions default to allow

- **Status:** Accepted
- **Date:** 2026-08-27 (hierarchy resolution 2026-11-27)

## Context

Operators organise markets differently: continent › country › city for one, India › circle category ›
telecom circle for another. Market, time zone and currency are independent facts.

## Decision

- Markets form a tree of arbitrary depth (`market_master.parent_market_id`), walked by the cycle-safe
  `market_ancestry()`. Rates, market overrides, taxes and restrictions all resolve through it: a market
  without its own value uses its nearest ancestor's.
- Time zones are IANA names and currencies ISO 4217 codes, held separately.
- Availability defaults to **allowed**: no mapping row means sellable. Only `EXCLUDE` rows restrict; an
  exclusion covers every market below it, an `INCLUDE` re-allows a market under an excluded ancestor,
  and the nearest mapping wins.

## Consequences

A national price covers every region beneath it unless a region has its own, so most catalogues need few
rows. TMF674 exposes the tree read-only.
