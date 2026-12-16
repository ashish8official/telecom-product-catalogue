# Contributing

This is a proprietary, source-available project (see [LICENSE](LICENSE)). The code is
public so that it can be evaluated. It is not an open-source project.

## Pull requests

External pull requests are **not accepted** unless agreed in advance. To keep ownership of
the code clear, any contribution must be covered by a written contributor agreement that
assigns or licenses the contribution to the copyright holder. Pull requests opened without
one will be closed without review.

## Issues

You are welcome to open an issue to:

- report a bug in the behaviour you observed while evaluating the project;
- ask a question about the architecture or design;
- request permission, an evaluation licence or a commercial licence.

Security problems must be reported privately; see [SECURITY.md](SECURITY.md).

## Engineering standards (for the maintainer and approved contributors)

- Read [AGENTS.md](AGENTS.md): it sets the architecture rules (two-layer TMF adapter,
  internal domain model, row-based tenancy).
- Every schema change ships with an up migration, a rollback, constraint tests and a short
  "why" note.
- Tests are part of the change: `npm run typecheck`, `npm test`, `npm run test:db` and
  `npm run db:verify-rollback` must pass (CI runs all four).
- Never commit secrets. Use `backend/.env` (git-ignored) and keep `.env.example` to
  placeholders.
