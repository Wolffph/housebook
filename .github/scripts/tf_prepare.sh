#!/usr/bin/env bash
# Writes the configuration from the GitHub secrets and builds the Lambdas.
set -euo pipefail
: "${TFVARS:?Secret TFVARS is missing – run make ci-setup}"
: "${BACKEND_HCL:?Secret BACKEND_HCL is missing – run make ci-setup}"
# Workflow logs may be public: mask private values before anything else is printed
python3 "$(dirname "$0")/mask_values.py"
printf '%s\n' "$TFVARS" > infra/prod/terraform.tfvars
printf '%s\n' "$BACKEND_HCL" > infra/prod/backend.hcl
bash scripts/build_lambdas.sh
terraform -chdir=infra/prod init -input=false -backend-config=backend.hcl > /dev/null
