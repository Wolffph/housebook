"""Loans as annuities: interest follows from instalment, repayment and remaining debt. Invented figures."""

import pytest
from conftest import DECODED, TX
from ledger import model, tools

LOAN = {"id": "l_t", "name": "Test loan", "bal": 10000, "asOf": "2026-10", "rate": 300, "til": 250, "extras": []}


def test_repayment_grows_and_interest_falls():
    rows = model.simulate_loan(LOAN)
    assert model.annual_interest_rate(LOAN) == pytest.approx(6)
    assert [rows[0][f] for f in ("month", "instalment", "repayment", "interest")] == [
        "2026-11",
        300,
        pytest.approx(250),
        pytest.approx(50),
    ]
    assert [rows[1]["repayment"], rows[1]["interest"]] == [pytest.approx(251.25), pytest.approx(48.75)]
    # the last instalment is only the rest plus interest, repaid is exactly the remaining debt
    last = rows[-1]
    assert last["instalment"] == pytest.approx(last["repayment"] + last["interest"])
    assert last["instalment"] < 300 and last["balance"] == 0
    assert sum(r["repayment"] for r in rows) == pytest.approx(10000)
    assert model.loan_payments({"loans": [LOAN]}, last["month"]) == pytest.approx(last["instalment"])


def test_extra_repayment_at_most_the_remaining_debt():
    rows = model.simulate_loan({**LOAN, "extras": [{"m": "2026-12", "a": 50000}]})
    assert [r["month"] for r in rows] == ["2026-11", "2026-12"]
    assert rows[1]["extra"] == pytest.approx(10000 - 250 - 251.25) and rows[1]["balance"] == 0


def test_edge_cases_without_interest_and_without_endless_run():
    free = model.simulate_loan({**LOAN, "bal": 1000, "til": 300})
    assert [r["instalment"] for r in free] == [300, 300, 300, 100] and {r["interest"] for r in free} == {0}
    assert model.simulate_loan({**LOAN, "bal": 0}) == [] and model.annual_interest_rate({**LOAN, "bal": 0}) == 0
    never = model.simulate_loan({**LOAN, "til": 0})
    assert never[-1]["month"] == "2045-12" and never[-1]["balance"] == 10000 and never[0]["instalment"] == 300
    above = model.simulate_loan({**LOAN, "bal": 1000, "til": 400})
    assert [r["repayment"] for r in above] == [400, 400, 200] and above[0]["instalment"] == 300
    assert model.annual_interest_rate({**LOAN, "til": 400}) == 0


def test_loans_tool_names_rate_and_remaining_interest():
    loan = tools.loans({"loans": [LOAN]}, [])[0]
    assert loan["interest_rate"] == 6.0
    assert loan["interest_until_end"] == pytest.approx(sum(r["interest"] for r in model.simulate_loan(LOAN)), abs=0.01)
    assert loan["interest_until_end"] > 900


# ---------- Future extra repayments are voluntary ----------

CURRENT = "2026-12"
LATER = {**LOAN, "extras": [{"m": "2027-03", "a": 5000}]}  # a month after the current one
NOW = {**LOAN, "extras": [{"m": "2026-12", "a": 5000}]}  # in the current month


@pytest.fixture
def today(monkeypatch):
    monkeypatch.setattr(model, "today", lambda: "2026-12-24")


def test_future_extra_repayment_does_not_count_yet(today):
    without, with_extra = {"loans": [LOAN]}, {"loans": [LATER]}
    # remaining debt and interest afterwards unchanged
    assert model.simulate_loan(LATER, current=CURRENT) == model.simulate_loan(LOAN, current=CURRENT)
    assert model.loan_payments(with_extra, "2027-03") == model.loan_payments(without, "2027-03") == 300
    prof_without, prof_with = {**DECODED, "loans": [LOAN]}, {**DECODED, "loans": [LATER]}
    assert tools.balances(prof_with, TX, "2027-01", "2027-06") == tools.balances(prof_without, TX, "2027-01", "2027-06")


def test_extra_repayment_in_the_current_month_counts(today):
    prof_without, prof_with = {**DECODED, "loans": [LOAN]}, {**DECODED, "loans": [NOW]}
    assert model.simulate_loan(NOW, current=CURRENT)[1]["extra"] == 5000
    assert model.loan_payments({"loans": [NOW]}, CURRENT) == pytest.approx(
        model.loan_payments({"loans": [LOAN]}, CURRENT) + 5000
    )
    without = tools.balances(prof_without, TX, "2026-12", "2026-12")["months"][0]["balance"]
    with_extra = tools.balances(prof_with, TX, "2026-12", "2026-12")["months"][0]["balance"]
    assert with_extra == pytest.approx(without - 5000, abs=0.01)


def test_simulation_counts_extras_only_up_to_the_current_month():
    assert all(r["extra"] == 0 for r in model.simulate_loan(LATER, current=CURRENT))
    rows = model.simulate_loan(LATER, current=CURRENT, include_future_extras=True)
    assert [r["extra"] for r in rows if r["extra"]] == [5000]


def test_loans_tool_includes_all_extra_repayments(today):
    loan = tools.loans({"loans": [LATER]}, [])[0]
    without = tools.loans({"loans": [LOAN]}, [])[0]
    assert loan["extra_repayments"] == [{"month": "2027-03", "amount": 5000}]
    assert loan["paid_off_in"] == model.payoff_month(LATER) and loan["paid_off_in"] < without["paid_off_in"]
    assert loan["interest_until_end"] == pytest.approx(
        sum(r["interest"] for r in model.simulate_loan(LATER, include_future_extras=True)), abs=0.01
    )
    assert loan["interest_until_end"] < without["interest_until_end"]
