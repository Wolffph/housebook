#!/usr/bin/env bash
# Plans and writes a short summary, without attribute values.
# Fails if the plan would delete or replace data, keys, login or backups.
# Usage: tf_plan.sh <lock> [stack directory] [title]; the summary goes to $PLAN_MD (default plan.md)
set -euo pipefail
lock="${1:-true}"
dir="${2:-infra/prod}"
title="${3:-Terraform plan}"
root="$(pwd)"
out="$root/${PLAN_MD:-plan.md}"
cd "$dir"
if ! terraform plan -input=false -no-color -lock="$lock" -out=tfplan > plan.log 2>&1; then
  tail -n 60 plan.log
  exit 1
fi
terraform show -json tfplan > plan.json
summary="$(grep -E '^(Plan:|No changes\.)' plan.log | head -1 || true)"
# The summary is posted publicly and instance keys can be person names: drop them from the resource list and hide
# them where the instance matters
key='\["([^"\\]|\\.)*"\]'
changes="$(terraform show -no-color tfplan | grep -E '^  # .* (will be|must be)' | sed 's/^  # //' |
  sed -E "s/$key//g" | awk '!seen[$0]++' || true)"
protected='["aws_dynamodb_table","aws_kms_key","aws_kms_replica_key","aws_cognito_user_pool","aws_cognito_user_pool_client","aws_cognito_user","aws_backup_vault","aws_ssm_parameter","aws_secretsmanager_secret"]'
danger="$(jq -r --argjson p "$protected" '.resource_changes[]? | select(.change.actions | index("delete")) | select(.type as $t | $p | index($t)) | .address' plan.json |
  sed -E "s/$key/[\"***\"]/g")"
{
  echo "### $title"
  echo
  echo "${summary:-No result}"
  if [[ -n "$danger" ]]; then
    echo
    echo "**Stop: this plan would delete or replace:**"
    sed 's/.*/- `&`/' <<< "$danger"
    echo
    echo "GitHub does not apply this. Please check locally."
  fi
  if [[ -n "$changes" ]]; then
    echo
    echo "<details><summary>Resources</summary>"
    echo
    echo '```'
    echo "$changes"
    echo '```'
    echo "</details>"
  fi
} > "$out"
cat "$out"
if [[ -n "$danger" ]]; then
  echo "::error::Plan would delete or replace protected resources: ${danger//$'\n'/ }"
  exit 1
fi
