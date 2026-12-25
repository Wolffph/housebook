#!/usr/bin/env bash
# Runs before every Bash call of Claude (PreToolUse) and acts only on `git commit`.
# Blocks the commit (exit 2) if the author address is not a personal GitHub noreply address, a private file is
# staged, or `make test-fast` or `make lint` fails. All tests run before a push to main (pre-push.sh).
set -uo pipefail

command=$(jq -r '.tool_input.command // ""')
git_call='(^|[;&|( ])git([[:space:]]+(-[Cc][[:space:]]+[^[:space:]]+|-[^[:space:]]+))*[[:space:]]+'
echo "$command" | grep -qE "${git_call}commit([[:space:]]|\$)" || exit 0

block() { echo "Commit blocked: $1" >&2; exit 2; }

# The hook runs before the whole call, so it would not see what the same call stages.
echo "$command" | grep -qE "${git_call}add([[:space:]]|\$)" &&
  block "run git add and git commit in separate calls, so that the hook can check the staged files."

cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}" || exit 0

# Keeps private addresses and bot authors out of the history.
email=$(git config user.email || true)
if [[ ! "$email" =~ ^[^@[:space:]]+@users\.noreply\.github\.com$ || "$email" == *"[bot]"* ]]; then
  block "git config user.email must be the GitHub noreply address of a person (now: ${email:-empty}).
  Find yours under GitHub → Settings → Emails, then run:
  git config user.email \"<id>+<login>@users.noreply.github.com\""
fi

forbidden='(\.xlsx$|\.pem$|(^|/)\.env$|(^|/)frontend/demo\.json$|(^|/)infra/prod/terraform\.tfvars$|(^|/)infra/prod/backend\.hcl$|enablebanking-secret\.json$)'
files=$(git diff --cached --name-only)
# commit -a/--all also takes modified tracked files.
if echo "$command" | grep -qE "${git_call}commit[^;&|]*[[:space:]](-[a-zA-Z]*a[a-zA-Z]*|--all)([[:space:]]|\$)"; then
  files+=$'\n'$(git diff --name-only)
fi
hits=$(echo "$files" | grep -E "$forbidden" || true)
[[ -z "$hits" ]] || block "private files are staged (CLAUDE.md, personal data):
$(echo "$hits" | sed 's/^/  /')"

for target in test-fast lint; do
  output=$(make "$target" 2>&1) || block "make $target fails. Last lines:
$(echo "$output" | tail -30)"
done
exit 0
