# Governance

## Roles

- **Maintainer and copyright holder:** [@ashish8official](https://github.com/ashish8official). Sets the
  direction, decides what is merged and released, owns the licence (see [LICENSE](LICENSE)), and reviews
  every change ([.github/CODEOWNERS](.github/CODEOWNERS)).
- **Approved contributors:** people with a contributor agreement in place ([CONTRIBUTING.md](CONTRIBUTING.md)).
- **Everyone else:** welcome to report bugs, ask questions and request features through the issue templates.

## How decisions are made

- **Architecture:** a significant or hard-to-reverse decision is written down as a record in
  [docs/adr/](docs/adr/index.md) and discussed in an issue or pull request first. [AGENTS.md](AGENTS.md)
  is the working rule book that applies those decisions; a change to it needs the maintainer's approval.
- **Features:** proposed with the feature-request template; the maintainer decides and labels them
  (`accepted`, `needs design`, `out of scope`). Scope limits are in AGENTS.md: commercial catalogue
  configuration only, not subscriber state, usage or provisioning.
- **Everything else:** decided in the pull request by the reviewer.

## Releases

Releases are manual only. The maintainer starts one from Actions → Release → Run workflow on `main`
(`.github/workflows/release.yml`); merging or pushing never publishes anything by itself. The
version follows Semantic Versioning, derived from the Conventional Commit messages: `feat!:` or a
`BREAKING CHANGE` footer is a major release, `feat:` a minor one, anything else a patch. Each release has
a changelog and a container image on GHCR with an SBOM and signed provenance. See [CHANGELOG.md](CHANGELOG.md).

## Security

Reported privately, never in public issues: [SECURITY.md](SECURITY.md).

## Repository settings the maintainer keeps

These are settings, not files, so they are listed here to keep them reproducible (GitHub CLI):

```bash
# Discussions, for questions and ideas that are not yet an issue
gh repo edit ashish8official/telecom-product-catalogue --enable-discussions

# Labels the issue templates and triage use
gh label create "good first issue" --color 7057ff --description "Small, well-described, a good start" --force
gh label create "help wanted" --color 008672 --description "The maintainer would welcome help" --force
gh label create "enhancement" --color a2eeef --description "A feature request" --force
gh label create "needs design" --color fbca04 --description "Needs a decision (ADR) before code" --force
gh label create "accepted" --color 0e8a16 --description "Agreed; ready to be worked on" --force
gh label create "out of scope" --color cfd3d7 --description "Not something this catalogue will do" --force
```

GitHub Pages (**Settings → Pages → Source: GitHub Actions**) hosts the documentation site, which the
maintainer publishes by hand (Actions → Docs → Run workflow), and
**Settings → Code security** keeps private vulnerability reporting, Dependabot and code scanning on.
