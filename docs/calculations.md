# How the numbers work

The method: income − fixed costs − savings − variable spending = buffer. Plans consist of **stages** (“€420 from March”)
and **outliers** (“€260 in December only”). Transactions come only from the bank; by hand there is only splitting and
moving money between pots.

## Which contract does a payment belong to?

The bank sync (`backend/shared/ledger/bank.py`) takes the first rule that fits:

1. Merchants marked as ignored: no suggestion.
2. A loan whose keyword matches: instalment.
3. An incoming payment that matches the refund keyword: refund.
4. A contract whose keyword matches, with an amount within 20 %. If several match, the more precise keyword wins.
5. A transfer to your own accounts: move to a pot.
6. Otherwise a category: your own rules first, then keywords of the subcategories, then the AI.

Every suggestion is confirmed by a person, except savings instalments that arrive with exactly the planned amount.

## Which month does a payment count in?

In the month it leaves the account, so that the balance at the end of a month is the one the bank shows. Weekends blur
this: rent due on the 30th may arrive on the 1st. A payment therefore counts for the month whose due day is closest, and
the balance is corrected by that amount (`shift`). Loan instalments have no due day; one that arrives between the 1st and
the 5th counts for the previous month if the others usually come at the end of a month.

A contract runs every 1, 3 or 12 months from an anchor month. If an item has contracts with amounts, its plan is their sum.
A salary can be split into a fixed part and a rest that goes to another income item, such as variable pay.

## The balance by day

`model/timeline.js` computes the balance for every day of the next five years:

- Contracts, instalments and transfers on their day. Anything due but missing goes out tomorrow.
- The variable budget is spread over the month by the weight of each weekday over the last 13 weeks.
- One-off spending from €250 stands on its own at the start of the month; a planned purchase on its day.
- Extra repayments count only once their month has come. They are voluntary, so they never cause a warning.

Three answers follow from it:

- **Free:** how much may leave today without falling below the reserve on any day of the next twelve months.
- **Tightest point:** the first day below zero, otherwise the lowest day below the reserve, with the reason if one item explains at least half of the gap.
- **Can I?** The first payday from which a purchase, a monthly expense or a repayment works, otherwise the highest amount that does.
  It calculates exactly what the button then puts into the plan.

## End of the month and comparison with the plan

- **End of the month** = balance at the bank + income still expected − contracts, instalments and savings still due − what is
  left of the budget. The figure holds if you stay within budget from now on.
- **What is left of a budget** is counted per category and never below zero. Refunds do not enlarge it, and one category’s overrun
  does not eat into another. Suggestions waiting for confirmation are already deducted.
- **Planned** = balance at the end of the previous month + the month’s plan. “Better” and “worse than planned” always refer to
  this figure (`planTarget`), and `planCompare` explains the difference line by line, to the cent.
- **Closed months** use the confirmed transactions. A month without any transaction for income, fixed costs or savings keeps its plan.
  The bank sync closes a month from the 3rd of the next one, once nothing is waiting for confirmation.

## Further rules

- **Projection per category:** small purchases are extrapolated, single ones above a quarter of the budget count once.
- **Reserve:** suggested as one month of fixed costs plus variable budget, rounded up to €500. It stays in the account; the emergency fund
  is separate and covers three months of basic needs, four if more than a fifth of the income varies.
- **Loans:** entered with balance, instalment and the repayment share of that instalment; the interest rate follows from these.
- **Savings potential** counts real money only. Lowering a plan that was too high is shown separately, because it saves nothing.
- **Cash flow** is computed in cents so that it always adds up: income plus what comes from the account equals all groups plus the rest.
