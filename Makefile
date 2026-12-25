TF := terraform -chdir=infra/prod
# owner@id/repo@id of this repository, the same value CI passes as TF_VAR_github_repo
GITHUB_REPO_JQ := "\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"

.PHONY: help build test test-fast lint format plan apply diagram screenshots demo preview preview-setup person-plan person-apply backup-check ci-setup

help:             ## Show this help
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-15s %s\n", $$1, $$2}'

build:            ## Build the Lambdas into build/
	./scripts/build_lambdas.sh

test: test-fast   ## All tests: fast tests and frontend tests in the browser (Playwright)
	python3 scripts/browser_tests.py

test-fast:        ## Backend tests (moto) and hook tests, a few seconds
	python3 -m pytest -q backend/tests tests/hooks

lint:             ## Check code style with ruff, prettier and eslint (run npm ci once)
	ruff check .
	ruff format --check .
	npx --no-install prettier --check .
	npx --no-install eslint .

format:           ## Format the code and apply safe fixes
	ruff check --fix .
	ruff format .
	npx --no-install eslint --fix .
	npx --no-install prettier --write .

plan: build       ## Show the pending infrastructure changes
	repo="$$(gh api 'repos/{owner}/{repo}' --jq '$(GITHUB_REPO_JQ)')" && TF_VAR_github_repo="$$repo" $(TF) plan -out=prod.tfplan

apply:            ## Apply the planned changes
	$(TF) apply prod.tfplan

diagram:          ## Redraw the architecture diagram docs/architecture.svg
	python3 scripts/architecture.py

screenshots:      ## Take the screenshots in the README again
	python3 scripts/screenshots.py

demo:             ## Write invented demo data to frontend/demo.json
	python3 scripts/demo_data.py

preview: demo     ## View the PWA locally with demo data: http://localhost:8000/?demo
	cp CHANGELOG.md frontend/changelog.md
	cd frontend && python3 -m http.server 8000

preview-setup:    ## View the setup of a new person: http://localhost:8000/?demo&setup
	cp CHANGELOG.md frontend/changelog.md
	cd frontend && python3 -m http.server 8000

PERSON_INIT = terraform -chdir=infra/person init -input=false -reconfigure -backend-config=../prod/backend.hcl \
	-backend-config=key=personen/$(NAME)/terraform.tfstate

person-plan: build ## Plan one person's backend locally: make person-plan NAME=user2
	@test -n "$(NAME)" || (echo "NAME=<person> is missing"; exit 1)
	$(PERSON_INIT)
	terraform -chdir=infra/person plan -var person=$(NAME) -var backup_region=$$($(TF) output -raw backup_copy_region) -out=person.tfplan

person-apply:     ## Only for removal or emergencies; GitHub Actions deploys (see docs/operations.md)
	terraform -chdir=infra/person apply person.tfplan

backup-check:     ## Once: check that advanced DynamoDB backups are on (needed for the copy to Ireland)
	@aws backup describe-region-settings --region eu-central-1 --query 'ResourceTypeManagementPreference.DynamoDB' --output text | grep -qi true \
	  && echo "OK: advanced DynamoDB backups are on" \
	  || echo "Run once: aws backup update-region-settings --region eu-central-1 --resource-type-opt-in-preference DynamoDB=true --resource-type-management-preference DynamoDB=true"

ci-setup:         ## Once after the first apply: connect GitHub Actions to AWS (needs gh auth login)
	gh secret set TFVARS < infra/prod/terraform.tfvars
	gh secret set BACKEND_HCL < infra/prod/backend.hcl
	gh variable set AWS_PLAN_ROLE_ARN --body "$$($(TF) output -raw ci_plan_role_arn)"
	gh variable set AWS_DEPLOY_ROLE_ARN --body "$$($(TF) output -raw ci_deploy_role_arn)"
	@echo "Done. From now on every merge into main is deployed automatically."
