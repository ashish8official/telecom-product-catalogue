# 0015. One registry for every environment variable

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Configuration was parsed by hand in several places. Defaults disagreed with the docs (port 8080 in code,
3000 in the docs), some variables were read outside the config module, some were undocumented, invalid
values were accepted (`PGPOOL_MAX=0`), and errors stopped at the first problem.

## Decision

Every environment variable is declared once in `backend/env/variables.ts` with its zod schema, default,
format, whether it is secret, and its documentation. From that one registry:

- the configuration is validated at startup, reporting every problem at once;
- secrets can be read from a file (`NAME_FILE`);
- `npm run config:check` prints the effective configuration with secrets masked;
- `backend/.env.example`, [configuration.md](../configuration.md) and the README table are generated
  (`npm run config:docs`), and a test fails when they drift.

The development default for sign-in is `dev` (demo people); `open` is opt-in.

## Consequences

Adding a variable means adding it to the registry; a test fails if code reads an undeclared one.
