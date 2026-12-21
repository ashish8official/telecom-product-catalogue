# 0006. Catalogue versions are immutable once approved

- **Status:** Accepted
- **Date:** 2026-08-27 (database enforcement 2026-11-27)

## Context

What a customer was sold, and at what price, must be reproducible. Editing a released catalogue in
place would change history for every system that already read it.

## Decision

A catalogue version moves `Draft → Approved → Released → Retired`. Its content is editable only while
DRAFT. Changes go into a new version, usually cloned from the current one, which supersedes it when
released. Database triggers enforce this for every writer (SQLSTATE `CV001`), not only the service layer.

## Consequences

- Reads default to the *published* version: per catalogue, the released version in force now.
- Definitions a locked version depends on are frozen except for lifecycle fields.
- Price overrides and category mappings are deliberately outside the freeze (see 0007).
