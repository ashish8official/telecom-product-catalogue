# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The decisions that shape the catalogue were spread through AGENTS.md, migration headers and the
documentation. New contributors (people and coding agents) had to piece together *why* the code looks
the way it does, and risked re-opening settled questions.

## Decision

Each significant, hard-to-reverse decision gets a short record in `docs/adr/`, numbered in order, with
its context, the decision and its consequences. Records 0002 to 0014 write down decisions taken earlier;
their dates are when the decision first appeared in the code.

## Consequences

- AGENTS.md stays the working rule book; the records explain the rules.
- Reversing a decision means a new record that supersedes the old one, not an edit.
