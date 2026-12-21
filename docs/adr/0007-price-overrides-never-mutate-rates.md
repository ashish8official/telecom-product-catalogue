# 0007. Price overrides never change catalogue rates

- **Status:** Accepted
- **Date:** 2026-08-27 (market ancestry 2026-11-27)

## Context

Special prices for a subscriber, an account or a market are commercial terms that change often and
must apply to released catalogues without editing them (0006).

## Decision

Overrides live in `price_override` and never modify `offering_rate`. The price is resolved at runtime by
`resolve_price()`, in this order: subscriber › account › market (the requested market, then its
ancestors, nearest first) › catalogue rate. Overlapping overrides for the same scope are refused.

## Consequences

- Every resolved price says which layer produced it (`priceResolution.source` in TMF620).
- Overrides are not frozen with the version they apply to.
