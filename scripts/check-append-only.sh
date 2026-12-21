#!/usr/bin/env bash
# Enforces that data/ is append-only.
#   check-append-only.sh working       -> uncommitted changes may only be NEW snapshot, reconstructed-day or issuer-archive files
#   check-append-only.sh diff <base>   -> commits since <base> may only ADD files under data/
set -euo pipefail
mode="${1:-}"
allowed='^data/snapshots/[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$|^data/backfill/[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$|^data/issuer/daily-reserve-report/[0-9a-f]{64}\.pdf$'

case "$mode" in
  working)
    bad=0
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      status="${line:0:2}"; path="${line:3}"
      if [ "$status" != "??" ] || ! [[ "$path" =~ $allowed ]]; then
        echo "append-only violation: '$status' $path"; bad=1
      fi
    done < <(git status --porcelain --untracked-files=all)
    exit "$bad"
    ;;
  diff)
    base="${2:?base ref required}"
    bad=0
    while IFS=$'\t' read -r status path; do
      [ -z "${status:-}" ] && continue
      if [ "$status" != "A" ]; then echo "append-only violation: $status $path"; bad=1; fi
    done < <(git diff --name-status --no-renames "$base"...HEAD -- data/)
    exit "$bad"
    ;;
  *) echo "usage: $0 working | diff <base>"; exit 2 ;;
esac
