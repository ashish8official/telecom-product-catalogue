#!/usr/bin/env bash
# Writes a Markdown changelog from Conventional Commit messages.
#
#   changelog.sh [from-ref] [to-ref]
#
# from-ref: the previous release tag (default: the latest v*.*.* tag before to-ref; all history if none)
# to-ref:   default HEAD
#
# Used for the GitHub Release notes (.github/workflows/release.yml) and locally with `npm run changelog`
# to see what the next release will contain. Merge commits are skipped; their commits are listed.
set -euo pipefail

to="${2:-HEAD}"
from="${1:-$(git describe --tags --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*' "$to^" 2>/dev/null || true)}"
range="${from:+$from..}$to"

declare -A sections=()
order=(breaking feat fix perf security docs other)
declare -A titles=([breaking]='Breaking changes' [feat]='Features' [fix]='Fixes' [perf]='Performance' [security]='Security' [docs]='Documentation' [other]='Maintenance')

while IFS=$'\x1f' read -r -d $'\x1e' hash subject body; do
    hash="${hash#$'\n'}"
    [ -z "$subject" ] && continue
    type="$(sed -nE 's/^([a-z]+)(\([^)]*\))?!?:.*/\1/p' <<<"$subject")"
    text="$(sed -E 's/^[a-z]+(\([^)]*\))?!?: *//' <<<"$subject")"
    scope="$(sed -nE 's/^[a-z]+\(([^)]*)\)!?:.*/\1/p' <<<"$subject")"
    line="- ${scope:+**$scope:** }$text ($hash)"
    if [[ "$subject" =~ ^[a-z]+(\([^\)]*\))?!: ]] || grep -qE '^BREAKING[ -]CHANGE' <<<"$body"; then
        key=breaking
    else
        case "$type" in
            feat | fix | perf | docs) key="$type" ;;
            sec | security) key=security ;;
            *) key=other ;;
        esac
    fi
    sections[$key]+="$line"$'\n'
done < <(git log --no-merges --format='%h%x1f%s%x1f%b%x1e' "$range")

printed=0
for key in "${order[@]}"; do
    [ -n "${sections[$key]:-}" ] || continue
    printf '### %s\n\n%s\n' "${titles[$key]}" "${sections[$key]}"
    printed=1
done
[ "$printed" = 1 ] || printf 'No changes.\n'
