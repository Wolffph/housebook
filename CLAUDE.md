# Working rules for this repository

Read [docs/architecture.md](docs/architecture.md) and [docs/decisions.md](docs/decisions.md) first and keep them current with every change.

## Workflow

- Work on a branch. Before merging, summarise the changes in the chat; merge only after the owner’s explicit OK. A push to `main` deploys.
- Never push to `main` without that OK. Always name steps that delete data and changes to permissions or sign-in in the summary.
- Tests first: show the test failing, write the code, commit both together when they pass. `make test-fast` and `make lint` before
  every commit, `make test` once before every push to `main` or pull request. The hooks in `.claude/hooks` enforce this.
- A session that cannot push to `main` merges through a pull request and waits for the checks. If the Terraform plan is part of them,
  read it for deletions and replacements.
- Commit messages and documentation in English. The first line says what changes. No `Co-Authored-By` lines, no session links, no
  “Generated with” notes. Commits carry the owner’s GitHub noreply address, never a private one.
- Say openly what was not checked.

## Before every merge

- README, CHANGELOG (for users, without technical terms: the app shows it) and `VERSION` in `frontend/js/core/version.js` match.
- Documentation, architecture diagram (`make diagram`) and screenshots (`make screenshots`) show the new state.
- Nothing is left over: code, CSS, actions, tests, demo data, documentation of removed features.
- No real data anywhere, including IDs or names that reveal something about a person.
- `docs/decisions.md` contains new decisions and no outdated ones.

## Personal data

- Never commit `*.xlsx`, `*.pem`, `.env`, `frontend/demo.json`, `infra/prod/terraform.tfvars`, `infra/prod/backend.hcl` or secrets.
- No real transactions, amounts or names in tests, examples, commit messages or pull requests.
- The AI access to the data stays read only. Merchant names are visible; notes and payment references never leave the Lambda, and
  sensitive categories appear only as a monthly total.

## AWS

- Access only through `aws sso login`, never with keys in files or chats.
- `make apply` and `terraform apply` only after an explicit OK.
- If a plan would delete or replace a table, KMS key, Cognito pool or user, pseudonym key, bank secret or backup vault: stop and ask.

## Practical notes

- Set up once: `pip install -r backend/requirements-dev.txt -r tests/frontend/requirements.txt`, `playwright install chromium`, `npm ci`.
  With an existing Chrome, set `CHROME_PATH` instead.
- While developing, run only the affected tests, for example `pytest tests/frontend/test_afford.py -k name`.
- New app files belong in `SHELL` in `frontend/sw.js`. Changing an icon needs a new file name, because CloudFront and iOS cache by address.
- The stored format is German on purpose; translate only in `stored.py` and `stored.js`.
