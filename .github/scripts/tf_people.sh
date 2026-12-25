#!/usr/bin/env bash
# After the main stack, deploys the backend of every additional person, each with its own Terraform state.
# Same delete protection as for the main stack: a plan that would delete data, keys or backups fails.
# Logs and summaries number the backends instead of naming the people.
set -euo pipefail
names="$(terraform -chdir=infra/prod output -json people | jq -r '.[]')"
if [[ -z "$names" ]]; then
  echo "No additional people."
  exit 0
fi
TF_VAR_project="$(terraform -chdir=infra/prod output -raw project)"
TF_VAR_backup_region="$(terraform -chdir=infra/prod output -raw backup_copy_region)"
export TF_VAR_project TF_VAR_backup_region
number=0
for name in $names; do
  number=$((number + 1))
  [[ "$name" =~ ^[a-z][a-z0-9]{1,15}$ ]] || { echo "::error::Invalid name"; exit 1; }
  echo "::group::Person backend $number"
  export TF_VAR_person="$name"
  rm -rf infra/person/.terraform/terraform.tfstate
  terraform -chdir=infra/person init -input=false -reconfigure \
    -backend-config=../prod/backend.hcl -backend-config="key=personen/$name/terraform.tfstate" > /dev/null
  PLAN_MD="plan-person.md" .github/scripts/tf_plan.sh true infra/person "Person backend $number"
  cat plan-person.md >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  terraform -chdir=infra/person apply -input=false -no-color tfplan
  # Smoke test: without a token the API must refuse
  url="$(terraform -chdir=infra/person output -raw api_url)"
  for _ in 1 2 3 4 5 6 7 8 9 10; do # a new domain takes a while to show up in DNS
    code="$(curl -s -o /dev/null -w '%{http_code}' "$url/state" || true)"
    [[ "$code" == "401" ]] && break
    sleep 20
  done
  [[ "$code" == "401" ]] || { echo "::error::Person backend $number answers $code instead of 401 without a token"; exit 1; }
  echo "::endgroup::"
done
