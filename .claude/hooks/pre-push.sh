#!/usr/bin/env bash
# Runs before every Bash call of Claude (PreToolUse) and acts on every push that can reach main.
# A push to main is only allowed in its basic form: main checked out, clean work tree, no `source:target`, no merge
# or checkout in the same call, and green tests. So the tests check exactly what gets pushed, also after `git merge`.
set -uo pipefail

command=$(jq -r '.tool_input.command // ""')
# Deliberately broad: also /usr/bin/git, sh -c '…' and options such as -C path.
echo "$command" | grep -qE "(^|[^[:alnum:]_.-])git([[:space:]]+[^[:space:];&|]+)*[[:space:]]+push([[:space:]\"';&|)]|\$)" || exit 0

cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}" || exit 0

hits_main=0
echo "$command" | grep -qE "(^|[^[:alnum:]_-])main([^[:alnum:]_/-]|\$)" && hits_main=1
echo "$command" | grep -qE -- "--(all|mirror)([^[:alnum:]-]|\$)" && hits_main=1
[[ "$(git branch --show-current)" == "main" ]] && hits_main=1
[[ $hits_main -eq 1 ]] || exit 0

block() { echo "Push to main blocked: $1" >&2; exit 2; }

[[ "$(git branch --show-current)" == "main" ]] ||
  block "only from a checked out main (git checkout main, then git push origin main)."
echo "$command" | grep -qE "[^[:space:]]:[^[:space:]]*main|--(all|mirror)" &&
  block "no source:target form and no --all/--mirror, only git push origin main."
echo "$command" | grep -qE "git([[:space:]]+[^[:space:];&|]+)*[[:space:]]+(merge|checkout|switch|rebase|reset|pull|cherry-pick|revert|commit|am)([[:space:]]|\$)" &&
  block "run merge, checkout or commit in a separate call before the push, so that the tests see the new state."
[[ -z "$(git status --porcelain)" ]] ||
  block "uncommitted or untracked files. The tests must check exactly what gets pushed."

output=$(make test 2>&1) || block "make test fails. Last lines:
$(echo "$output" | tail -30)"
exit 0
