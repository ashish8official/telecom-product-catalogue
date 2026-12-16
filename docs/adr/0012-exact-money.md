# 0012. Exact money: `NUMERIC(16,6)` and fixed-point arithmetic

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Telecom prices include tiny unit prices (0.0015 per MB) and percentages of subtotals. Floating point
cannot represent them exactly, and rounding drift across systems shows up on bills.

## Decision

Amounts are `NUMERIC(16,6)` in PostgreSQL and fixed-point integers (micro-units) in the engine
(`backend/domain/money.ts`). Floating point never touches a price; amounts travel as decimal strings
internally.

## Consequences

The TMF adapter converts to JSON numbers only at the edge, as TMF620 requires. Inputs are validated to at
most 10 integer and 6 fractional digits.
