"""A refund lowers the category of the expense, spread over several if wanted. Advances are no longer a kind of their
own; a list assigns older ones once."""

import pytest
from helpers import norm

SHEET = ".sheet"
OLD_ADVANCES = """state.tx.push({id: 'al1', d: '2026-11-04', a: 40, c: 'al', k: 'al', n: 'DB Vertrieb', s: 'bank'},
    {id: 'al2', d: '2026-11-06', a: -200, c: 'al', k: 'al', n: 'Example AG', s: 'bank'}); rerender()"""
LIST_ROW = "#view [data-act='alsheet']"
BALANCE_AFTER_BUDGET = "projectMonthEnd().end + projectMonthEnd().open"


def spent(app, c, k="CUR"):
    return app.js(f"spentBy({k})['{c}'] || 0")


def show_all_tasks(app):
    """Account shows three tasks, the rest after a tap"""
    app.js("state.showAllTasks = true; rerender()")
    app.go("account")


def wait(app):
    app.page.wait_for_timeout(350)


def test_confirmed_refund_lowers_the_category(app):
    transport, balance = spent(app, "mo"), app.js(BALANCE_AFTER_BUDGET)
    app.act("verify", id="pf6")
    assert "A refund." in app.page.locator(SHEET).inner_text()
    assert app.page.locator(f"{SHEET} [data-act='pok']").is_disabled()  # the category comes first
    app.page.click(f"{SHEET} [data-act='pCategory'][data-c='mo']")
    app.page.click(f"{SHEET} [data-act='pok']")
    wait(app)
    t = app.js("state.tx.find(t => t.id === 'pf6')")
    assert (t["a"], t["c"], t.get("k")) == (-120.5, "mo", None)
    assert spent(app, "mo") == pytest.approx(transport - 120.5)
    assert app.js(BALANCE_AFTER_BUDGET) == pytest.approx(balance)  # the money was already on the account


def test_refund_can_be_spread_right_away(app):
    transport, dining = spent(app, "mo"), spent(app, "rc")
    app.act("spreadRefund", id="pf6")
    assert app.page.locator("#spsave").is_disabled()
    app.page.fill("[data-sp='a'][data-i='0']", "20,50")
    app.page.select_option("[data-sp='c'][data-i='0']", "rc")
    assert app.page.locator("#spsave").is_disabled()  # the rest needs a category too
    app.page.select_option("#sprest", "mo")
    assert norm(app.page.locator("#sprestv").inner_text()) == "€100.00"
    app.page.click("#spsave")
    wait(app)
    t, parts = app.js("[state.tx.find(t => t.id === 'pf6'), partsOf('pf6')]")
    assert (t["a"], t["ta"], t["c"], t.get("k")) == (-100, -120.5, "mo", None)
    assert [(p["a"], p["c"], p.get("k")) for p in parts] == [(-20.5, "rc", None)]
    assert spent(app, "mo") == pytest.approx(transport - 100) and spent(app, "rc") == pytest.approx(dining - 20.5)
    # change it again and undo the split
    app.act("edit", id="pf6-t1")
    assert app.page.input_value("[data-sp='a'][data-i='0']") in ("20,50", "20.50")
    app.page.click("[data-act='spundo']")
    wait(app)
    t = app.js("state.tx.find(t => t.id === 'pf6')")
    assert t["a"] == -120.5 and "ta" not in t and app.js("partsOf('pf6').length") == 0


def test_cancelled_split_stays_as_a_task(app):
    app.act("spreadRefund", id="pf6")
    app.act("close")
    assert not app.js("state.pending.some(p => p.id === 'pf6')")
    show_all_tasks(app)
    assert app.page.locator(LIST_ROW).count() == 1


def test_booked_refund_can_be_split(app):
    app.js("state.tx.push({id: 'tg', d: TODAY, a: -90, c: 'mo', n: 'Example AG', s: 'bank'}); rerender()")
    app.act("edit", id="tg")
    app.page.click(f"{SHEET} [data-act='split']")
    app.page.wait_for_timeout(400)
    app.page.fill("[data-sp='a'][data-i='0']", "90")
    app.page.select_option("[data-sp='c'][data-i='0']", "rc")
    app.page.click("#spsave")
    wait(app)
    assert app.js("[state.tx.find(t => t.id === 'tg').a, partsOf('tg')[0].a]") == [0, -90]
    app.act("edit", id="tg")  # spread completely: still editable
    assert app.page.locator(f"{SHEET} [data-act='split']").count() == 1


def test_no_new_advances(app):
    app.act("pmore", id="pf4")
    assert "advance" not in app.page.locator(SHEET).inner_text().lower()
    assert app.page.locator(f"{SHEET} [data-act='pas'][data-k='unassigned']").count() == 0
    app.act("pmore", id="pf6")
    s = app.page.locator(SHEET).inner_text()
    assert "advance" not in s.lower() and "Refund of an expense" in s and "Spread across categories" in s
    tid = app.js("state.tx.find(t => !t.k && t.a > 20).id")
    app.act("edit", id=tid)
    assert app.page.locator("[data-act='baltoggle']").count() == 0
    app.act("split", id=tid)
    assert app.page.locator("option[value='__al']").count() == 0
    app.act("close")
    for route in ("account", "month", "plan", "wealth"):
        app.go(route)
        assert "advance" not in app.page.locator("#view").inner_text().lower()
    assert "alStart" not in app.js("Store.profile()")


def test_old_advances_are_assigned_once(app):
    show_all_tasks(app)
    assert app.page.locator(LIST_ROW).count() == 0
    app.js(OLD_ADVANCES)
    transport, end = spent(app, "mo"), app.js("endBalance(CUR)")
    task = app.page.locator(LIST_ROW)
    assert "2 advances and refunds to assign" in task.inner_text()
    task.click()
    wait(app)
    assert app.page.locator(f"{SHEET} [data-act='alpick']").count() == 2
    app.page.click(f"{SHEET} [data-act='alpick'][data-id='al1']")
    wait(app)
    assert app.page.locator("#save").is_disabled()
    app.page.click(f"{SHEET} [data-act='bcat'][data-c='mo']")
    app.page.click("#save")
    wait(app)
    assert app.js("state.tx.find(t => t.id === 'al1').k") is None
    assert spent(app, "mo") == pytest.approx(transport + 40)
    # the list comes back with what is left
    assert app.page.locator(f"{SHEET} [data-act='alpick']").count() == 1
    app.page.click(f"{SHEET} [data-act='alpick'][data-id='al2']")
    wait(app)
    app.page.click(f"{SHEET} [data-act='split']")
    app.page.wait_for_timeout(400)
    app.page.fill("[data-sp='a'][data-i='0']", "50")
    app.page.select_option("[data-sp='c'][data-i='0']", "rc")
    app.page.select_option("#sprest", "mo")
    app.page.click("#spsave")
    wait(app)
    t = app.js("state.tx.find(t => t.id === 'al2')")
    assert (t["a"], t["ta"], t["c"], t.get("k")) == (-150, -200, "mo", None)
    assert app.page.locator(LIST_ROW).count() == 0
    assert app.js("draft") is None  # nothing left, the sheet is closed
    # Month-end balance: the same while the budget is not overdrawn, never worse
    assert end - 200 <= app.js("endBalance(CUR)") <= end


def test_leaving_the_rest(app):
    show_all_tasks(app)
    app.js(OLD_ADVANCES)
    variable = app.js("model(CUR).spentVar")
    app.act("alsheet")
    app.page.click(f"{SHEET} [data-act='alkeep']")
    wait(app)
    assert app.page.locator(LIST_ROW).count() == 0
    assert app.js("model(CUR).spentVar") == variable and app.js("unassignedNet(CUR)") == -160
    # A new one without a category shows up again
    app.act("spreadRefund", id="pf6")
    app.act("close")
    assert "Assign one refund" in app.page.locator(LIST_ROW).inner_text()


def test_old_advance_as_part_of_a_split(app):
    app.js("""state.tx.push({id: 'tb', d: TODAY, a: 60, ta: 100, c: 'bs', n: 'Cash', s: 'bank'},
        {id: 'tb-t1', d: TODAY, a: 40, c: 'bs', k: 'al', n: 'Cash', s: 'teil', of: 'tb'}); rerender()""")
    app.act("alsheet")
    app.page.click(f"{SHEET} [data-act='alpick'][data-id='tb-t1']")
    app.page.wait_for_timeout(400)
    assert app.page.locator("#spsave").is_disabled()  # the former advance needs a category
    app.page.select_option("[data-sp='c'][data-i='0']", "mo")
    app.page.select_option("#sprest", "rc")
    app.page.click("#spsave")
    wait(app)
    assert app.js("partsOf('tb').map(p => [p.a, p.c, p.k || ''])") == [[40, "mo", ""]]


def test_refund_is_not_projected(app):
    app.js("""state.tx = state.tx.filter(t => t.c !== 'mo' || monthKey(t.d) !== CUR);
        state.tx.push({id: 'k1', d: TODAY, a: 500, c: 'mo', n: 'Train', s: 'bank'})""")
    projected = "categoryFigures(CUR).find(c => c.id === 'mo').proj"
    before = app.js(projected)
    app.js("state.tx.push({id: 'k2', d: TODAY, a: -300, c: 'mo', n: 'Example AG', s: 'bank'}); rerender()")
    assert app.js(projected) == pytest.approx(before - 300)


def test_breakdown_counts_category_in_credit(app):
    app.js("""state.tx.push({id: 'k3', d: TODAY, a: -500, c: 'mo', n: 'Example AG', s: 'bank'});
        state.insightsRange = 'm'; rerender()""")
    assert spent(app, "mo") < 0
    expected = norm(app.js("e0(model(CUR).spentVar)"))
    app.act("breakdown")
    s = app.page.locator("#sheet")
    assert norm(s.locator(".masthead h1").inner_text()) == expected
    assert "spent in November." in norm(s.inner_text()) and "refunded" in s.inner_text()


def test_potential_suggests_no_negative_budget(app):
    app.js("""state.tx.push({id: 'n1', d: addM(CUR, -1) + '-10', a: -1900, c: 'mo', n: 'Example AG', s: 'bank'});
        rerender()""")
    assert app.js("potentials().list.every(p => !(p.target < 0))")


def test_changing_a_split_deletes_only_dropped_parts(app):
    """Deleting and rewriting the same transaction could overtake each other on the server."""
    app.js("""state.tx.push({id: 'tb', d: TODAY, a: -60, ta: -100, c: 'mo', n: 'Example AG', s: 'bank'},
        {id: 'tb-t1', d: TODAY, a: -30, c: 'rc', n: 'Example AG', s: 'teil', of: 'tb'},
        {id: 'tb-t2', d: TODAY, a: -10, c: 'lm', n: 'Example AG', s: 'teil', of: 'tb'});
        window.dropped = []; Store.delTx = t => { window.dropped.push(t.id); }; openSplit('tb')""")
    app.act("spdel", i="1")
    app.page.click("#spsave")
    wait(app)
    assert app.js("window.dropped") == ["tb-t2"]
    assert app.js("partsOf('tb').map(p => [p.id, p.a])") == [["tb-t1", -30]]
    assert app.js("state.tx.find(t => t.id === 'tb').a") == -70
