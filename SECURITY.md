# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability** (GitHub private vulnerability reporting). Include:

- what is affected (file, endpoint or component) and the version or commit
- steps to reproduce, and the impact you expect
- any proof of concept, kept to the minimum needed

You can expect an acknowledgement within 5 working days. Please give a reasonable time to
fix the issue before any public disclosure.

## Supported versions

Only the latest commit on `main` is supported. There are no maintained release branches.

## Scope

In scope: the backend API (TMF620, TMF674, internal admin API), authentication and
authorisation, tenant isolation (row-level security), the admin and viewer frontends, the
database migrations and the CI workflow.

Out of scope: findings that need a compromised developer machine, denial of service by
volume, and issues only in third-party packages that are already publicly known (report
those upstream; Dependabot tracks them here).

## How this project handles secrets

- No credentials are committed. Configuration comes from environment variables;
  `backend/.env.example` holds placeholders only, and real `.env` files are git-ignored.
- API keys and sign-in sessions are stored only as SHA-256 hashes.
- GitHub secret scanning and push protection are enabled for this repository.

## Permission to test

Testing is permitted only against your own local copy, run for the purpose of reporting a
vulnerability. This does not grant any other right to use the software; see [LICENSE](LICENSE).
