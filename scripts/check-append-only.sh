#!/usr/bin/env bash
# Enforces that data/ is append-only. Fails closed: if git cannot answer, the check fails.
#   check-append-only.sh working        -> uncommitted changes may only be NEW snapshot or issuer-archive files
#   check-append-only.sh diff <base>    -> commits since the merge base with <base> may only ADD such files under data/
#   check-append-only.sh push <before>  -> same, for a push to main, which must also not rewrite history
set -euo pipefail
mode="${1:-}"
allowed='^data/snapshots/[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$|^data/issuer/daily-reserve-report/[0-9a-f]{64}\.pdf$'

# The data/ pathspec below is relative, so always run from the repository root.
root="$(git rev-parse --show-toplevel)"
cd "$root"
bad=0

check_commits() {
  local changes status path
  # Assigned first, not piped from <(...): a failing git command must fail this script.
  changes="$(git diff --name-status --no-renames "$1"...HEAD -- data/)"
  while IFS=$'\t' read -r status path; do
    [ -z "${status:-}" ] && continue
    if [ "$status" != "A" ] || ! [[ "$path" =~ $allowed ]]; then
      echo "append-only violation: $status $path"; bad=1
    fi
  done <<< "$changes"
}

case "$mode" in
  working)
    changes="$(git status --porcelain --untracked-files=all)"
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      status="${line:0:2}"; path="${line:3}"
      if [ "$status" != "??" ] || ! [[ "$path" =~ $allowed ]]; then
        echo "append-only violation: '$status' $path"; bad=1
      fi
    done <<< "$changes"
    ;;
  diff)
    check_commits "${2:?base ref required}"
    ;;
  push)
    before="${2:?previous commit required}"
    if ! git merge-base --is-ancestor "$before" HEAD; then
      echo "append-only violation: $before is not an ancestor of HEAD (history was rewritten)"
      exit 1
    fi
    check_commits "$before"
    ;;
  *) echo "usage: $0 working | diff <base> | push <before>"; exit 2 ;;
esac
exit "$bad"
