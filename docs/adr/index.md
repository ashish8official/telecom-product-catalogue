# Architecture decision records

Each record states one decision that shapes the catalogue: the context, what was decided, and what
follows from it. They are short on purpose. AGENTS.md is the working rule book that applies them;
these records say *why*.

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-two-layer-tmf-adapter.md) | Internal domain model behind a TMF620 adapter layer | Accepted |
| [0003](0003-modular-monolith-on-postgresql.md) | A modular monolith on PostgreSQL | Accepted |
| [0004](0004-product-specification-is-the-root.md) | `product_specification` is the root of the product domain | Accepted |
| [0005](0005-row-based-tenancy.md) | Row-based multi-tenancy, enforced three times | Accepted |
| [0006](0006-immutable-released-versions.md) | Catalogue versions are immutable once approved | Accepted |
| [0007](0007-price-overrides-never-mutate-rates.md) | Price overrides never change catalogue rates | Accepted |
| [0008](0008-market-hierarchy-and-default-allow.md) | Markets form a tree of any depth; restrictions default to allow | Accepted |
| [0009](0009-policy-json-validated-against-schema.md) | Eligibility rules are JSON validated against a versioned schema | Accepted |
| [0010](0010-cycle-checks-in-a-database-function.md) | Cycle checks in a database function, called by the service layer | Accepted |
| [0011](0011-deterministic-charge-stacking.md) | Charges stack deterministically by priority | Accepted |
| [0012](0012-exact-money.md) | Exact money: `NUMERIC(16,6)` and fixed-point arithmetic | Accepted |
| [0013](0013-audit-by-database-triggers.md) | The audit trail is written by database triggers; four-eyes reads it | Accepted |
| [0014](0014-session-connections-only.md) | Session database connections only, never transaction pooling | Accepted |
| [0015](0015-one-configuration-registry.md) | One registry for every environment variable | Accepted |

## Writing a new record

Copy [the template](template.md) to the next free number, keep it to one decision, and link it here.
A record is never rewritten to reverse a decision: a new record supersedes it, and the old one's status
becomes *Superseded by NNNN*.
