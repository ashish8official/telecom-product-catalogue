#!/usr/bin/env bash
# Works out the next release version for a commit, from Conventional Commit messages.
#
#   next-version.sh <commit-sha> [auto|patch|minor|major]
#
# Prints GitHub Actions outputs:
#   version=vX.Y.Z   the version to release (empty when there is nothing to release)
#   previous=vX.Y.Z  the latest earlier release (empty for the first release)
#   bump=...         first | patch | minor | major | none
#
# Rules (auto):  "type!:" or "BREAKING CHANGE" → major, "feat:" → minor, anything else → patch.
# First release: the version in backend/package.json, unchanged.
# Nothing is released when the commit is already tagged or nothing changed since the last release.
set -euo pipefail

sha="${1:?commit sha required}"
requested="${2:-auto}"
case "$requested" in auto | patch | minor | major) ;; *) echo "bump must be auto, patch, minor or major" >&2; exit 2 ;; esac

semver='v[0-9]*.[0-9]*.[0-9]*'

out() { printf 'version=%s\nprevious=%s\nbump=%s\n' "$1" "$2" "$3"; }

existing="$(git tag --points-at "$sha" --list "$semver" | head -n 1)"
if [ -n "$existing" ]; then
    echo "Commit $sha is already released as $existing" >&2
    out "" "$existing" none
    exit 0
fi

previous="$(git describe --tags --abbrev=0 --match "$semver" "$sha" 2>/dev/null || true)"

if [ -z "$previous" ]; then
    base="$(node -p "require('./backend/package.json').version")"
    [[ "$base" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "backend/package.json version '$base' is not X.Y.Z" >&2; exit 1; }
    out "v$base" "" first
    exit 0
fi

messages="$(git log --format='%s%n%b' "$previous..$sha")"
if [ -z "$(git rev-list "$previous..$sha")" ]; then
    echo "Nothing new since $previous" >&2
    out "" "$previous" none
    exit 0
fi

bump="$requested"
if [ "$bump" = auto ]; then
    if grep -qE '^[a-z]+(\([^)]*\))?!:|^BREAKING[ -]CHANGE' <<<"$messages"; then
        bump=major
    elif grep -qE '^feat(\([^)]*\))?:' <<<"$messages"; then
        bump=minor
    else
        bump=patch
    fi
fi

IFS=. read -r major minor patch <<<"${previous#v}"
case "$bump" in
    major) major=$((major + 1)); minor=0; patch=0 ;;
    minor) minor=$((minor + 1)); patch=0 ;;
    patch) patch=$((patch + 1)) ;;
esac
out "v$major.$minor.$patch" "$previous" "$bump"
