# 0004. `product_specification` is the root of the product domain

- **Status:** Accepted
- **Date:** 2026-08-27

## Context

TM Forum SID and TMF620 v5 put `ProductSpecification` at the root: offerings such as M2M_199 and M2M_299
both realise one specification, M2M_CONNECTIVITY. The engine also needs provisioning and charging
constructs, and it is tempting to model them as siblings of the product specification.

## Decision

`product_specification` is the root; `product_offering` rows reference it. `service_specification`
(what to provision) and `charge_specification` (what to charge) are internal engine constructs hanging
off an offering. They are not TMF entities and are never named or documented as siblings of
`product_specification`.

## Consequences

- Provisioning and financial charging are separate branches under an offering.
- Only `ProductSpecification`, `ProductOffering` and `ProductOfferingPrice` (plus catalog and category)
  appear in TMF620; service and charge specifications stay internal.
