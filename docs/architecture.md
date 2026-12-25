# Architecture

![The app and Claude reach the Lambda functions and DynamoDB in AWS Frankfurt through Cognito, CloudFront and API Gateway](architecture.svg)

Sign-in and app files are shared, data is separate: every person has their own backend. The main account lives in
`infra/prod` together with the shared parts, every additional person in their own Terraform state (`infra/person`).
Both use the same module, `infra/modules/backend`.

| Part      | AWS services                                                               | Purpose                                                                                  |
| --------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| App       | S3 (private), CloudFront with OAC, ACM, Route 53                           | Static files with a strict CSP and HSTS                                                  |
| Sign-in   | Cognito, Managed Login, Lambda trigger                                     | One user pool; the group decides which backend a token opens                             |
| App API   | API Gateway (HTTP API), Lambda                                             | Read and write, only with the scopes of the own backend                                  |
| Data      | DynamoDB (on demand, PITR, deletion protection), KMS                       | One table and one key per person                                                         |
| Bank sync | EventBridge Scheduler, Lambda, Secrets Manager                             | At 07:00 and 19:00: new transactions as suggestions, balance, month close, notifications |
| AI        | Lambda (MCP server) for Claude, Lambda with Bedrock for the monthly review | Read only: IAM without `PutItem`, data filter before every answer                        |
| Backups   | DynamoDB PITR, AWS Backup, SNS                                             | 35 days to the second, 12 months monthly with a copy in Ireland                          |
| Costs     | AWS Budgets                                                                | Mail from 80 % of the monthly budget                                                     |

## Isolation between people

A single check would be enough on a good day. There are five, and each one holds on its own:

| Layer       | What it checks                                                                                                                              | Where                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Token       | The trigger reads the group and puts only the scopes of the person’s own backend into the token. No group or several groups: no data scope. | `backend/functions/login_scopes`  |
| API Gateway | Every route requires the scopes of its backend. A foreign token never reaches the Lambda.                                                   | `infra/modules/backend`           |
| Lambda      | Serves only `OWNER_SUB`. If the value is missing, it refuses everyone.                                                                      | `backend/shared/ledger/access.py` |
| Key         | Only the named roles of this backend may decrypt. The account administers the key but cannot read with it or grant itself access.           | `infra/modules/data`              |
| Backup      | Vaults under the person’s own key, including the copy in Ireland (multi-region key).                                                        | `infra/modules/backup`            |

The app picks its API from a claim in the token and accepts only addresses below its own domain. No public file lists
the people. The limit of this design: whoever administers the AWS account could change policies. Every such change is
in CloudTrail, and the app says so under “Who sees your data”.

## What the AI sees

The MCP server and the monthly review share six read-only tools (`backend/shared/ledger/tools.py`): `month_overview`,
`balances`, `transactions`, `plan`, `loans` and `pots`. They see merchant names, amounts and dates, but no notes and no payment
references. Categories marked as sensitive (health is from the start) appear only as a monthly total.

The bank sync asks a model in Bedrock (Frankfurt) for the category of transactions that no contract or rule explains. It
sends merchant, amount, direction and the previous choice for that merchant. The answer is a suggestion; only a person
confirms. The payment reference is used for matching and is not stored.

## Data model

One DynamoDB table per person, `pk = USER#<sub>`:

| `sk`             | Content                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROFILE`        | Categories, plans (stages and outliers), items with contracts, loans, pots, rules, month closes, reviews. `version` guards against concurrent writes, `schema` names the format |
| `TX#<date>#<id>` | A transaction                                                                                                                                                                   |
| `PENDING#<id>`   | A suggestion from the bank sync with its origin (contract, rule, history, AI)                                                                                                   |
| `SEEN#<ref>`     | Keeps a bank transaction from arriving twice                                                                                                                                    |
| `BAL#<date>`     | Balance at the last sync of the day                                                                                                                                             |
| `SYNC`           | Time, balances and consent expiry of the last sync                                                                                                                              |
| `PUSH`           | VAPID key pair and the subscribed devices                                                                                                                                       |

The project started in German, and the stored format still speaks it: profile keys such as `posten` (items) and codes such
as `umb` (transfer) are data, and renaming them would mean migrating every table, backup and export. The translation sits in
exactly one place on each side, `backend/shared/ledger/stored.py` and `frontend/js/core/stored.js`; the rest of the code
only knows the English names.

| Field `k`   | Meaning                                          |
| ----------- | ------------------------------------------------ |
| none        | Variable spending; a negative amount is a refund |
| `in`, `fix` | Income; contract or loan instalment              |
| `umb`       | Transfer into a pot                              |
| `al`        | Refund without a category yet                    |
| `ign`       | Ignored                                          |

Parts of a split transaction point to the bank transaction with `of`; it keeps the rest and the full amount in `ta`.

**Changing the profile format** follows expand and contract: add the new field and fill it on reading, raise `SCHEMA` in
`schema.py` and `core/migrations.js` with the same step (a test compares both), remove the old field only when no app writes it any
more. The backend answers older apps with 426, and they reload instead of overwriting new fields.

## Offline and sync

- **Snapshot:** the last `/state` answer is in IndexedDB. The app draws from it at once and loads in the background. It redraws
  only if something changed, and never while a sheet is open.
- **Outbox:** every change goes into a queue on the device first and is sent in order, with retries after 5, 15 and 60 seconds.
  The server accepts the same change twice.
- **Merge:** if another device or the bank sync changed the profile (409), three versions are merged: last seen, own, server. Where
  both changed the same value, the own change wins.
- **App files:** the service worker serves from its cache and checks in the background. A new version applies only when all its files
  are there, so old and new never mix. New files belong in `SHELL` in `sw.js`; a test checks the list.
- **Sign-out** removes snapshot and queue. Only a rejection by Cognito signs out, a dead spot does not.

## Code layout of the app

ES modules, loaded as they are. Imports point downwards; ESLint enforces it for the two lowest layers.

| Folder                              | Content                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `core/`                             | State, dates, numbers, text, stored format and its migrations                                       |
| `model/`                            | All calculations, without any UI: months, matching, forecast by day, loans, pots, savings potential |
| `sync/`                             | Sign-in, API, snapshot, outbox, merge, app updates                                                  |
| `ui/`                               | Building blocks: components, charts, icons, sheets, toasts, undo                                    |
| `sheets/`                           | Everything that slides up over a page                                                               |
| `pages/`                            | Account, month, cash flow, category, search, year, wealth, settings, setup                          |
| `events.js`, `router.js`, `main.js` | Taps and inputs, addresses, start                                                                   |

A button names its action in `data-act`; the module it belongs to registers the handler in `ACTIONS`. The model is mirrored in
`backend/shared/ledger/model.py` for the AI tools, and tests compare both sides with the same data.

The diagram is drawn by `scripts/architecture.py` (`make diagram`), the screenshots in the README by `scripts/screenshots.py`
(`make screenshots`).

Fonts and icons: Geist (SIL OFL), Phosphor (MIT).
