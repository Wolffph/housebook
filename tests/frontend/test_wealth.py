"""Wealth page: your money minus your debt, as areas over time and as a list; the loans are in a sheet. Invented demo
data on 12 November 2026, extended by two invented loans where several are needed."""

import pytest
from conftest import open_app
from helpers import e0, norm, text

H1, SENTENCE = ".masthead h1", ".masthead .sentence"
MORE_LOANS = """state.loans.push({id: 'pricey', name: 'Instalment plan', bal: 1800, asOf: '2026-10', rate: 100,
      til: 85, extras: []},
    {id: 'free', name: 'Family', bal: 900, asOf: '2026-10', rate: 50, til: 50, extras: []}); rerender()"""


@pytest.fixture
def wealth_page(app):
    app.go("wealth")
    return app


@pytest.fixture
def three_loans(app):
    app.js(MORE_LOANS)
    app.go("wealth")
    return app


def headline(app):
    return text(app, H1).replace("\n", " ")


def row_titles(app):
    return app.js("[...document.querySelectorAll('#view .listing .row .t1')].map(e => e.textContent.trim())")


def counted_total(app):
    """Everything that counts: data-a of each row (pots that don't count have none)."""
    return app.js("""[...document.querySelectorAll('#view .listing .row[data-a]')]
        .reduce((s, r) => s + +r.dataset.a, 0)""")


def row_text(app, selector):
    return norm(app.page.locator(f"#view .listing .row{selector}").inner_text().replace("\n", " | "))


def chart_value(app, k):
    """Value in the chart at the end of month k."""
    return app.js("k => wealthChart.points.filter(p => p.k === k).pop().s", k)


def select_month(app, k):
    app.js("k => moveFinger(wealthChart.points.map(p => p.k).lastIndexOf(k))", k)


def test_tab_and_address(wealth_page):
    page = wealth_page.page
    assert page.locator(".tab[aria-current='page']").inner_text() == "Wealth"
    assert text(wealth_page, "#view .top-line .place") == "Wealth"
    assert page.locator("#view .top-line a[href='#settings']").count() == 1
    assert headline(wealth_page) == e0(wealth_page, wealth_page.js("wealth().today.total"))


@pytest.mark.parametrize(
    "setup",
    ["", MORE_LOANS, "state.loans = []; rerender()", "state.loans[0].extras = [{m: '2027-03', a: 3000}]; rerender()"],
)
def test_rows_headline_and_chart_are_the_same_calculation(wealth_page, setup):
    app = wealth_page
    if setup:
        app.js(setup)
    today = app.js("wealth().today.total")
    assert counted_total(app) == pytest.approx(today, abs=0.005)
    assert app.js("wealthChart.points[0].s") == pytest.approx(today, abs=0.005)
    assert chart_value(app, "2027-11") == pytest.approx(app.js("wealth().byMonth[12].total"), abs=0.005)
    # also at the selected month
    select_month(app, "2027-06")
    assert counted_total(app) == pytest.approx(chart_value(app, "2027-06"), abs=0.005)
    assert headline(app) == e0(app, chart_value(app, "2027-06"))


def test_rows_are_pots_account_loans_and_the_uncounted_pots(three_loans):
    app = three_loans
    counted = app.js("livePots().filter(p => p.nw).map(p => p.name)")
    uncounted = app.js("livePots().filter(p => !p.nw).map(p => p.name)")
    assert row_titles(app) == [*counted, "Current account", "3 loans", *uncounted]
    loans = app.page.locator("#view .listing .row[data-act='debt']")
    d = app.js("(() => { const V = wealth(); return V.byMonth[0].debt - V.byMonth[1].debt; })()")
    assert f"{e0(app, d)} less a month" in norm(loans.locator(".t2").inner_text())
    assert float(loans.get_attribute("data-a")) < 0
    for name in uncounted:
        r = app.page.locator("#view .listing .row", has_text=name)
        assert "not counted" in r.inner_text() and r.get_attribute("data-a") is None
        assert r.get_attribute("data-act") == "pot"


def test_pot_names_its_saving_rate(wealth_page):
    app = wealth_page
    app.js("POTS.find(p => p.id === 'urlaub').nw = true; rerender()")
    a = app.js("""state.items.filter(x => potFor(x.id) === 'urlaub')
        .reduce((s, x) => s + planFor(x.id, addM(CUR, 1)), 0)""")
    assert a > 0 and f"+{e0(app, a)}" in row_text(app, "[data-p='urlaub']")
    # A later increase is named after it
    app.js("""state.items.filter(x => potFor(x.id) === 'urlaub').forEach(x => {
        x.plan.stages.push({from: '2028-01', a: 900}); x.contracts = []; }); rerender()""")
    assert "from 2028 +€900" in row_text(app, "[data-p='urlaub']")


def test_account_row_names_the_change_and_leads_to_account(wealth_page):
    app = wealth_page
    d = app.js("(() => { const V = wealth(); return (V.byMonth[12].account - V.byMonth[0].account) / 12; })()")
    change = f"{e0(app, -d)} less a month" if d < 0 else f"+{e0(app, d)} a month"
    assert change in row_text(app, "[href='#account']")
    app.page.locator("#view .listing .row", has_text="Current account").click()
    app.page.wait_for_timeout(400)
    assert app.js("state.route") == "account"


def test_year_table_calculates_net_worth_like_the_page(app):
    for k in ("2026-11", "2026-12", "2027-11"):
        on_page = app.js("k => { const V = wealth(); return V.byMonth[monthsBetween(CUR, k)].total; }", k)
        assert app.js("k => netWorthAt(k)", k) == pytest.approx(on_page, abs=0.005)


def test_below_zero_names_the_month_it_turns_positive(wealth_page):
    app = wealth_page
    app.js("state.loans[0].bal = 45000; state.loans[0].rate = 2000; state.loans[0].til = 1900; rerender()")
    today = app.js("wealth().today.total")
    k = app.js("(() => { const V = wealth(); return addM(CUR, V.byMonth.findIndex(x => x.total >= 0)); })()")
    assert today < 0 and headline(app) == e0(app, today)
    assert text(app, SENTENCE) == norm(app.js("k => `In ${monthYear(k)} you’re in the black.`", k))
    # The switch is in the chart: a ring with the month
    assert app.page.locator("#view .chart circle.switchover").count() == 1
    svg = app.page.locator("#view .chart svg").inner_html()
    assert norm(app.js("k => monthYear(k)", k)) in norm(svg.replace("&nbsp;", " "))


def test_below_zero_with_no_end_in_sight(wealth_page):
    app = wealth_page
    app.js("state.loans[0].bal = 900000; state.loans[0].til = 1; rerender()")
    year = app.js("wealth().byMonth[12].total")
    assert text(app, SENTENCE) == f"Your money minus your debt. By plan, in a year it’s {e0(app, year)}."
    assert app.page.locator("#view .chart circle.switchover").count() == 0


def test_above_zero_names_the_value_in_a_year(wealth_page):
    app = wealth_page
    year = app.js("wealth().byMonth[12].total")
    assert app.js("wealth().today.total") > 0
    assert text(app, SENTENCE) == f"By plan, in a year it’s {e0(app, year)}."


def test_without_loans_there_is_no_debt_area(app):
    app.go("wealth")
    debt_area = app.page.locator("#view .chart path[fill='var(--rose-1)']")
    assert debt_area.count() == 1
    app.js("state.loans = []; rerender()")
    assert app.page.locator("#view [data-act='debt']").count() == 0
    assert debt_area.count() == 0
    app.js("""state.loans = [{id: 'x', name: 'Done', bal: 0, asOf: '2026-10', rate: 100, til: 100, extras: []}];
        rerender()""")
    assert app.page.locator("#view [data-act='debt']").count() == 0


def test_chart_ranges(wealth_page):
    app = wealth_page
    choice = app.page.locator("#view .choice button")
    assert choice.all_inner_texts() == ["Past", "2 years", "5 years"]
    assert app.page.locator("#view .choice [aria-pressed='true']").inner_text() == "2 years"
    ends = "[wealthChart.points[0].k, wealthChart.points[wealthChart.points.length - 1].k, wealthChart.points.length]"
    assert app.js(ends) == ["2026-11", "2028-11", 26]
    assert app.page.locator("#view .chart").inner_text().count("2028") >= 1
    choice.nth(2).click()
    app.page.wait_for_timeout(300)
    assert app.js("[state.wealthSpan, wealthChart.points[wealthChart.points.length - 1].k]") == [60, "2031-11"]
    choice.nth(0).click()
    app.page.wait_for_timeout(300)
    # only what has been: a line without areas, ending today
    assert app.js("""[wealthChart.points[wealthChart.points.length - 1].k, wealthChart.points.every(p => p.k <= CUR),
        wealthChart.points.length > 3]""") == ["2026-11", True, True]
    assert app.page.locator("#view .chart path[fill='var(--blue-f)']").count() == 0
    last = app.js("wealthChart.points[wealthChart.points.length - 1].s")
    assert last == pytest.approx(app.js("wealth().today.total"))


def test_without_a_past(app):
    app.js("state.wealthSpan = 0; state.networth = null; state.tx = []; state.actual = {}")
    app.go("wealth")
    assert app.page.locator("#view .chart").count() == 1 or "No past month yet" in text(app, "#view")


def test_select_a_month_and_go_back_to_today(three_loans):
    app = three_loans
    k = "2027-06"
    select_month(app, k)
    assert "End of June" in text(app, "#view .top-line")
    assert headline(app) == e0(app, chart_value(app, k))
    giro, pots, debt = app.js(
        """k => { const x = wealth().byMonth[monthsBetween(CUR, k)];
            return [x.account, x.pots.reduce((s, p) => s + p.v, 0), x.debt]; }""",
        k,
    )
    assert text(app, SENTENCE) == f"Current account {e0(app, giro)}, Pots {e0(app, pots)}, Debt {e0(app, -debt)}."
    assert giro + pots - debt == pytest.approx(chart_value(app, k))
    pill = app.page.locator("#view .top-line [data-act='wealthToday']")
    assert pill.inner_text() == "Today"
    pill.click()
    assert headline(app) == e0(app, app.js("wealth().today.total"))
    assert text(app, "#view .top-line .place") == "Wealth"


def test_past_month_has_no_breakdown(wealth_page):
    app = wealth_page
    app.page.locator("#view .choice button").nth(0).click()
    app.page.wait_for_timeout(300)
    app.js("moveFinger(0)")
    assert text(app, SENTENCE) == "Your money minus your debt."
    assert headline(app) == e0(app, app.js("wealthChart.points[0].s"))
    assert app.page.locator("#view .listing .row[data-a]").count() == 0 and "–" in text(app, "#view .listing")


@pytest.mark.parametrize("width", [360, 402])
def test_long_names_do_not_overflow(browser, site, width):
    a = open_app(browser, site, viewport={"width": width, "height": 740}, is_mobile=True, has_touch=True)
    a.js("""livePots()[0].name = 'Reserve fund for the big new bicycle'; livePots()[0].nw = true;
        state.loans[0].bal = 612345; state.loans[0].rate = 3000; state.loans[0].til = 2950;
        state.loans[0].name = 'Loan for the new fitted kitchen units'""")
    a.go("wealth")
    for span in (0, 24, 60):
        a.act("vSpan", v=str(span))
        assert a.js("document.documentElement.scrollWidth") <= width, span
        # Labels stay inside the chart and do not overlap
        boxes = a.js("""[...document.querySelectorAll('#view .chart text')].map(t => {
            const b = t.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; })""")
        assert all(left >= -0.5 and right <= width + 0.5 for left, right, _, _ in boxes), span
        assert not any(
            x[0] < y[1] and y[0] < x[1] and x[2] + 2 < y[3] and y[2] + 2 < x[3]
            for n, x in enumerate(boxes)
            for y in boxes[n + 1 :]
        ), span
    assert a.errors == []
    a.page.context.close()


# ---------- Loans sheet ----------


def open_debt_sheet(app):
    app.page.click("#view [data-act='debt']")
    app.page.wait_for_timeout(300)


def test_loans_sheet_lists_the_most_expensive_first(three_loans):
    app = three_loans
    app.js("""state.loans.push({id: 'dropped', name: 'Repaid', bal: 0, asOf: '2026-10', rate: 10, til: 10,
        extras: []}); rerender()""")
    open_debt_sheet(app)
    assert text(app, "#sheet-title") == "Loans"
    titles = app.js("""[...document.querySelectorAll('#sheet .row[data-act="loan"] .t1')]
        .map(e => e.textContent.trim())""")
    assert titles == ["Instalment plan", "Car loan", "Family", "Repaid"]
    rest = app.js("(() => { const B = baseTimeline(); return state.loans.reduce((s, l) => s + debtNow(l, B), 0); })()")
    assert text(app, "#sheet h1") == e0(app, rest)
    end = app.js("state.loans.filter(l => l.bal > 0).map(l => simulateLoan(l).pop().k).sort().pop()")
    assert text(app, "#sheet .sentence") == norm(app.js("k => `owed, all paid off by ${monthYear(k)}.`", end))
    first = norm(app.page.locator("#sheet .row[data-act='loan']").first.inner_text())
    until = app.js("shortMonth(simulateLoan(loanOf('pricey')).pop().k)")
    assert f"€100 a month until {norm(until)}" in first
    assert "paid off" in norm(app.page.locator("#sheet .row[data-l='dropped']").inner_text())
    t = text(app, "#sheet")
    assert "Interest until the end" in t
    assert (
        "Extra repayments are voluntary. A future one only counts in Account and the plan once its month arrives."
    ) in t
    assert app.page.locator("#sheet [data-act='loanWith']").count() == 0  # nothing planned
    assert app.page.locator("#sheet [data-act='canAfford'][data-v='repay']").inner_text() == "Check extra repayment"
    # The step chart: today's sum of instalments and how many there are
    chart = norm(app.page.locator("#sheet .chart").inner_text() or app.page.locator("#sheet .chart svg").text_content())
    assert f"{e0(app, 410)} a month" in chart and "for three instalments" in chart and "freed up" in chart
    app.page.locator("#sheet .row[data-act='loan']").first.click()
    app.page.wait_for_timeout(300)
    assert app.js("[draft.type, draft.id]") == ["loan", "pricey"]


def test_switch_with_extra_repayments_only_changes_the_view(wealth_page):
    app = wealth_page
    app.js("state.loans[0].extras = [{m: '2027-03', a: 3000}, {m: '2027-09', a: 500}]; rerender()")
    before = app.js("JSON.stringify(Store.profile())")
    open_debt_sheet(app)
    with_extras, without = app.js("[payoffMonth(state.loans[0]), simulateLoan(state.loans[0]).pop().k]")
    assert with_extras < without
    switch = app.page.locator("#sheet [data-act='loanWith']")
    assert switch.get_attribute("aria-checked") == "false"
    planned = app.js("k => `${e0(3500)} planned, finished in ${monthYear(k)}`", with_extras)
    assert norm(planned) in norm(switch.inner_text())
    paid_off = "k => `all paid off by ${monthYear(k)}.`"
    assert norm(app.js(paid_off, without)) in text(app, "#sheet .sentence")
    switch.click()
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet [data-act='loanWith']").get_attribute("aria-checked") == "true"
    assert norm(app.js(paid_off, with_extras)) in text(app, "#sheet .sentence")
    assert app.js("JSON.stringify(Store.profile())") == before


def test_loans_that_never_end(wealth_page):
    wealth_page.js("state.loans[0].bal = 900000; state.loans[0].til = 0.01; rerender()")
    open_debt_sheet(wealth_page)
    assert "won’t pay it all off" in text(wealth_page, "#sheet .sentence")


# ---------- Sheet of a single loan ----------


def test_loan_sheet_adds_and_deletes_an_extra_repayment(wealth_page):
    app = wealth_page
    open_debt_sheet(app)
    app.page.locator("#sheet .row[data-act='loan']").last.click()
    app.page.wait_for_timeout(300)
    t = text(app, "#sheet")
    assert norm(app.js("`Paid off in ${monthYear(payoffMonth(state.loans[0]))}`")) in t and "% interest a year" in t
    assert text(app, "#sheet h1") == e0(app, app.js("state.loans[0].bal"))
    assert app.page.locator("#lxsave").is_disabled() and "voluntary" not in t
    app.page.select_option("#lxm", "2027-02")
    app.page.fill("#lxa", "1,500")
    app.page.click("#lxsave")
    app.page.wait_for_timeout(300)
    assert app.js("state.loans[0].extras") == [{"m": "2027-02", "a": 1500}]
    t = text(app, "#sheet")
    assert "Without extra repayments, not until" in t and "Extra repayments are voluntary" in t
    app.page.click("#sheet [data-act='lxdel'][data-k='2027-02']")
    app.page.wait_for_timeout(300)
    assert app.js("state.loans[0].extras") == []


def test_loan_sheet_pays_off_in_full_and_saves_the_loan_details(wealth_page):
    app = wealth_page
    app.js("openLoan('l_auto')")
    app.page.select_option("#lxm", "2027-04")
    app.page.click("#sheet [data-act='lrest']")
    entered = app.js("parseAmount(document.getElementById('lxa').value)")
    assert entered == pytest.approx(app.js("payoffAmountAt(loanOf('l_auto'), '2027-04')"), abs=0.01)
    app.page.click("#lxsave")
    app.page.wait_for_timeout(200)
    assert app.js("payoffMonth(loanOf('l_auto'))") == "2027-04"
    app.page.fill("#lrate", "300")
    app.page.fill("#ltil", "285")
    app.page.click("#sheet [data-act='lsave']")
    app.page.wait_for_timeout(300)
    assert app.js("[loanOf('l_auto').rate, loanOf('l_auto').til]") == [300, 285]
