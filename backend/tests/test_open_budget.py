"""Open budget per category: what one category overspends does not cancel out another’s open budget, and a refund is
saved, not new money to spend (amounts invented).
"""

import pytest
from ledger import model

K = "2026-12"


def make_profile(plans, **kw):
    return {
        "cats": [{"id": c, "name": c} for c in plans],
        "loans": [],
        "items": [],
        "potTx": [],
        "actual": {"2026-11": 2000},
        "plans": {c: {"stages": [{"from": "2026-01", "a": a}], "outliers": []} for c, a in plans.items()},
        **kw,
    }


def make_tx(*rows):
    return [{"id": f"t{i}", "d": f"{K}-03", "a": a, "c": c, "n": "Shop"} for i, (c, a) in enumerate(rows)]


@pytest.mark.parametrize(
    "rows, expected",
    [
        ([], 400),  # nothing spent: the plan
        ([("a", 120)], 400),  # within budget
        ([("a", 390)], 390 + 100),  # a overspent by €90, b stays open
        ([("a", 390), ("b", 40)], 430 + 60),
        ([("a", 390), ("b", 150)], 540),  # nothing open any more
        ([("a", -50)], 350),  # refund without spending: saved
        ([("a", 100), ("a", -80)], 20 + 200 + 100),
        ([("a", 350), ("a", -400)], -50 + 100),  # overspent and refunded even more
        ([("gone", 30)], 430),  # a category without plan (deleted) comes on top
    ],
)
def test_effective_variable_spending(rows, expected):
    prof = make_profile({"a": 300, "b": 100})
    x = model.month_model(prof, make_tx(*rows), K, K)
    assert x["effective_variable"] == pytest.approx(expected)
    assert x["open"] == pytest.approx(expected - x["spent_variable"])
    assert model.Balances(prof, make_tx(*rows), current=K).end(K) == pytest.approx(2000 - expected)


def test_pots_and_transfers_use_no_budget():
    extras = ({"from": "urlaub"}, {"k": "umb"})
    rows = [{**t, **e} for t, e in zip(make_tx(("a", 90), ("a", 70)), extras, strict=True)]
    assert model.month_model(make_profile({"a": 300}), rows, K, K)["effective_variable"] == 300


def test_closed_month_counts_only_what_was_spent():
    prof = make_profile({"a": 300, "b": 100}, actual={"2026-11": 2000, K: 1500})
    x = model.month_model(prof, make_tx(("a", 390), ("b", -20)), K, "2027-01")
    assert x["effective_variable"] == 370 and x["open"] == 0


def test_past_month_without_close_has_no_open_budget():
    """On the 1st or 2nd the previous month is over but not closed yet: nothing more gets spent there."""
    prof = make_profile({"a": 300, "b": 100})
    x = model.month_model(prof, make_tx(("a", 120)), K, "2027-01")
    assert x["effective_variable"] == 120 and x["open"] == 0
    balances = model.Balances(prof, make_tx(("a", 120)), current="2027-01")
    assert balances.end(K) == 2000 - 120 and balances.end("2027-01") == 2000 - 120 - 400


def test_today_is_the_default_reference_month(monkeypatch):
    prof = make_profile({"a": 300})
    monkeypatch.setattr(model, "today", lambda: "2026-12-31")
    assert model.month_model(prof, [], K)["open"] == 300
    monkeypatch.setattr(model, "today", lambda: "2027-01-01")
    assert model.month_model(prof, [], K)["open"] == 0
