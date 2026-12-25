"""Read tools for Claude (MCP server and monthly review). None of them writes."""

import re

from . import model, privacy, schema, stored
from .stored import Profile, Tx

MONTH_SCHEMA = {"type": "string", "pattern": r"^\d{4}-\d{2}$", "description": "Month in YYYY-MM format"}
MONTH_PARAMETERS = ("month", "start", "end")


class ToolError(Exception):
    pass


def _status(profile: Profile, month: str) -> str:
    current = model.today()[:7]
    if month in profile.get("actual", {}):
        return "closed"
    if month == current:
        return f"in progress, as of {model.today()}"
    return "plan only" if month > current else "not closed"


def _balance_note(profile: Profile, month: str) -> str:
    closed = (profile.get("actual") or {}).get(month) is not None
    return (
        "Closed according to the bank, adjusted for payments that moved in the neighbouring month because of a weekend"
        if closed
        else "Forecast according to plan"
    )


def _same_name(a: str, b: object) -> bool:
    return a.lower() == str(b).lower()


def _item_rows(rows: list[dict]) -> list[dict]:
    return [{"item": r["name"], "amount": round(r["amount"], 2)} for r in rows]


def month_overview(profile: Profile, tx: list[Tx], month: str, pending: list[Tx] = ()) -> dict:
    x = model.month_model(profile, tx, month)
    balances_, open_advances = model.Balances(profile, tx, pending), model.advances(tx, month)
    categories = []
    for c in model.active_categories(profile):
        row = {"category": c["name"], "plan": x["plan"][c["id"]], "actual": round(x["spent"].get(c["id"], 0), 2)}
        if c.get("yearly"):  # the month uses one twelfth, plus the position in the year
            row["yearly_budget"] = model.yearly_budget(profile, tx, c["id"], month)
        categories.append(row)
    out = {
        "month": month,
        "status": _status(profile, month),
        "balance_month_end": round(balances_.end(month), 2),
        "balance_note": _balance_note(profile, month) + "; every payment counts in the month it goes out",
        "income": round(x["income"], 2),
        "fixed_costs": round(x["fixed_costs"], 2),
        "savings": round(x["savings"], 2),
        "income_items": _item_rows([r for r in x["lines"]["income"] if r["amount"]]),
        "fixed_cost_items": _item_rows(x["lines"]["fixed"]),
        "categories": categories,
    }
    # Older advances and refunds not yet assigned to a category
    if open_advances["advanced"] or open_advances["refunded"]:
        out["advances"] = open_advances
    return out


def balances(profile: Profile, tx: list[Tx], start: str, end: str, pending: list[Tx] = ()) -> dict:
    if end < start:
        raise ToolError("end is before start")
    if model.add_months(start, 120) < end:
        raise ToolError("At most ten years at once")
    calculation, out, month = model.Balances(profile, tx, pending), [], start
    while month <= end:
        out.append(
            {"month": month, "balance": round(calculation.end(month), 2), "basis": _balance_note(profile, month)}
        )
        month = model.add_months(month, 1)
    return {
        "note": "Balance at month end as at the bank; every payment counts in the month it goes out "
        "(e.g. rent on the 30th)",
        "months": out,
    }


def transactions(profile: Profile, tx: list[Tx], month: str, category: str | None = None) -> dict:
    rows = [t for t in tx if t["d"][:7] == month and not t.get("from") and not t.get("k")]
    if category:
        rows = [t for t in rows if _same_name(model.category_name(profile, t["c"]), category)]
    sensitive_ids = schema.sensitive_categories(profile)
    sensitive = [t for t in rows if t["c"] in sensitive_ids]
    out = {
        "month": month,
        "transactions": [
            {
                "date": t["d"],
                "amount": t["a"],
                "category": model.category_name(profile, t["c"]),
                "merchant": privacy.visible_merchant(t.get("n", "")),
            }
            for t in rows
            if t["c"] not in sensitive_ids
        ],
    }
    if sensitive:
        out["total_only"] = {
            model.category_name(profile, c): round(sum(t["a"] for t in sensitive if t["c"] == c), 2)
            for c in {t["c"] for t in sensitive}
        }
    return out


def _plan_fields(plan: dict) -> dict:
    return {
        "stages": [{"from": s["from"], "amount": s["a"]} for s in plan.get("stages", [])],
        "one_offs": [{"month": o["m"], "amount": o["a"]} for o in plan.get("outliers", [])],
    }


_GROUP_NAMES = {stored.INCOME: "Income", stored.FIXED: "Fixed costs", stored.SAVING: "Savings"}


def plan(profile: Profile, tx: list[Tx], category: str | None = None) -> list[dict]:
    out = []
    for c in model.active_categories(profile):
        if category and not _same_name(c["name"], category):
            continue
        row = {"category": c["name"], **_plan_fields(profile.get("plans", {}).get(c["id"], {}))}
        if c.get("yearly"):
            row["yearly_budget"] = True
        out.append(row)
    if category:
        return out
    for item in profile.get("items", []):
        row = {"item": item["name"], "type": _GROUP_NAMES[item["g"]], **_plan_fields(item["plan"])}
        if item.get("contracts"):
            row["contracts"] = [
                {"name": v["name"], "amount": v.get("a"), "every_months": v.get("every", 1), "from": v.get("anchor")}
                for v in item["contracts"]
            ]
        out.append(row)
    return out


def loans(profile: Profile, tx: list[Tx]) -> list[dict]:
    out = []
    for loan in profile.get("loans", []):
        rows = model.simulate_loan(loan, include_future_extras=True)
        out.append(
            {
                "loan": loan["name"],
                "remaining_debt": loan["bal"],
                "as_of": loan.get("asOf"),
                "instalment": loan["rate"],
                "repayment": loan["til"],
                "interest_rate": round(model.annual_interest_rate(loan), 2),
                "interest_until_end": round(sum(r["interest"] for r in rows), 2),
                "extra_repayments": [{"month": x["m"], "amount": x["a"]} for x in loan.get("extras", [])],
                "paid_off_in": model.payoff_month(loan),
            }
        )
    return out


def pots(profile: Profile, tx: list[Tx]) -> list[dict]:
    """Balance per pot; deleted pots (archived) are missing, their remainder is already back in the current account."""
    by_id = {p["id"]: p for p in profile.get("pots", [])}
    return [
        {"pot": by_id[pid]["name"] if pid in by_id else pid, "balance": round(value, 2)}
        for pid, value in model.pot_balances(profile).items()
        if not by_id.get(pid, {}).get("archived")
    ]


def _object(properties: dict | None = None, required: tuple[str, ...] = ()) -> dict:
    out = {"type": "object", "properties": properties or {}}
    if required:
        out["required"] = list(required)
    return out


_CATEGORY = {"category": {"type": "string"}}
_EXTRAS_NOTE = (
    "Future extra repayments are voluntary and only count in the account forecast once their month has arrived"
)

TOOLS = [
    {
        "name": "month_overview",
        "fn": month_overview,
        "pending": True,
        "description": "Plan and actual per category for a month (for a budget per year the plan is one twelfth, plus "
        "the position in the year), plus income, fixed costs, savings (closed months according to the "
        "bank, otherwise plan), advances and refunds without category and the balance at month end.",
        "schema": _object({"month": MONTH_SCHEMA}, ("month",)),
    },
    {
        "name": "balances",
        "fn": balances,
        "pending": True,
        "description": "Balance at month end for a period: closed months according to the bank, otherwise forecast "
        f"according to plan. {_EXTRAS_NOTE}.",
        "schema": _object({"start": MONTH_SCHEMA, "end": MONTH_SCHEMA}, ("start", "end")),
    },
    {
        "name": "transactions",
        "fn": transactions,
        "description": "Single transactions of a month: date, amount, category, merchant name, without notes. "
        "Sensitive categories only as a total.",
        "schema": _object({"month": MONTH_SCHEMA, **_CATEGORY}, ("month",)),
    },
    {
        "name": "plan",
        "fn": plan,
        "description": "Stages and one-offs of the plan per category (monthly amounts, for a budget per year one "
        "twelfth) and for income, fixed costs and savings.",
        "schema": _object(_CATEGORY),
    },
    {
        "name": "loans",
        "fn": loans,
        "description": "Remaining debt, instalment, repayment, annual interest rate in percent, extra repayments, "
        f"interest still to come and expected payoff date per loan. {_EXTRAS_NOTE}; interest and payoff "
        "date already include them here.",
        "schema": _object(),
    },
    {
        "name": "pots",
        "fn": pots,
        "description": "Current balances of the pots such as holiday account, car account, reserve funds and "
        "investments.",
        "schema": _object(),
    },
]
BY_NAME = {t["name"]: t for t in TOOLS}


def run(name: str, args: dict, profile: Profile, tx: list[Tx], pending: list[Tx] | None = None) -> dict | list:
    """Validate the arguments coming from a model and run one tool on a decoded profile."""
    tool = BY_NAME.get(name)
    if not tool:
        raise ToolError(f"Unknown tool: {name}")
    args = dict(args or {})
    unknown = set(args) - set(tool["schema"]["properties"])
    if unknown:
        raise ToolError(f"Unknown parameters: {', '.join(sorted(unknown))}")
    for required in tool["schema"].get("required", []):
        if not args.get(required):
            raise ToolError(f"Missing parameter: {required}")
    for key in MONTH_PARAMETERS:
        if key in args and not re.fullmatch(r"\d{4}-\d{2}", str(args[key])):
            raise ToolError(f"{key} must be in YYYY-MM format")
    if tool.get("pending"):  # open suggestions: they too may have moved in the neighbouring month (Balances)
        args["pending"] = pending or []
    return tool["fn"](profile, tx, **args)
