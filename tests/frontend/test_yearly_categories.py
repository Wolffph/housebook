"""History per category and budgets per year.

In the demo data the transactions start in May 2026; “Clothing & care” (kp) has €100 a month and no transaction.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from conftest import App, new_page

KP = "categoryFigures(CUR).find(c => c.id === 'kp')"


def kp_ring(app):
    app.go("month")
    return app.page.locator("#view .ring[data-c='kp']")


def label(ring):
    return ring.get_attribute("aria-label").replace("\xa0", " ")


def category_page(app, c="kp"):
    app.go(f"category/{c}")
    return app.page.locator("#view")


def txt(locator):
    return locator.inner_text().replace("\xa0", " ")


def add_purchases(app, *rows):
    """Invented purchases in Clothing & care: (day, amount)"""
    app.js(
        """rows => { rows.forEach(([d, a], i) =>
            state.tx.push({id: 'kj' + i, d, a, c: 'kp', n: 'Fashion store', s: 'bank'})); rerender(); }""",
        [list(r) for r in rows],
    )


def make_yearly(app):
    app.js("catOf('kp').yearly = true; rerender()")


# ---------- History on the category page ----------


def test_history_surrounds_the_current_month(app):
    chart = category_page(app, "lm").locator(".chart svg").get_attribute("aria-label")
    for month in ["October", "November", "December", "May"]:
        assert month in chart
    assert "September" not in chart  # the previous, the current and six future months
    keys = app.js("[...document.querySelectorAll('#view [data-act=catM]')].map(e => e.dataset.k)")
    assert keys == app.js("range('2026-10', '2027-05')")


def test_history_keeps_reaching_today_when_paging(app):
    category_page(app, "lm")
    app.act("mprev")
    assert app.js("state.month") == "2026-10"
    assert app.page.locator("#view [data-act=catM][data-k='2026-11']").count() == 1


# ---------- Category sheet ----------


def test_yearly_switch_in_the_category_sheet(app):
    app.act("cat", c="kp")
    switch = app.page.locator("#sheet [data-act='cyearly']")
    assert switch.get_attribute("aria-checked") == "false"
    switch.click()
    app.page.wait_for_timeout(150)
    assert switch.get_attribute("aria-checked") == "true"
    assert app.page.input_value("#cyear") == "1200"  # 12 times the stage of €100
    app.page.fill("#cyear", "1500")
    app.page.click("#csave")
    app.page.wait_for_timeout(300)
    assert app.js("catOf('kp').yearly") is True
    assert app.js("planFor('kp', '2026-11')") == 100  # the current month stays
    assert app.js("planFor('kp', '2026-12')") == 125  # a twelfth from next month
    app.act("cat", c="kp")
    assert app.page.locator("#sheet [data-act='cyearly']").get_attribute("aria-checked") == "true"
    assert app.page.input_value("#cyear") == "1500"
    # Switched off again: the monthly plan stays the same
    app.page.click("#sheet [data-act='cyearly']")
    app.page.click("#csave")
    app.page.wait_for_timeout(300)
    assert not app.js("catOf('kp').yearly") and app.js("planFor('kp', '2026-12')") == 125


def test_new_category_with_yearly_budget(app):
    app.act("cat-new")
    app.page.fill("#cname", "Gifts")
    app.page.click("#sheet [data-act='cyearly']")
    app.page.fill("#camt", "600")
    app.page.click("#csave")
    app.page.wait_for_timeout(300)
    c = app.js("""(() => { const c = state.cats.find(x => x.name === 'Gifts');
        return {y: c.yearly, a: planFor(c.id, '2026-12')}; })()""")
    assert c == {"y": True, "a": 50}


def test_twelfth_changes_neither_buffer_nor_forecast(app):
    figures = "({b: model(CUR).buffer, e: endBalance('2027-03'), v: accountEnd(), p: planMonth('2027-01').kp})"
    before = app.js(figures)
    make_yearly(app)
    assert app.js(figures) == before


# ---------- Month: progress within the year instead of monthly bars ----------


def test_month_shows_what_is_left_for_the_year(app):
    make_yearly(app)
    # May to December: 8 × €100 = €800. €140 in November is more than a twelfth, but fine within the year
    add_purchases(app, ("2026-06-10", 300), ("2026-09-03", 250), ("2026-11-05", 140))
    ring = kp_ring(app)
    assert label(ring) == "Clothing & care, €110 left of €800 a year"
    assert "over" not in (ring.get_attribute("class") or "").split()
    assert "€690 of €800 since May" in txt(category_page(app))
    c = app.js(KP)
    assert c["yearly"] and not c["warn"] and not c["over"]
    assert c["perYear"]["budget"] == 800 and c["perYear"]["left"] == 110
    # No warnings from the month: shifting budget, potentials
    assert app.page.locator("#view [data-act='shift']").count() == 0
    assert "kp" not in app.js("categoryFigures(CUR).filter(c => c.warn).map(c => c.id)")
    assert app.js(f"isShiftable({KP})") is False
    keys = app.js("potentials().list.map(p => p.key)")
    assert not any(k.endswith(":kp") for k in keys)


def test_tight_yearly_budget_warns(app):
    make_yearly(app)
    # €750 of €800 after 80 % of the period
    add_purchases(app, ("2026-06-10", 300), ("2026-09-03", 250), ("2026-11-05", 200))
    c = app.js(KP)
    assert c["warn"] and c["fast"] and not c["over"]
    assert "€50 left of €800 a year" in label(kp_ring(app))
    # Shifting budget is offered; categories with a yearly budget give nothing away themselves
    assert app.js(f"isShiftable({KP})") is True
    category_page(app).locator("[data-act='shift']").click()
    app.page.wait_for_timeout(300)
    assert "yearly budget" in txt(app.page.locator("#sheet")).lower()
    p = app.js("""(() => { const p = potentials().list.find(x => x.key === 'schnell:kp');
        return p && {text: p.text, opts: p.opts.length}; })()""")
    assert p and "yearly budget" in p["text"]


def test_exceeded_yearly_budget(app):
    make_yearly(app)
    add_purchases(app, ("2026-06-10", 500), ("2026-09-03", 350))
    ring = kp_ring(app)
    assert "€50 over the budget of €800 a year" in label(ring)
    assert "over" in ring.get_attribute("class").split() and "−€50" in txt(ring)
    assert app.js(f"{KP}.over") is True


# ---------- Plan sheet and month plan ----------


def test_plan_sheet_shows_and_takes_the_yearly_amount(app):
    make_yearly(app)
    app.act("plan", c="kp")
    assert "€1,200 a year" in txt(app.page.locator("#sheet"))
    app.page.fill("#pamt", "1800")
    app.page.click("#psave")
    app.page.wait_for_timeout(300)
    assert app.js("planFor('kp', '2026-12')") == 150
    assert "€1,800 a year" in txt(app.page.locator("#sheet"))


def test_month_plan_names_the_yearly_budget(app):
    make_yearly(app)
    app.act("monthplan", m="2026-12")
    row = txt(app.page.locator("[data-mprow='kp']"))
    assert "€1,200 a year" in row
    assert app.page.input_value("[data-mp][data-c='kp']") == "100"  # stays a monthly value


# ---------- Potentials ----------


def test_no_spending_suggests_a_yearly_budget_not_zero(app):
    keys = app.js("potentials().list.map(p => p.key)")
    assert "hoch:kp" not in keys
    p = app.js("""(() => { const p = potentials().list.find(x => x.key === 'jahr:kp');
        return p && {link: p.link, kind: p.kind, opts: p.opts.map(o => o.label + ' ' + o.hint)}; })()""")
    assert p, keys
    assert "yearly budget" in p["link"] and p["kind"] == ""  # counts neither as savings nor as leeway
    assert not any("€0" in o and "Lower" in o for o in p["opts"])
    app.js("state.potOpt['jahr:kp'] = 'yearly'")
    app.act("potgo", k="jahr:kp")
    assert app.js("catOf('kp').yearly") is True
    assert app.js("planFor('kp', '2026-12')") == 100


def test_plan_too_high_applies_to_monthly_budgets_only(app):
    too_high = """potentials().list.filter(p => p.type === 'planTooHigh' || p.type === 'plansTooHigh')
        .flatMap(p => p.categories ? p.categories.map(i => i.c) : [p.cat])"""
    assert "lm" in app.js(too_high)  # bundled with the other plans that are too high
    app.js("catOf('lm').yearly = true")
    assert "lm" not in app.js(too_high)
    assert "jahr:lm" not in app.js("potentials().list.map(p => p.key)")


# ---------- Edge cases ----------


@pytest.fixture
def app_on(browser, site):
    """Opens the app on another day (the demo data is from 12 November)"""
    opened = []

    def open_on(y, m, d):
        page = new_page(browser)
        page.clock.set_fixed_time(datetime(y, m, d, 10, 30, tzinfo=ZoneInfo("Europe/Berlin")))
        page.goto(site["url"] + "/?demo")
        page.wait_for_function("window.modulesReady")
        page.click("#unlock")
        page.wait_for_timeout(500)
        opened.append(App(page))
        return opened[-1]

    yield open_on
    for a in opened:
        assert a.errors == []
        a.page.context.close()


def test_purchase_from_yearly_budget_in_the_plan_comparison(app):
    make_yearly(app)
    line = "€600 instead of €100, from the yearly budget"
    # With a bank balance the purchase is already part of it (a test purchase leaves the demo balance unchanged),
    # the line explains it
    add_purchases(app, ("2026-11-05", 600))  # €500 more than a twelfth
    app.act("plancmp", m="2026-11")
    assert app.js("!!projectMonthEnd()") and line in txt(app.page.locator("#sheet"))
    # Without one: the purchase first takes the open budget and then comes off the balance, like any expense
    app.js("state.sync = null; state.tx = state.tx.filter(t => t.id !== 'kj0')")
    before = app.js("accountEnd() + model(CUR).open")
    add_purchases(app, ("2026-11-05", 600))
    assert app.js("accountEnd() + model(CUR).open") == pytest.approx(before - 600)
    app.act("plancmp", m="2026-11")
    assert line in txt(app.page.locator("#sheet"))
    # The category sheet says so: the plan has a twelfth, purchases count in their month
    app.act("cat", c="kp")
    assert "Purchases count in the month they happen" in txt(app.page.locator("#sheet"))


def test_spending_exactly_the_yearly_amount_is_not_over(app_on):
    # €1,000 a year = €83.33 a month; May to December are 8 twelfths = €666.67, rounded €666.64
    a = app_on(2026, 12, 31)
    a.js("catOf('kp').yearly = true; planOf('kp').stages = [{from: '2025-09', a: toMonthly(1000)}]")
    add_purchases(a, ("2026-06-10", 400), ("2026-09-03", 266.67))
    c = a.js(KP)
    assert not c["over"] and not c["warn"]
    a.go("category/kp")
    assert "€0 left" in txt(a.page.locator("#view .masthead"))
    assert a.js(f"isShiftable({KP})") is False
    assert "schnell:kp" not in a.js("potentials().list.map(p => p.key)")


def test_switch_without_an_amount_adds_no_stage(app):
    app.js("planOf('kp').stages = [{from: '2025-09', a: 99.99}]")  # 12 × 99.99 = 1,199.88, shown as €1,200
    app.act("cat", c="kp")
    app.page.click("#sheet [data-act='cyearly']")
    assert app.page.input_value("#cyear") == "1200"
    app.page.click("#csave")
    app.page.wait_for_timeout(300)
    assert app.js("catOf('kp').yearly") is True
    assert app.js("planOf('kp').stages") == [{"from": "2025-09", "a": 99.99}]


def test_switching_mid_year_says_from_when(app):
    app.act("cat", c="kp")
    app.page.click("#sheet [data-act='cyearly']")
    app.page.fill("#cyear", "1500")
    hint = txt(app.page.locator("#cyearhint"))
    # May to November 7 × €100, December €125
    assert "from December 2026" in hint and "monthly plans count up to November" in hint and "€825" in hint
    app.page.click("#csave")
    app.page.wait_for_timeout(300)
    assert "Until November the monthly plans count." in txt(category_page(app))


def test_data_start_follows_new_transactions(app):
    assert app.js("dataStart()") == "2026-05"
    app.js("state.tx.push({id: 'older', d: '2026-03-02', a: 5, c: 'lm', n: 'Shop', s: 'bank'}); rerender()")
    assert app.js("dataStart()") == "2026-03"
