# Changelog

Every release is listed, with its changes, on the
[GitHub Releases page](https://github.com/ashish8official/telecom-product-catalogue/releases).

The notes are generated from [Conventional Commit](https://www.conventionalcommits.org/) messages by
`.github/scripts/changelog.sh` when a release is created (see [GOVERNANCE.md](GOVERNANCE.md#releases)),
grouped into breaking changes, features, fixes, performance, security, documentation and maintenance.
The changelog lives there rather than in this file so it is never out of date and never needs a commit
back to `main`.

To see what the next release will contain:

```bash
npm run changelog
```

Commit messages decide both the changelog and the version number, so write them as
`type(scope): summary`, for example `feat(pricing): percentage discounts on usage charges` or
`fix(tmf620): keep validFor on patched offerings`. Use `feat!:` or a `BREAKING CHANGE:` footer for
changes that break the API or the database.
