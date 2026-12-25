# Decisions

What was decided on purpose, and why. New decisions go here, outdated ones are removed.

## Product

- **The account comes first, not the budget.** The start page answers “how much is there, how long does it last, what is free”. Budgets
  are a means to that end.
- **Free money instead of advice.** The app says what is possible and from when. It does not recommend repaying a loan or cutting
  a category, and voluntary repayments never trigger a warning.
- **One idea of “plan”.** All comparisons use the balance at the end of the previous month plus the month’s plan. A plan frozen at the
  start of the year was rejected; the plan starts again each month from the real balance.
- **A payment counts in the month it leaves the account.** Earlier versions counted rent on the 30th for the next month, and
  the month-end balance then differed from the bank’s.
- **Transactions come only from the bank.** By hand there is only splitting, for example cash, and moving money between pots.
- **Little AI.** It suggests categories and writes one review a month. Free questions in the app were removed; for
  those there is the Claude connector.
- **Pastel colours, strong ones only for trouble.** Every category keeps its colour everywhere; red means overdrawn or over budget.

## Technology

- **No framework and no build step.** The app is served as written: ES modules, no bundler, no runtime dependency. In return, charts and
  components are hand-made. Development tools (Prettier, ESLint, Ruff) are the exception and never ship.
- **The model exists twice,** in JavaScript for the app and in Python for the AI tools. The app must calculate offline, the tools must
  not depend on a browser. Tests run both on the same data.
- **The stored format stays German.** Renaming keys would touch every table, backup and export for no gain to anyone using the app.
  One translation layer per side keeps it out of the code ([data model](architecture.md#data-model)).
- **One backend per person instead of one table for all.** It costs about $2.50 a month and buys a boundary that does not depend on a
  correct `WHERE`. Sign-in and app files stay shared.
- **Merging into `main` deploys.** There is no staging environment; the test person is a complete second backend, and the plan is checked for
  deletions before every deployment.
- **Browser tests over unit tests in the app.** They run the real app on a fixed day with invented data, split into as many parts as the
  machine has cores. A small script does this instead of another dependency.
- **AI models in Frankfurt.** Data stays in the region. Models are a variable, not a design decision.

## Ideas

- **Later:** suggest yearly payments of the previous year as outliers, once a full year of bank data exists.
- **Rejected:** notifications per category, starting the bank sync by hand, a yearly review by the AI, spreading the buffer at the end of
  the month, tax labels, saved scenarios, goals for pots.
