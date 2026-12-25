"""Extra repayments are voluntary: a future one counts in no forecast, only once its month has come. The loan sheet and
the payoff month include it."""

import pytest
from helpers import norm, text

BIG_LOAN = "state.loans[0].bal = 20000; state.loans[0].til = 200; rerender()"
# Everything that shows a forecast
FORECAST_STATE = """(() => { const L = buildTimeline(), e = tightSpot(L);
    return {line: [...L.balances.slice(L.today, L.monthEnds[36])], free: freeAt(L, L.today), tight: e &&
    [e.k, e.minus], account: accountEnd(),
        bal: range(CUR, addM(CUR, 24)).map(endBalance), wealth: wealth().byMonth.map(x => Math.round(x.total * 100)),
        plan: range(addM(CUR, 1), addM(CUR, 12)).map(k => loanInstalments(k))}; })()"""
LOANS = """state.loans = [
    {id: 'l_a', name: 'Loan A', bal: 20000, asOf: '2026-10', rate: 200, til: 160, extras: []},
    {id: 'l_b', name: 'Loan B', bal: 4000, asOf: '2026-10', rate: 150, til: 130, extras: []}]; rerender()"""


def test_future_extra_repayment_changes_no_forecast(app):
    app.js(BIG_LOAN)
    before, header = app.js(FORECAST_STATE), text(app, ".masthead")
    app.js("state.loans[0].extras = [{m: '2027-03', a: 12000}]; rerender()")
    assert app.js(FORECAST_STATE) == before
    assert text(app, ".masthead") == header
    assert "Extra repayment" not in text(app, "#view")


def test_counts_in_the_current_month(app):
    before = app.js("accountEnd()")
    app.js("state.loans[0].extras = [{m: CUR, a: 1000}]; rerender()")
    assert app.js("accountEnd()") == before - 1000


def test_loan_sheet_includes_it(app):
    without = app.js("payoffMonth(state.loans[0])")
    app.js("state.loans[0].extras = [{m: '2027-03', a: 3000}]; rerender(); openLoan('l_auto')")
    with_it = app.js("payoffMonth(state.loans[0])")
    assert with_it < without
    difference = """remainingDebtAt(state.loans[0], '2027-03') - remainingDebtAt({...state.loans[0], extras: []},
        '2027-03')"""
    assert app.js(difference) == 0
    sheet = text(app, "#sheet")
    assert norm(app.js("k => `Paid off in ${monthYear(k)}`", with_it)) in sheet
    assert norm(app.js("k => `Without extra repayments, not until ${monthYear(k)}`", without)) in sheet


def test_hypothetical_extra_repayment_counts_in_full(app):
    r = app.js("""(() => { const A = buildTimeline(), B = buildTimeline({extras: {l_auto: [{m: '2027-03', a: 1000}]}});
        return A.balances[A.monthEnds[6]] - B.balances[B.monthEnds[6]]; })()""")
    assert round(r) == 1000


def test_planned_repayment_does_not_count_in_affordability_check(app):
    """A purchase looks the same whether a future extra repayment is planned or not."""
    before = app.js("canAfford({entryType: 'buy', a: 500}).ok")
    app.js("state.loans[0].extras = [{m: '2027-03', a: 3000}]")
    assert app.js("canAfford({entryType: 'buy', a: 500}).ok") == before


@pytest.mark.parametrize("a", [500, 3000])
def test_repay_check_ignores_future_extra_repayment(app, a):
    """Even a planned repayment larger than the account allows changes nothing."""
    result = f"""(() => {{ const G = canAfford({{entryType: 'repay', a: {a}}});
        return [G.ok, G.i, Math.round(G.interestSaved * 100)]; }})()"""
    app.js(LOANS)
    without = app.js(result)
    app.js("state.loans[0].extras = [{m: '2027-03', a: 15000}]; rerender()")
    assert app.js(result) == without


def test_planned_repayments_add_up_within_a_month(app):
    app.js(f"""{LOANS}; state.loans[0].extras = [{{m: '2027-03', a: 3000}}];
        enterRepayments([{{l: 'l_a', m: '2027-03', a: 500}}])""")
    assert app.js("state.loans[0].extras") == [{"m": "2027-03", "a": 3500}]
