# Operations

## Deployment

A merge into `main` is the approval. GitHub Actions then tests, plans, checks the plan and deploys the main stack, runs a
smoke test and continues with the backend of each additional person. If a step fails, nothing after it changes.
Documentation-only changes deploy nothing.

| Safeguard            | Effect                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| OIDC instead of keys | No AWS credentials in GitHub; every run gets access for one hour                                            |
| Two roles            | Pull requests may only read. Only code on `main` may deploy                                                 |
| No access to content | Neither role may read items, secrets or logs                                                                |
| Check of the plan    | The run stops if a plan would delete or replace a table, key, login, parameter, bank secret or backup vault |
| Limits in AWS        | The deploy role may not delete these resources or create new access at all                                  |

Locally, `make plan` and `make apply` do the same, for example for a change that the check stops on purpose.

## People

Everyone signs in at the same address; the group in the token selects the backend ([isolation](architecture.md#isolation-between-people)).

**Add:** enter the person in `infra/prod/terraform.tfvars`, update the secret and deploy.

```bash
# people = { user2 = "second@example.com" }     lower case, the name becomes part of an address
gh secret set TFVARS < infra/prod/terraform.tfvars
gh workflow run deploy.yml
```

Cognito sends an invitation that is valid for three days. Only the pipeline can create these backends: the key policy lets
no one but the deploy role create table and vault. `make person-plan NAME=user2` shows the state without changing it.

**Remove** (on purpose a local step, because the pipeline may not delete data):

1. The person exports their data: Settings → Export and import.
2. Switch off the table’s deletion protection, delete the recovery points in both vaults, then
   `terraform -chdir=infra/person destroy -var person=user2`. The key is gone for good after 30 days.
3. Remove the entry from `terraform.tfvars`, `make plan`, check, `make apply`, update the secret.

**Test person:** a complete second backend without a login of its own, reachable only for the main account: Settings → “Open
test person” or `/?person=test`. It can be reset there. Two variables in `infra/prod/variables.tf` switch it off.

The setup of a new person can be viewed without any backend: `make preview-setup`.

## Bank sync

It runs at 07:00 and 19:00 (`bank_sync_enabled = false` stops it) and reaches back at most 89 days; known transactions do not
arrive twice. How it sorts them is described under [calculations](calculations.md#which-contract-does-a-payment-belong-to).

Notifications say how many transactions are waiting and when the bank consent ends. They contain no amounts and no merchants.
On the iPhone they need the app on the Home Screen (iOS 16.4 or later).

## Backups

| Layer                                               | Kept for                         | Helps against                               |
| --------------------------------------------------- | -------------------------------- | ------------------------------------------- |
| Point-in-time recovery                              | every second of the last 35 days | mistakes, bugs                              |
| AWS Backup on the 1st of the month, copy in Ireland | 12 months                        | errors noticed late, an outage in Frankfurt |

A failed backup or copy sends a mail. Both layers are in the same AWS account, so protect it with MFA.

Restoring always creates a new table; a script then copies the items back:

```bash
aws dynamodb restore-table-to-point-in-time --source-table-name haushaltsbuch \
  --target-table-name haushaltsbuch-restore --restore-date-time 2026-11-01T12:00:00Z
aws dynamodb wait table-exists --table-name haushaltsbuch-restore
python3 scripts/restore_copy.py --from haushaltsbuch-restore --to haushaltsbuch --replace
aws dynamodb delete-table --table-name haushaltsbuch-restore
```

For a monthly backup, start with `aws backup start-restore-job` and the role from
`terraform -chdir=infra/prod output -raw backup_restore_role_arn`; the copies in Ireland are in the vault `haushaltsbuch-kopie`.

## Costs

About €1 to €3 a month for one person, about $2.50 for each additional one: KMS keys, Secrets Manager and the Route 53
zone, plus cents for Lambda, DynamoDB, API Gateway and Bedrock.

## Known limits

- Other banks fill counterparty and payment reference differently; keywords on contracts and rules help.
- The monthly review has 29 seconds, the limit of API Gateway.
- iOS keeps the icon of an installed app. A new icon appears only after adding the app to the Home Screen again.
- `main` cannot be protected by GitHub in a private repository on the free plan. The commit and push hooks in `.claude/hooks` and the
  check of the plan stand in for it.
