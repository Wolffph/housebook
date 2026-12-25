"""Planning next month from the 25th and moving budget within the running month. Invented data of 12 November 2026."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from conftest import App, new_page
from helpers import norm


@pytest.fixture
def at_day(browser, site):
    """Opens the app on another day in November. The demo data stays that of the 12th."""
    opened = []

    def open_on(day):
        page = new_page(browser)
        page.clock.set_fixed_time(datetime(2026, 11, day, 10, 30, tzinfo=ZoneInfo("Europe/Berlin")))
        page.goto(site["url"] + "/?demo")
        page.wait_for_function("window.modulesReady")
        page.click("#unlock")
        page.wait_for_timeout(500)
        a = App(page)
        opened.append(a)
        return a

    yield open_on
    for a in opened:
        assert a.errors == []
        a.page.context.close()


def test_no_task_before_the_25th(at_day):
    a = at_day(24)
    assert "Plan December" not in a.page.locator("#view").inner_text()


def test_next_month_can_be_planned_from_the_25th(at_day):
    a = at_day(26)
    view = a.page.locator("#view")
    view.locator("#todos [data-act='todosMore']").click()  # three tasks are shown, the others after a tap
    assert "Plan December" in view.locator("#todos").inner_text()
    view.locator("#todos [data-act='monthplan']").click()
    a.page.wait_for_timeout(300)
    sheet = a.page.locator("#sheet")
    assert sheet.locator("[data-mp]").count() == a.js("active().length")
    # per row: December's plan, November's actual (running), average of three closed months
    assert a.page.input_value("[data-mp][data-c='lm']") == a.js("String(planFor('lm', '2026-12'))")
    row = sheet.locator("[data-mprow='lm']").inner_text()
    assert "Nov" in row and "average" in row
    planned_before = a.js("planMonth('2026-12')").values()
    buffer_before = a.js("model('2026-12').buffer")
    assert a.js("planFor('fh', '2026-12')") == 260  # one-off of the demo data

    groceries = a.js("planFor('lm', '2026-12')")
    a.page.fill("[data-mp][data-c='lm']", str(groceries + 50))  # December only (default)
    a.page.fill("[data-mp][data-c='fh']", "200")
    sheet.locator("[data-act='mpmode'][data-c='fh']").click()  # from December on
    assert "€10 more" in norm(a.page.locator("#mp-buffer").inner_text())
    assert str(int(sum(planned_before) - 10)) in a.page.locator("#mpsum").inner_text().replace(",", "")

    a.page.click("[data-act='mpsave']")
    a.page.wait_for_timeout(300)
    assert a.js("planFor('lm', '2026-12')") == groceries + 50
    assert a.js("planFor('lm', '2027-01')") == groceries  # this month only
    assert any(o["m"] == "2026-12" for o in a.js("planOf('lm').outliers"))
    assert a.js("planFor('fh', '2026-12')") == 200 and a.js("planFor('fh', '2027-01')") == 200  # from then on
    assert not any(o["m"] == "2026-12" for o in a.js("planOf('fh').outliers"))
    assert a.js("model('2026-12').buffer") == pytest.approx(buffer_before + 10)
    # planned: the task no longer nags
    assert "Plan December" not in view.inner_text()

    # undo restores plans and task
    a.page.click("#toast [data-act='undo']")
    a.page.wait_for_timeout(300)
    assert a.js("planFor('lm', '2026-12')") == groceries
    assert a.js("planFor('fh', '2026-12')") == 260
    assert "Plan December" in view.inner_text()


def test_saving_without_change_counts_as_planned(at_day):
    a = at_day(27)
    before = a.js("JSON.stringify(state.plans)")
    a.act("monthplan", m="2026-12")
    a.page.click("[data-act='mpsave']")
    a.page.wait_for_timeout(300)
    assert a.js("JSON.stringify(state.plans)") == before
    assert "Plan December" not in a.page.locator("#view").inner_text()


def test_budget_can_be_moved_between_categories(app):
    # push groceries well over plan
    plan = app.js("planFor('lm', CUR)")
    app.js("p => { state.tx.push({id:'x-over', d:TODAY, a:p, c:'lm', n:'Big shop', s:'manuell'}); rerender(); }", plan)
    groceries = app.js("categoryFigures(CUR).find(c => c.id === 'lm')")
    assert groceries["over"]
    need = groceries["spent"] - groceries["plan"]
    total_before = app.js("model(CUR).planVar")
    app.act("shift", c="lm")
    app.page.wait_for_timeout(300)
    source = app.js("draft.source")
    assert source and source != "lm"
    spare = app.js("spareBudget(draft.source)")
    suggested = float(app.page.input_value("#sha").replace(",", ""))
    assert 0 < suggested <= spare + 0.001 and suggested <= max(need, 0) + 5
    app.page.fill("#sha", "40")
    source_plan_before = app.js("s => planFor(s, CUR)", source)
    app.page.click("[data-act='shsave']")
    app.page.wait_for_timeout(300)
    assert app.js("planFor('lm', CUR)") == plan + 40
    assert app.js("s => planFor(s, CUR)", source) == source_plan_before - 40
    assert app.js("planFor('lm', addM(CUR, 1))") == app.js("stageFor('lm', addM(CUR, 1))")  # this month only
    assert app.js("model(CUR).planVar") == pytest.approx(total_before)
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)
    assert app.js("planFor('lm', CUR)") == plan
    assert app.js("s => planFor(s, CUR)", source) == source_plan_before


def test_moving_budget_only_opens_for_a_warning_in_running_month(app):
    fine = app.js("categoryFigures(CUR).find(c => !c.warn && c.plan > 0).id")
    app.act("shift", c=fine)
    app.page.wait_for_timeout(300)
    assert app.page.locator(".sheet.show").count() == 0


def test_month_plan_edge_cases(at_day):
    a = at_day(26)
    # a one-off keeps its note when only the amount changes
    a.js("planOf('fh').outliers.find(o => o.m === '2026-12').note = 'Gifts'; setMonthPlan('fh', '2026-12', 300, false)")
    assert a.js("planOf('fh').outliers.find(o => o.m === '2026-12').note") == "Gifts"
    # an empty field changes nothing
    groceries = a.js("planFor('lm', '2026-12')")
    a.js("openMonthPlan('2026-12'); draft.vals.lm = ''; saveMonthPlan()")
    assert a.js("planFor('lm', '2026-12')") == groceries
    # "from" on an unchanged one-off proposes the stage instead of carrying the one-off forward
    a.js("openMonthPlan('2026-12')")
    a.page.locator("[data-act='mpmode'][data-c='fh']").click()
    assert a.page.input_value("[data-mp][data-c='fh']") == a.js("inputAmount(stageFor('fh', '2026-12'))")
    assert "one-off" in a.page.locator("[data-mprow='fh']").inner_text()


def test_moving_budget_never_takes_the_source_below_zero(at_day):
    a = at_day(12)
    # a return in a category without other spending: at most the plan is free
    a.js("""state.tx = state.tx.filter(t => !(t.c === 'ak' && monthKey(t.d) === CUR));
        state.tx.push({id:'t-return', d: TODAY, a: -500, n:'Return', c:'ak', s:'bank'})""")
    assert a.js("spareBudget('ak') <= planFor('ak', CUR)")
