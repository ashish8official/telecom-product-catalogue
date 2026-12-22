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

Behaviour in all project spaces follows the [code of conduct](CODE_OF_CONDUCT.md); how decisions
are made is in [GOVERNANCE.md](GOVERNANCE.md).

## Development setup (for the maintainer and approved contributors)

You need Node.js 26 (`.nvmrc`; 20 or newer works) and either PostgreSQL 14+ or Docker. Every command
runs from the repository root.

| Command | What it does |
|---|---|
| `npm run setup` | Install the tooling (root) and the backend |
| `cp backend/.env.example backend/.env` | Then set your database connection; `npm run config:check` shows what is used |
| `npm run db:migrate && npm run db:seed` | Create the tables and load the demo operators and demo people |
| `npm run dev` | API and web apps on http://localhost:3000, restarting on changes; sign in as a demo person |
| `npm run db:reset` | Empty and rebuild a local database (refuses hosted databases) |
| `npm test` / `npm run test:db` | Jest suites / SQL constraint tests (need PostgreSQL) |
| `npm run test:docker` | Every suite in Docker, no local PostgreSQL needed |
| `npm run check` | Types, ESLint, Prettier and the generated config docs: what CI checks first |
| `npm run lint:fix` / `npm run format` | Fix what can be fixed automatically |
| `npm run docs:serve` | The documentation site (after `pip install -r docs/requirements.txt`) |

Editors pick up `.editorconfig`; Prettier formats code (not Markdown, YAML, HTML or SQL).

## Engineering standards

- Read [AGENTS.md](AGENTS.md): it sets the architecture rules (two-layer TMF adapter,
  internal domain model, row-based tenancy). The reasons are in [docs/adr/](docs/adr/index.md);
  a new hard-to-reverse decision gets a new record.
- Every schema change ships with an up migration, a rollback, constraint tests and a short
  "why" note.
- Tests are part of the change: `npm run check`, `npm test`, `npm run test:db` and
  `npm run db:verify-rollback` must pass (CI runs them all, plus a Docker build).
- A new environment variable is declared in `backend/env/variables.ts`, then
  `npm run config:docs` regenerates `.env.example` and the docs.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat: …`, `fix: …`, `feat!: …` for breaking changes): they decide the next version number
  and the changelog ([CHANGELOG.md](CHANGELOG.md)).
- Never commit secrets. Use `backend/.env` (git-ignored) and keep `.env.example` to
  placeholders.
