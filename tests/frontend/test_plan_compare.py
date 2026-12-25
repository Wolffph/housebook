"""The two figures of the month in the interface: what is on the account at month end, and the comparison with the plan.
Rows with a sheet on the month page; a closed month shows it all on the page. Invented demo data on 12 November 2026."""

import re

import pytest
from conftest import open_app
from helpers import COMPARE_JS, e0, norm, reopen_on, text

BALANCE = "#view #balance"
END = "#view #balance [data-act='realinfo']"
COMPARE = "#view #balance [data-act='plancmp']"
SHEET = "#sheet"
RETIRED_WORDING = [
    "Still available",
    "already deducted",
    "Target without extra spending",
    "How the app calculates",
    "What went differently",
]


@pytest.fixture
def app(app):
    app.go("month")
    return app


def plan_word(app, month="CUR"):
    """The difference in words, built independently of the app"""
    d = app.js(f"planCompare({month}).dev")
    amount = e0(app, app.js("v => Math.abs(v)", d))
    return "Exactly as planned" if abs(d) < 1 else f"{amount} {'better' if d > 0 else 'worse'} than planned"


def number(s):
    """“−€1,234.56” or “+€18” as a number"""
    return float(re.sub(r"[^\d.−-]", "", s).replace("−", "-"))


def row_amounts(app, selector):
    """The amount on the right of each row, without headings"""
    code = "s => [...document.querySelectorAll(s)].map(e => e.querySelector('.amt').firstChild.textContent)"
    return [number(x) for x in app.js(code, selector)]


def group_amounts(app, container, title):
    """Row amounts between the heading that starts with title and the next one"""
    code = """([container, title]) => {
        const h = [...document.querySelectorAll(container + ' h2')].find(h => h.textContent.startsWith(title));
        const out = [];
        for (let e = h && h.nextElementSibling; e && e.tagName !== 'H2'; e = e.nextElementSibling)
          if (e.matches('.row')) out.push(e.querySelector('.amt').firstChild.textContent);
        return out; }"""
    return [number(x) for x in app.js(code, [container, title])]


# Occasional contracts are planned but not expected by the projection: none may exist for "exactly as planned"
NO_OCCASIONAL = "contractOf(itemOf('p_abos'), 'v_stream').occ = false;"
SPEND_AS_PLANNED = """(() => { const p = planMonth(CUR); Object.keys(p).forEach((c, i) => buy('v' + i, c, p[c]));
    matchBank(); rerender(); })()"""


def overspend(app):
    """One category €200 over budget, a refund in transport, a fitting bank balance"""
    app.js(COMPARE_JS)
    app.js("""(() => { clearMonth(); const p = planMonth(CUR); buy('x1', 'ak', p.ak + 200); buy('x2', 'mo', 60);
        buy('x3', 'mo', -45); buy('x4', 'lm', 30); matchBank(); rerender(); })()""")


# ---------- the rows on the month page ----------


def test_month_shows_two_figures(app):
    end = text(app, END)
    assert end.startswith("End of November") and e0(app, "projectMonthEnd().account") in end
    assert f"if you spend the remaining {e0(app, 'projectMonthEnd().open')} of budget" in end
    assert app.page.locator(COMPARE).count() == 1
    comparison = text(app, COMPARE)
    assert plan_word(app) in comparison and f"Planned: {e0(app, 'planTarget(CUR)')}" in comparison
    # first the figure, then the comparison
    acts = app.js("s => [...document.querySelectorAll(s + ' .row')].map(b => b.dataset.act)", BALANCE)
    assert acts[:2] == ["realinfo", "plancmp"]


def test_spent_budget_and_exactly_on_plan(app):
    app.js(COMPARE_JS)
    app.js(f"clearMonth(); {NO_OCCASIONAL} {SPEND_AS_PLANNED}")
    assert "your budget is spent" in text(app, END) and "if you spend the remaining" not in text(app, END)
    assert "Exactly as planned" in text(app, COMPARE)


def test_same_page_on_desktop(browser, site):
    a = open_app(browser, site, viewport={"width": 1400, "height": 900})
    a.go("month")
    assert e0(a, "projectMonthEnd().account") in text(a, END) and a.page.locator(COMPARE).count() == 1
    # one column in the middle, nothing sticks out
    b = a.page.locator("#view").bounding_box()
    assert b["width"] <= 520 and abs(b["x"] + b["width"] / 2 - 700) < 12
    assert a.errors == []
    a.page.context.close()


def test_retired_wording_is_gone(app):
    app.js("""state.upcoming.push({id: 'v', a: 80, d: '2026-11-20', c: 'ak', n: 'Shelf'}); catOf('kp').yearly = true;
        state.tx.push({id: 'k', d: '2026-11-05', a: 600, c: 'kp', n: 'Shop', s: 'bank'}); rerender()""")
    for bank in (True, False):
        if not bank:
            app.js("state.sync = null; rerender()")
        for route in ("account", "month"):
            app.go(route)
            t = norm(app.js("document.getElementById('view').textContent"))
            assert not [w for w in RETIRED_WORDING if w in t], route
        for act in ("realinfo", "plancmp"):
            app.act(act)
            t = text(app, SHEET)
            assert not [w for w in [*RETIRED_WORDING, "according to plan", "For December"] if w in t], act
            app.act("close")
    app.act("vmopen", id="v")
    assert "Still available" not in text(app, SHEET)


# ---------- comparison sheet ----------


def test_comparison_sheet(app):
    overspend(app)
    app.page.click(COMPARE)
    app.page.wait_for_timeout(300)
    s = text(app, SHEET)
    assert plan_word(app) in s
    assert s.index("Worse") < s.index("Better") < s.index("Still open")
    # the rows add up to the difference (at most 50 cents of rounding each), worse negative, better positive
    worse, better = group_amounts(app, SHEET, "Worse"), group_amounts(app, SHEET, "Better")
    assert worse and better and all(v < 0 for v in worse) and all(v > 0 for v in better)
    assert worse == sorted(worse) and better == sorted(better, reverse=True)
    rounding = 0.5 * len(worse + better) + 0.01
    assert sum(worse + better) == pytest.approx(app.js("planCompare(CUR).dev"), abs=rounding)
    ak = app.js("planMonth(CUR).ak")
    assert f"{e0(app, ak + 200)} instead of {e0(app, ak)}" in s
    assert f"€60 spent, €45 refunded, plan {e0(app, 'planMonth(CUR).mo')}" in s
    # still open: total and rows
    assert f"Still open: {e0(app, 'projectMonthEnd().open')}" in s and f"€30 of {e0(app, 'planMonth(CUR).lm')}" in s
    assert "Whatever you don’t spend of this improves your result." in s
    still_open = group_amounts(app, SHEET, "Still open")
    assert sum(still_open) == pytest.approx(app.js("projectMonthEnd().open"), abs=0.5 * len(still_open) + 0.01)
    # categories lead to their page with the transactions
    app.page.click(f"{SHEET} button[data-act='category'][data-c='ak']")
    app.page.wait_for_timeout(400)
    assert app.js("[state.route, state.arg, draft]") == ["category", "ak", None]


def test_comparison_sheet_special_rows(app):
    """Suggestion without category, small differences, unexplained amount, items and yearly budget"""
    app.js(COMPARE_JS)
    app.js("""(() => { clearMonth(); const p = planMonth(CUR); catOf('kp').yearly = true;
        buy('j', 'kp', p.kp + 70); buy('s', 'mo', p.mo + 2);
        state.tx.push({id: 'h', d: '2026-11-10', a: 45, c: 'p_abos', k: 'fix', p: 'p_abos', v: 'v_handy',
          n: 'Mobilfunk', s: 'bank'});
        state.pending.push(
          {id: 'n1', d: '2026-11-11', a: 33, c: '', n: 'Unknown', s: 'bank', k: 'var', dir: 'out'},
          {id: 'n2', d: '2026-11-11', a: 11, c: '', n: 'Other', s: 'bank', k: 'var', dir: 'out'});
        matchBank(); state.sync.balances.Giro -= 77; rerender(); })()""")
    app.act("plancmp", m="2026-11")
    s = text(app, SHEET)
    assert "Not confirmed yet\n2 transactions without category" in s
    assert "Smaller differences\neach under €5" in s
    assert "Not in any item\n" in s and "−€77" in s
    assert "from the yearly budget" in s and s.count("from the yearly budget") == 1
    r = app.js("planCompare(CUR).rows.find(r => r.id === 'p_abos')")
    assert f"{e0(app, r['actual'])} instead of {e0(app, r['plan'])}" in s


def test_comparison_sheet_without_difference_has_no_empty_groups(app):
    app.js(COMPARE_JS)
    app.js(f"(() => {{ clearMonth(); {NO_OCCASIONAL} matchBank(); rerender(); }})()")
    app.act("plancmp", m="2026-11")
    s = text(app, SHEET)
    assert "Exactly as planned" in s and "Worse" not in s and "Better" not in s and "Still open" in s
    app.js(SPEND_AS_PLANNED)
    app.act("plancmp", m="2026-11")
    assert "Still open" not in text(app, SHEET)


# ---------- debited early ----------

EARLY = """state.tx.push({id: 'tearly', d: '2026-11-12', a: 48, c: 'p_wohnen', k: 'fix', p: 'p_wohnen', v: 'v_strom',
    for: '2026-12', n: 'City utilities', s: 'bank'}); rerender()"""


def test_early_debit_is_named_in_both_sheets(app):
    for act in ("plancmp", "realinfo"):
        app.act(act)
        assert "for later months" not in text(app, SHEET)
        app.act("close")
    app.js(EARLY)
    app.page.wait_for_timeout(300)
    assert e0(app, "projectMonthEnd().end - 48") in text(app, END)
    for act in ("plancmp", "realinfo"):
        app.act(act)
        s = text(app, SHEET)
        assert "€48 already debited for later months (Electricity)" in s and "doesn’t count as worse" in s, act
        app.act("close")


# ---------- sheet explaining the month end figure ----------


@pytest.mark.parametrize("early", [False, True])
def test_forecast_sheet_adds_up(app, early):
    app.js("state.upcoming.push({id: 'v', a: 80, d: '2026-11-20', c: 'ak', n: 'Shelf'}); rerender()")
    if early:
        app.js(EARLY)
        app.page.wait_for_timeout(300)
    app.page.click(END)
    app.page.wait_for_timeout(300)
    s = text(app, SHEET)
    assert f"End of November {e0(app, 'projectMonthEnd().account')}" in s
    assert "Balance according to the bank" in s and "Upcoming" in s and "Budget still open" in s
    v = row_amounts(app, f"{SHEET} .row")
    assert len(v) > 4 and sum(v[:-1]) == pytest.approx(v[-1], abs=0.005 * len(v))
    assert v[-1] == pytest.approx(app.js("projectMonthEnd().account"), abs=0.006)
    assert app.page.locator(f"{SHEET} [data-act='expopen']").count() > 0


def test_without_bank_balance(app):
    app.js("""state.sync = null; state.tx.push({id: 'al1', d: TODAY, a: 25, k: 'al', n: 'Advance', s: 'bank'});
        state.potTx.push({id: 'tq', pot: 'urlaub', d: TODAY, a: -140, n: 'Transfer', k: 'transfer', giro: true});
        rerender()""")
    assert app.js("projectMonthEnd()") is None
    assert e0(app, "forecast(CUR)") in text(app, END)
    assert f"the remaining {e0(app, 'model(CUR).open')} of budget" in text(app, END)
    assert plan_word(app) in text(app, COMPARE)
    app.page.click(END)
    app.page.wait_for_timeout(300)
    s = text(app, SHEET)
    for t in ("Balance at end of October", "Income", "Fixed costs", "Saving", "Spent", "Budget still open"):
        assert t in s
    v = row_amounts(app, f"{SHEET} .row")
    assert sum(v[:-1]) == pytest.approx(v[-1], abs=0.005 * len(v))
    assert v[-1] == pytest.approx(app.js("forecast(CUR)"), abs=0.006)


def test_no_row_without_comparison(app):
    # only the running month, no closed one before it: there is no plan to compare with
    app.js("state.actual = {}; rerender()")
    assert app.js("planCompare(CUR)") is None
    assert app.page.locator("[data-act='plancmp']").count() == 0
    assert "End of November" in text(app, END)


# ---------- closed month ----------


def show_month(app, month):
    app.js("k => { state.month = k; rerender(); }", month)


def test_closed_month_compares_on_the_page(app):
    show_month(app, "2026-08")
    t = text(app, "#month-close")
    assert plan_word(app, repr("2026-08")) in t and "Still open" not in t
    amounts = group_amounts(app, "#month-close", "Worse") + group_amounts(app, "#month-close", "Better")
    rounding = 0.5 * len(amounts) + 0.01
    assert amounts and sum(amounts) == pytest.approx(app.js("planCompare('2026-08').dev"), abs=rounding)
    assert "€182 instead of €165" in t and "Variable pay" in t
    assert e0(app, "state.actual['2026-08']") in t and e0(app, "planTarget('2026-08')") in t
    # the verdict of the page speaks of the budget, not of the plan
    head = text(app, "#view .masthead")
    assert ("under your budget" in head or "over your budget" in head) and "plan" not in head.lower()


def test_closed_month_without_plan(app):
    show_month(app, app.js("firstActual()"))
    t = text(app, "#month-close")
    assert "Worse" not in t and "Better" not in t and "than planned" not in t
    assert e0(app, "state.actual[firstActual()]") in t


# ---------- year table ----------

DEVIATION_CELLS = """(() => { const d = document.createElement('div'); d.innerHTML = yearTable(2026);
    return [...d.querySelectorAll('tr.dev td')].map(x => x.textContent); })()"""


def test_year_table_shows_running_month_difference(app):
    cells = app.js(DEVIATION_CELLS)
    dev = app.js("(v => (v >= 0 ? '+' : '') + formatWhole(v))(planCompare(CUR).dev)")
    assert cells[10] == dev and cells[11] == ""


# ---------- since the last visit ----------


def reload_account(app):
    app.go("account")
    app.page.reload()
    app.page.wait_for_function("window.modulesReady")
    app.page.click("#unlock")
    app.page.wait_for_timeout(500)


def test_since_yesterday_compares_account_balance(app):
    visit = app.js("JSON.parse(localStorage.getItem(visitKey()))")
    assert visit["account"] == pytest.approx(app.js("projectMonthEnd().account")) and "av" not in visit
    app.js("""(() => { const B = JSON.parse(localStorage.getItem(visitKey())); B.account += 50;
        B.t = dParse(addD(TODAY, -1)).getTime(); localStorage.setItem(visitKey(), JSON.stringify(B)); })()""")
    reload_account(app)
    assert "By the end of November, there’ll be €50 less in the account." in text(app, "#view .since")


def test_since_yesterday_old_entry_without_new_field(app):
    app.js("""(() => { const B = JSON.parse(localStorage.getItem(visitKey())); delete B.account; B.av = 5;
        B.ids = B.ids.slice(1); B.t = dParse(addD(TODAY, -1)).getTime();
        localStorage.setItem(visitKey(), JSON.stringify(B)); })()""")
    reload_account(app)
    s = text(app, "#view .since")
    assert "one new transaction" in s and "in the account" not in s and "NaN" not in s


# ---------- open previous month ----------

WAITING = "once November is closed"


def test_open_previous_month_shows_one_row_instead_of_comparison(app):
    reopen_on(app, "2026-12-02")
    app.js("state.sync = {at: Date.now() / 1000, balances: {Giro: 3000}}; rerender()")
    assert f"Plan comparison {WAITING}" in text(app, BALANCE) and "Planned:" not in text(app, BALANCE)
    assert e0(app, "projectMonthEnd().account") in text(app, END)
    assert app.page.locator("[data-act='plancmp']").count() == 0
    assert app.js(DEVIATION_CELLS)[11] == ""
    app.js("state.actual['2026-11'] = 3000; rerender()")
    assert WAITING not in text(app, BALANCE) and app.page.locator(COMPARE).count() == 1


def test_first_month_shows_no_row(app):
    app.js("state.actual = {}; rerender()")
    t = app.js("document.getElementById('view').textContent")
    assert "Plan comparison" not in t


def test_sheet_says_suggestions_already_count(app):
    sentence = "Open suggestions already count."
    app.act("plancmp", m="2026-11")
    assert sentence in text(app, SHEET)
    app.act("close")
    # only a suggestion without category: it has a row of its own
    app.js("state.pending = state.pending.filter(p => p.id === 'pf7'); rerender()")
    app.act("plancmp", m="2026-11")
    assert sentence not in text(app, SHEET) and "Not confirmed yet" in text(app, SHEET)
