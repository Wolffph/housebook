<img src="docs/logo.svg" width="72" alt="">

# Housebook

![Version](https://img.shields.io/badge/version-4.0.0-4057C2)
![Python](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)
![Terraform](https://img.shields.io/badge/Terraform-AWS-7B42BC?logo=terraform&logoColor=white)
![Frontend](https://img.shields.io/badge/frontend-vanilla%20JS%2C%20no%20build-1D2145)
[![License](https://img.shields.io/badge/license-MIT-3D6523)](LICENSE)

A personal finance app for the iPhone that answers the question a bank app does not: **can I afford it, and from when?**

It fetches transactions from the bank twice a day, sorts them, and works out the balance for every day of the coming
years. From that it knows how much money is free without ever dropping below your reserve.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/afford-dark.png">
    <img src="docs/screens/afford-light.png" width="48%" alt="Afford check: a sofa for 3,500 euros works from 28 March">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/account-dark.png">
    <img src="docs/screens/account-light.png" width="48%" alt="Account: balance today and forecast for the next five weeks">
  </picture>
</p>

## What it does

- **Account:** today’s balance, a day-by-day forecast for up to a year, free money, what comes next, what needs doing.
- **Can I?** Enter an amount and see from which payday it works and what is left afterwards. One tap puts it into the plan.
- **Month:** what is left per category, where the money flows, fixed costs in a calendar, how the month compares with the plan.
- **Wealth:** account, pots and loans in one line, and which loan ends when.
- **Offline first:** opens instantly with the last snapshot; changes made offline are sent later and merged.
- **Several people** share one address, each with their own database, encryption key and bank access.
- **AI, read only:** a monthly review and a connector for Claude, both without write access and without notes.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/month-dark.png">
    <img src="docs/screens/month-light.png" width="48%" alt="Month: what is left per category">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/flow-dark.png">
    <img src="docs/screens/flow-light.png" width="48%" alt="Cash flow: contracts, loans, saving, everyday spending and what is left over">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/wealth-dark.png">
    <img src="docs/screens/wealth-light.png" width="48%" alt="Wealth: account, savings and loans over two years">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/contracts-dark.png">
    <img src="docs/screens/contracts-light.png" width="48%" alt="Contracts: a calendar with the fixed costs of the month">
  </picture>
</p>

_All names and amounts in the pictures are invented._

## How it is built

![Architecture](docs/architecture.svg)

| Part           | Built with                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------ |
| App            | ES modules without framework, bundler or runtime dependencies; service worker, IndexedDB, SVG charts drawn by hand |
| Backend        | Python 3.13 on AWS Lambda, API Gateway, DynamoDB, EventBridge Scheduler, Bedrock                                   |
| Sign-in        | Cognito with authorization code + PKCE; optional app lock with Face ID (WebAuthn)                                  |
| Infrastructure | Terraform only; one stack for the shared parts, one per person                                                     |
| Delivery       | GitHub Actions with OIDC: test, plan with delete protection, deploy, smoke test                                    |

Worth a look:

- [`model/timeline.js`](frontend/js/model/timeline.js): the forecast by day, free money and the afford check
- [`sync/sync.js`](frontend/js/sync/sync.js): outbox queue and three-way merge for offline changes
- [`ledger/bank.py`](backend/shared/ledger/bank.py): how a bank transaction finds its contract, loan or category
- [`login_scopes`](backend/functions/login_scopes/handler.py) and [`modules/data`](infra/modules/data/main.tf): how people are kept apart, down to the KMS key policy
- [`tf_plan.sh`](.github/scripts/tf_plan.sh): the pipeline stops if a plan would delete data, keys or logins

## Try it

```bash
make preview      # invented demo data, then open http://localhost:8000/?demo
```

This needs only Python. The demo runs entirely in the browser and saves nothing.

## Develop

```bash
pip install -r backend/requirements-dev.txt -r tests/frontend/requirements.txt && playwright install chromium
npm ci            # linters only
make test-fast    # backend and hook tests, seconds
make test         # everything, including the app in a real browser
make lint         # ruff, prettier, eslint
```

```
frontend/   the app: index.html, app.css, sw.js and js/ (core, model, sync, ui, sheets, pages)
backend/    Lambda functions, the shared package `ledger` and their tests
infra/      Terraform: bootstrap, prod (shared stack), person (one per additional person), modules
tests/      browser tests and tests of the commit hooks
scripts/    build, demo data, architecture diagram, screenshots, restore
```

## Documentation

- [Architecture](docs/architecture.md): components, isolation between people, data model, offline sync, code layout
- [How the numbers work](docs/calculations.md): matching, months, forecast, plan comparison
- [Setup](docs/setup.md): from an empty AWS account to the app on the phone
- [Operations](docs/operations.md): bank sync, people, backups, deployment, costs, limits
- [Decisions](docs/decisions.md): what was decided and why
- [Changelog](CHANGELOG.md): also shown in the app under “What’s new”

## Status and license

This is version 4.0.0, published as a finished snapshot. The app is in daily use and deployed from a private repository.

[MIT](LICENSE). The font Geist (SIL OFL) and the Phosphor icons (MIT) keep their own [licenses](frontend/fonts).
