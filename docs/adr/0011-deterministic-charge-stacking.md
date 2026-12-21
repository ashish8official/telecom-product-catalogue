# 0011. Charges stack deterministically by priority

- **Status:** Accepted
- **Date:** 2026-08-27

## Context

An offering has several charges: recurring, one-time, usage, discounts. Percentage charges depend on
what comes before them, so the order must never vary between runs or systems.

## Decision

Charges are applied in `charge_priority` order (ascending, id as tie-break). An `OVERRIDE` charge clears
the ones before it; `ADDITIVE` adds. A `PERCENTAGE` charge applies to the running subtotal of the charges
before it, in the same currency (a negative percentage is a discount).

## Consequences

The same inputs always give the same quote, and the quote shows the base each percentage applied to.
