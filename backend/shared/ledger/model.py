"""Calculation model, same logic as in the PWA (frontend/js/model/). A test checks that both calculate
the same.

All profiles here are decoded (see stored.decode_profile); transactions are in the stored format.
"""

import calendar
from collections.abc import Iterable, Sequence
from datetime import date, datetime
from itertools import combinations
from zoneinfo import ZoneInfo

from . import stored
from .stored import Profile, Tx

LAST_MONTH = "2045-12"  # loan simulations stop here

# A loose payment pays a contract if the amount is within this share and the payday at most this many days away
MATCH_TOLERANCE, MATCH_DAYS = 0.15, 20

# A pot withdrawal and its credit are at most this many days apart; combinations are searched among the closest ones
TWIN_DAYS = 5
TWIN_MAX = 8


def today() -> str:
    return datetime.now(ZoneInfo("Europe/Berlin")).strftime("%Y-%m-%d")


# ---------- Months and contracts ----------


def add_months(month: str, n: int) -> str:
    y, m = int(month[:4]), int(month[5:7]) - 1 + n
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def months_between(a: str, b: str) -> int:
    return (int(b[:4]) - int(a[:4])) * 12 + int(b[5:7]) - int(a[5:7])


def is_due(contract: dict, month: str) -> bool:
    """Is a contract due in this month? every: 1 monthly, 3 quarterly, 12 yearly; anchor: first month."""
    anchor = contract.get("anchor") or "2000-01"
    if month < anchor or (contract.get("end") and month > contract["end"]):
        return False
    return months_between(anchor, month) % int(contract.get("every") or 1) == 0


def is_expected(contract: dict, month: str) -> bool:
    """Due and not suspended (“Not this month”, field skip). Like isExpected in the app."""
    return is_due(contract, month) and month not in (contract.get("skip") or [])


def due_date(contract: dict, month: str) -> str:
    """Due date of a contract for a month. Every payment counts in the month it goes out (rent on 30 Nov: November)."""
    y, m = int(month[:4]), int(month[5:7])
    return f"{month}-{min(int(_num(contract.get('day')) or 1), calendar.monthrange(y, m)[1]):02d}"


def _days_apart(a: str, b: str) -> int:
    return abs((date.fromisoformat(a) - date.fromisoformat(b)).days)


def _around(month: str) -> tuple[str, ...]:
    """Months a payment booked in this month may count for."""
    return (add_months(month, -1), month, add_months(month, 1), add_months(month, 2))


# ---------- Plan ----------


def plan_for(plan: dict | None, month: str) -> float:
    if not plan:
        return 0
    for one_off in plan.get("outliers", []):
        if one_off["m"] == month:
            return one_off["a"]
    stages = sorted((s for s in plan.get("stages", []) if s["from"] <= month), key=lambda s: s["from"])
    return stages[-1]["a"] if stages else 0


def _num(x) -> float:
    try:
        return float(x or 0)
    except (TypeError, ValueError):
        return 0.0


def is_contract_based(item: dict) -> bool:
    """Items with contracts that have amounts plan themselves from the sum of the contracts due."""
    return any(_num(v.get("a")) > 0 for v in (item or {}).get("contracts") or [])


def item_plan(item: dict, month: str) -> float:
    if is_contract_based(item):
        return sum(
            contract_amount(item, v, month) for v in item["contracts"] if _num(v.get("a")) > 0 and is_expected(v, month)
        )
    return plan_for(item.get("plan"), month)


def later_stage(item: dict, month: str) -> dict | None:
    """If exactly one contract of the item has an amount and runs monthly: the stage valid in this month that lies
    after its start, otherwise None. A stage above €0 is required to replace it. Like laterStages in the app.
    """
    with_amount = [v for v in (item or {}).get("contracts") or [] if _num(v.get("a")) > 0]
    if len(with_amount) != 1 or int(with_amount[0].get("every") or 1) != 1 or not with_amount[0].get("anchor"):
        return None
    start = with_amount[0]["anchor"]
    stages = sorted(
        (s for s in (item.get("plan") or {}).get("stages", []) if start < s["from"] <= month and _num(s["a"]) > 0),
        key=lambda s: s["from"],
    )
    return stages[-1] if stages else None


def contract_amount(item: dict, contract: dict, month: str) -> float:
    """Amount of a contract in a month, with a later stage. Like contractAmount in the app."""
    stage = later_stage(item, month) if _num(contract.get("a")) > 0 else None
    return stage["a"] if stage else _num(contract.get("a"))


def active_categories(profile: Profile) -> list[dict]:
    return [c for c in profile.get("cats", []) if not c.get("archived")]


def category_name(profile: Profile, category_id: str) -> str:
    for c in profile.get("cats", []):
        if c["id"] == category_id:
            return c["name"]
    return category_id


# ---------- Which month does a payment count for? ----------


def fixed_month(t: Tx, contract: dict) -> str | None:
    """Month fixed by hand (for). Transition to profile version 5: if the contract has wasPrev and the transaction has
    no fm yet, the app has not yet shifted for; then it counts one month earlier here (only in the calculation, the
    transaction stays). If the shifted month were more than two months from the transaction, for no longer applies
    (like the app: for removed).
    """
    month = t.get("for")
    if month and contract.get("wasPrev") and not t.get("fm"):
        month = add_months(month, -1)
        return month if abs(months_between(t["d"], month)) <= 2 else None
    return month


def assign_month(t: Tx, contract: dict) -> str:
    """The month fixed by hand (for), otherwise the one whose due date is closest to the booking date."""
    fixed = fixed_month(t, contract)
    if fixed and is_due(contract, fixed):
        return fixed
    booked = t["d"][:7]
    candidates = [m for m in _around(booked) if is_due(contract, m)]
    if not candidates:
        return booked
    return min(candidates, key=lambda m: _days_apart(due_date(contract, m), t["d"]))


def _median(xs: Sequence[int]) -> float:
    h = len(xs) // 2
    return xs[h] if len(xs) % 2 else (xs[h - 1] + xs[h]) / 2


def loan_months(tx: list[Tx]) -> dict[int, str]:
    """Loan instalments have no contract and count in the booking month. Weekend exception: an instalment on the 1st to
    5th counts for the previous month if the loan’s other instalments usually come at month end (median day from 25,
    at least two) and the previous month has no instalment yet, not even one moved there itself (instalment on 1
    Dec, extra repayment on 3 Dec: only the instalment counts for November). Once per assignment, in order for each
    loan. id of the object → month. Like loanMonth in the app.
    """
    by_loan, out = {}, {}
    for t in tx:
        if t.get("l") and not t.get("of"):
            by_loan.setdefault(t["l"], []).append(t)
    for rows in by_loan.values():
        rows.sort(key=lambda t: (t["d"], str(t.get("id"))))
        days, seen = sorted(int(t["d"][8:10]) for t in rows), set()
        for t in rows:
            month, day = t["d"][:7], int(t["d"][8:10])
            if day <= 5 and len(rows) >= 3:
                others = list(days)
                others.remove(day)
                previous = add_months(month, -1)
                if _median(others) >= 25 and previous not in seen:
                    month = previous
            seen.add(month)
            out[id(t)] = month
    return out


def transaction_contract(profile: Profile, t: Tx) -> dict | None:
    """Contract of a transaction: t['v'], otherwise (item chosen by hand) the contract with a matching amount or the
    only one. Like transactionContract in the app.
    """
    item = next((p for p in profile.get("items", []) if p["id"] == t.get("p")), None) if t.get("p") else None
    contracts = [v for v in (item or {}).get("contracts") or [] if not v.get("occ")]
    if t.get("v"):
        return next((v for v in contracts if v.get("id") == t.get("v")), None)
    same = [v for v in contracts if abs(contract_amount(item, v, assign_month(t, v)) - abs(t["a"])) < 0.005]
    if len(same) == 1:
        return same[0]
    return contracts[0] if len(contracts) == 1 else None


Match = tuple[Tx, dict, str]


def match_contracts(profile: Profile, item: dict, txs: list[Tx], extra: Iterable[Tx] = ()) -> list[Match]:
    """Which transaction pays which contract of the item, for which month? Like matchContracts in the app: fixed (v,
    month from assign_month), otherwise by date transaction_contract or the contract with the closest amount (±15 %, on
    a tie the nearer payday). Month of a loose transaction: only open due months with a payday at most 20 days away;
    the booking month if the payment was already due there, otherwise the next payday. extra (open suggestions)
    afterwards. List of (transaction, contract, month).
    """
    contracts, out = item.get("contracts") or [], []

    def is_taken(contract, month):
        return any(c is contract and m == month for _, c, m in out)

    def days_to_payday(t, contract, month):
        return _days_apart(due_date(contract, month), t["d"])

    def open_month(t, contract):
        booked = t["d"][:7]
        candidates = [
            m
            for m in _around(booked)
            if is_due(contract, m) and days_to_payday(t, contract, m) <= MATCH_DAYS and not is_taken(contract, m)
        ]
        own = next((m for m in candidates if m == booked and due_date(contract, m) <= t["d"]), None)
        return own or min(candidates, key=lambda m: days_to_payday(t, contract, m), default=None)

    def amount_gap(t, contract, month):
        return abs(abs(t["a"]) - contract_amount(item, contract, month))

    def fits(t, contract, month):
        tolerance = contract_amount(item, contract, month) * MATCH_TOLERANCE + 0.005
        return _num(contract.get("a")) > 0 and amount_gap(t, contract, month) <= tolerance

    def assign(rows):
        loose = []
        for t in rows:
            if t.get("p") != item["id"]:
                continue
            fixed = next((c for c in contracts if c.get("id") == t.get("v")), None) if t.get("v") else None
            if fixed is not None:
                out.append((t, fixed, assign_month(t, fixed)))
            else:
                loose.append(t)
        for t in sorted(loose, key=lambda t: (t["d"], str(t.get("id")))):
            contract = transaction_contract(profile, t)
            if contract is not None:
                # Only a matching amount looks for an open month (a special payment besides the salary does not)
                month = open_month(t, contract)
                if not (month and fits(t, contract, month)):
                    month = assign_month(t, contract)
                out.append((t, contract, month))
                continue
            candidates = []
            for c in contracts:
                if c.get("occ") or not _num(c.get("a")) > 0:
                    continue
                month = open_month(t, c)
                if month and fits(t, c, month):
                    candidates.append((amount_gap(t, c, month), days_to_payday(t, c, month), c, month))
            if candidates:
                best = min(candidates, key=lambda e: (e[0], e[1]))
                out.append((t, best[2], best[3]))

    assign(txs)
    assign(extra or ())
    return out


Matches = dict[int, tuple[dict | None, str]]

_match_cache: dict = {}


def match_transactions(profile: Profile, tx: list[Tx]) -> Matches:
    """Assignment of all transactions (id of the object → (contract, month)); cached for the same list and the same
    profile.
    """
    cache = _match_cache
    if cache.get("tx") is tx and cache.get("profile") is profile and cache.get("n") == len(tx):
        return cache["matches"]
    matches, own = {}, [t for t in tx if not t.get("of")]
    for item in profile.get("items", []):
        for t, contract, month in match_contracts(profile, item, own):
            matches[id(t)] = (contract, month)
    for key, month in loan_months(own).items():  # Loan instalments without a contract
        matches[key] = (None, month)
    # Parts (of, e.g. the rest of a split salary) pay no contract; they count in the month of their transaction
    by_id = {t.get("id"): t for t in own}
    for t in tx:
        origin = by_id.get(t.get("of")) if t.get("of") else None
        if origin is not None and origin.get("p"):
            matches[id(t)] = matches.get(id(origin)) or (None, origin["d"][:7])
    cache.clear()
    cache.update(tx=tx, profile=profile, n=len(tx), matches=matches)
    return matches


def transaction_month(profile: Profile, t: Tx, matches: Matches | None = None) -> str:
    """Which month does a transaction count for? Like transactionMonth in the app: assignment from
    match_transactions, otherwise via its contract (rent for November, booked only on 1 Dec because of a weekend:
    November), loan instalments via loan_months, otherwise the booking month.
    """
    if matches is None:
        matches = match_transactions(profile, [t])
    match = matches.get(id(t))
    if match:
        return match[1]
    contract = transaction_contract(profile, t)
    return assign_month(t, contract) if contract else t["d"][:7]


# ---------- Loans ----------


def _is_annuity(loan: dict) -> bool:
    return 0 < loan["til"] <= loan["rate"]


def monthly_interest_rate(loan: dict) -> float:
    """Interest per month from instalment (rate), repayment (til) and remaining debt (bal) at the reference date;
    rate == til is interest-free, likewise without repayment or with repayment above the instalment. Like
    monthlyInterest in the app.
    """
    return (loan["rate"] - loan["til"]) / loan["bal"] if _is_annuity(loan) and loan["bal"] > 0 else 0.0


def annual_interest_rate(loan: dict) -> float:
    """Annual interest rate in percent."""
    return monthly_interest_rate(loan) * 1200


def simulate_loan(loan: dict, current: str | None = None, include_future_extras: bool = False) -> list[dict]:
    """Rows per month like simulateLoan in the app: instalment is the amount actually due (repayment + interest),
    the last one only the rest plus interest. Extra repayments are voluntary: without include_future_extras one only
    counts once its month is not after the current one (current, otherwise today). The app calculates it the same
    way.
    """
    rows, balance, rate = [], float(loan["bal"]), monthly_interest_rate(loan)
    current = current or today()[:7]
    month = add_months(loan.get("asOf") or current, 1)
    while balance > 0.005 and month <= LAST_MONTH:
        interest, instalment = balance * rate, loan["rate"]
        if _is_annuity(loan):
            last = balance <= loan["rate"] - interest + 0.005
            repayment = balance if last else loan["rate"] - interest
            instalment = repayment + interest
        else:
            repayment = min(max(0, loan["til"]), balance)
        balance -= repayment
        extras = sum(
            x["a"] for x in loan.get("extras", []) if x["m"] == month and (include_future_extras or x["m"] <= current)
        )
        extra = min(balance, extras)
        balance -= extra
        rows.append(
            {
                "month": month,
                "instalment": instalment,
                "repayment": repayment,
                "interest": interest,
                "extra": extra,
                "balance": max(0.0, balance),
            }
        )
        month = add_months(month, 1)
    return rows


def payoff_month(loan: dict) -> str:
    """Payoff month including all planned extra repayments."""
    rows = simulate_loan(loan, include_future_extras=True)
    return rows[-1]["month"] if rows else (loan.get("asOf") or today()[:7])


def loan_payments(profile: Profile, month: str, current: str | None = None) -> float:
    total = 0.0
    for loan in profile.get("loans", []):
        if month <= (loan.get("asOf") or current or today()[:7]):
            total += loan["rate"]
            continue
        row = next((r for r in simulate_loan(loan, current) if r["month"] == month), None)
        if row:
            total += row["instalment"] + row["extra"]
    return total


# ---------- Month figures ----------


def actual_for_item(profile: Profile, tx: list[Tx], item_id: str, month: str) -> float:
    """Actual amount of an item (or stored.LOAN_ITEM) in a month according to the transactions; the group comes from the
    item, not from t['k'].
    """
    matches = match_transactions(profile, tx)
    loans = item_id == stored.LOAN_ITEM
    return sum(
        abs(t["a"])
        for t in tx
        if (t.get("l") if loans else t.get("p") == item_id) and transaction_month(profile, t, matches) == month
    )


def follows_bank(profile: Profile, tx: list[Tx], month: str) -> bool:
    """Closed and with its own item transaction: then according to the bank, otherwise plan (opening month without
    transactions). Like followsBank in the app.
    """
    actual = profile.get("actual") or {}
    if actual.get(month) is None or month <= min(actual):  # Opening month before the bank sync stays plan
        return False
    matches = match_transactions(profile, tx)
    return any(t.get("p") and transaction_month(profile, t, matches) == month for t in tx)


def budget_lines(profile: Profile, month: str, current: str | None = None, tx: list[Tx] | None = None) -> dict:
    """Income, fixed costs and savings of a month, one row {id, name, amount} per item; loans are a fixed cost."""
    from_bank = tx is not None and follows_bank(profile, tx, month)

    def amount(item):
        return actual_for_item(profile, tx, item["id"], month) if from_bank else item_plan(item, month)

    def group(code):
        return [
            {"id": p["id"], "name": p["name"], "amount": amount(p)} for p in profile.get("items", []) if p["g"] == code
        ]

    loans = (
        actual_for_item(profile, tx, stored.LOAN_ITEM, month) if from_bank else loan_payments(profile, month, current)
    )
    loan_line = {"id": stored.LOAN_ITEM, "name": "Loan instalments", "amount": loans}
    return {"income": group(stored.INCOME), "fixed": [*group(stored.FIXED), loan_line], "savings": group(stored.SAVING)}


def _is_variable(t: Tx) -> bool:
    """Spending from a category: not paid from a pot and not of another kind."""
    return not t.get("from") and not t.get("k")


def spent_by_category(profile: Profile, tx: list[Tx], month: str, gross: bool = False) -> dict[str, float]:
    """Spending per category; gross: only expenses (a > 0), without deducting refunds."""
    out = {c["id"]: 0.0 for c in active_categories(profile)}
    for t in tx:
        if t["d"][:7] == month and _is_variable(t):
            out[t["c"]] = out.get(t["c"], 0.0) + (max(0.0, t["a"]) if gross else t["a"])
    return out


def yearly_budget(profile: Profile, tx: list[Tx], category_id: str, month: str, current: str | None = None) -> dict:
    """Budget per year (category flag yearly), like yearInfo in the app: the plan stays monthly (one twelfth). Period
    from January, or from the first month with transactions, to December; spent up to this month, at most up to
    today. Spent means booked: only the app counts open upcoming expenses, their assignment to bank transactions
    lives there. Twelfths are rounded to cents; a difference of up to half a cent per month counts as exactly on
    target (left 0). monthly_plan_until: switched mid-year (yearlyFrom); the monthly plans count up to this month.
    """
    current = current or today()[:7]
    year, first = month[:4], min((t["d"][:7] for t in tx), default=None)
    start = max(f"{year}-01", first) if first else f"{year}-01"
    if start > month:
        start = f"{year}-01"
    months, m = [], start
    while m <= f"{year}-12":
        months.append(m)
        m = add_months(m, 1)
    until = min(month, current)
    budget = sum(plan_for(profile.get("plans", {}).get(category_id), m) for m in months)
    spent = sum(t["a"] for t in tx if t.get("c") == category_id and _is_variable(t) and start <= t["d"][:7] <= until)
    left = 0.0 if abs(budget - spent) <= 0.005 * len(months) else budget - spent
    out = {"since": start, "budget": round(budget, 2), "spent": round(spent, 2), "left": round(left, 2)}
    switched = next((c.get("yearlyFrom") for c in profile.get("cats", []) if c["id"] == category_id), None)
    if switched and start < switched <= months[-1]:
        out["monthly_plan_until"] = add_months(switched, -1)
    return out


def month_model(profile: Profile, tx: list[Tx], month: str, current: str | None = None) -> dict:
    """Basic calculation: closed months with item transactions according to the bank, otherwise plan. Variable
    spending, closed: as booked; otherwise the amount spent plus the open budget per category (open): a refund is
    saved, not new money to spend, and an overspent category does not cancel out another’s open budget. Before the
    reference month current (otherwise today) nothing is open any more, even without a close. Like model in the app.
    """
    lines = budget_lines(profile, month, current, tx)
    plan = {c["id"]: plan_for(profile.get("plans", {}).get(c["id"]), month) for c in active_categories(profile)}
    spent = spent_by_category(profile, tx, month)
    totals = {group: sum(row["amount"] for row in rows) for group, rows in lines.items()}
    spent_variable = sum(spent.values())
    closed = (profile.get("actual") or {}).get(month) is not None
    gross = spent_by_category(profile, tx, month, gross=True)
    nothing_open = closed or month < (current or today()[:7])
    open_budget = 0.0 if nothing_open else sum(max(0.0, a - gross[c]) for c, a in plan.items())
    return {
        "lines": lines,
        "plan": plan,
        "spent": spent,
        "income": totals["income"],
        "fixed_costs": totals["fixed"],
        "savings": totals["savings"],
        "planned_variable": sum(plan.values()),
        "spent_variable": spent_variable,
        "effective_variable": spent_variable + open_budget,
        "open": open_budget,
    }


def advances(tx: list[Tx], month: str) -> dict[str, float]:
    """Advances and refunds without category (older data): advanced (a > 0) against refunded (a < 0)."""
    rows = [t for t in tx if t.get("k") == stored.UNASSIGNED and t["d"][:7] == month]
    advanced = sum(t["a"] for t in rows if t["a"] > 0)
    refunded = -sum(t["a"] for t in rows if t["a"] < 0)
    return {"advanced": round(advanced, 2), "refunded": round(refunded, 2), "net": round(refunded - advanced, 2)}


def pot_balances(profile: Profile) -> dict[str, float]:
    out = {p["id"]: 0.0 for p in profile.get("pots", [])}
    for t in profile.get("potTx", []):
        out[t["pot"]] = out.get(t["pot"], 0.0) + t["a"]
    return out


# ---------- Balance at month end (like endBalance in the app) ----------


def _total(t: Tx) -> float:
    """Whole amount of a split transaction (ta); when fully distributed the transaction itself is €0."""
    return t["ta"] if t.get("ta") is not None else t["a"]


def _pending_months(profile: Profile, tx: list[Tx], pending: list[Tx]) -> list[tuple[Tx, str]]:
    """Open suggestions with a contract or loan: (suggestion, month). Assignment as in projectMonthEnd in the app
    (match_contracts with extra), loan instalments against the instalments already booked.
    """
    if not pending:
        return []
    own, out = [t for t in tx if not t.get("of")], []
    for item in profile.get("items", []):
        out += [
            (t, month) for t, _, month in match_contracts(profile, item, own, pending) if any(t is q for q in pending)
        ]
    booked_months = loan_months(own)
    for q in pending:
        if q.get("l"):
            rows = [t for t in own if t.get("l") == q["l"]]
            days = sorted(int(t["d"][8:10]) for t in rows)
            month = q["d"][:7]
            previous = add_months(month, -1)
            taken = {booked_months[id(t)] for t in rows}
            moves = int(q["d"][8:10]) <= 5 and len(days) >= 2 and _median(days) >= 25 and previous not in taken
            out.append((q, previous if moves else month))
    return out


def month_shift(profile: Profile, tx: list[Tx], month: str, pending: Iterable[Tx] = ()) -> float:
    """Payments that moved in the neighbouring month: the bank balance at the end of a month does not include what
    counts for it (or earlier) but only went out later (November rent on 1 Dec), but does include what already went
    out in it for a later month (electricity for 1 Dec on 30 Nov). The former counts with its sign (income positive,
    spending negative), the latter reversed. Split salary with the whole receipt (ta), parts (of) not separately,
    loan instalments and open suggestions included. Like shift in the app.
    """
    matches = match_transactions(profile, tx)
    groups = {p["id"]: p.get("g") for p in profile.get("items", [])}
    rows = [(t, matches[id(t)][1]) for t in tx if not t.get("of") and (t.get("p") or t.get("l")) and id(t) in matches]
    total = 0.0
    for t, counts_for in rows + _pending_months(profile, tx, list(pending or [])):
        booked = t["d"][:7]
        amount = (1 if groups.get(t.get("p")) == stored.INCOME else -1) * abs(_total(t))
        if counts_for <= month < booked:
            total += amount
        elif booked <= month < counts_for:
            total -= amount
    return total


def pot_withdrawal_twins(profile: Profile, tx: list[Tx]) -> set[int]:
    """Withdrawals from a pot whose money is already booked as a credit (refund in a category, same amount, at most
    five days apart): the same movement, counts only through the transaction. With its own bank transaction (txId)
    never twice. Each credit cancels one withdrawal or several that together make up its amount (two pots emptied,
    one bank transfer): single ones first, then as few and as close in date as possible, searched among the closest
    TWIN_MAX. Indices into potTx. Like potWithdrawalTwins in the app.
    """
    rows = [
        (i, q)
        for i, q in enumerate(profile.get("potTx", []))
        if q.get("k") == "transfer" and q.get("giro") and not q.get("txId") and q["a"] < 0
    ]
    if not rows:
        return set()
    credits = [
        t
        for t in tx
        if _total(t) < 0 and not t.get("of") and not t.get("from") and t.get("k") in (None, "", stored.UNASSIGNED)
    ]
    out, used = set(), set()
    for i, q in sorted(rows, key=lambda r: (r[1]["d"], str(r[1].get("id")))):
        fit = [
            (_days_apart(t["d"], q["d"]), t["d"], str(t.get("id")))
            for t in credits
            if str(t.get("id")) not in used and abs(_total(t) - q["a"]) < 0.005
        ]
        fit = [f for f in fit if f[0] <= TWIN_DAYS]
        if fit:
            used.add(min(fit)[2])
            out.add(i)
    for t in sorted((t for t in credits if str(t.get("id")) not in used), key=lambda t: (t["d"], str(t.get("id")))):
        near = sorted(
            (_days_apart(q["d"], t["d"]), q["d"], str(q.get("id")), i, q["a"]) for i, q in rows if i not in out
        )
        near = [n for n in near if n[0] <= TWIN_DAYS][:TWIN_MAX]
        for size in range(2, len(near) + 1):
            fit = [c for c in combinations(near, size) if abs(sum(n[4] for n in c) - _total(t)) < 0.005]
            if fit:
                out.update(n[3] for n in min(fit, key=lambda c: sum(n[0] for n in c)))
                break
    return out


def pot_transfers(profile: Profile, tx: list[Tx], month: str) -> float:
    """Transfers between pots and current account, effect on the account; money already booked as a credit only once
    (pot_withdrawal_twins).
    """
    twins = pot_withdrawal_twins(profile, tx)
    return sum(
        -t["a"]
        for i, t in enumerate(profile.get("potTx", []))
        if i not in twins and t.get("k") == "transfer" and t.get("giro") and t["d"][:7] == month
    )


def unassigned_net(tx: list[Tx], month: str) -> float:
    return sum(t["a"] for t in tx if t.get("k") == stored.UNASSIGNED and t["d"][:7] == month)


class Balances:
    """Balances at month end: closed ones according to the bank (plus month_shift), otherwise calculated. One object
    per request (caches intermediate values).
    """

    def __init__(self, profile: Profile, tx: list[Tx], pending: Iterable[Tx] = (), current: str | None = None):
        self.profile, self.tx, self.pending = profile, tx, list(pending or [])
        self.current = current or today()[:7]
        self.actual = profile.get("actual") or {}
        self.first = min(self.actual) if self.actual else self.current
        self._memo: dict[str, float] = {}

    def forecast(self, month: str) -> float:
        x = month_model(self.profile, self.tx, month, self.current)
        return (
            self.end(add_months(month, -1))
            + x["income"]
            - x["fixed_costs"]
            - x["savings"]
            - x["effective_variable"]
            + pot_transfers(self.profile, self.tx, month)
            - unassigned_net(self.tx, month)
        )

    def end(self, month: str) -> float:
        if month in self._memo:
            return self._memo[month]
        if self.actual.get(month) is not None:
            value = self.actual[month] + month_shift(self.profile, self.tx, month, self.pending)
        elif month <= self.first:
            value = 0.0
        else:
            # iteratively from the bottom, so that distant months need no deep recursion
            m = month
            while (
                add_months(m, -1) not in self._memo
                and add_months(m, -1) > self.first
                and self.actual.get(add_months(m, -1)) is None
            ):
                m = add_months(m, -1)
            while m < month:
                self._memo[m] = self.forecast(m)
                m = add_months(m, 1)
            value = self.forecast(month)
        self._memo[month] = value
        return value
