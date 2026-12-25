"""Month page, category page, search and the insight sheets. Invented demo data on 12 November 2026."""

import re
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from conftest import new_page, open_app
from helpers import e0, norm


def txt(locator):
    return norm(locator.inner_text())


def month_page(app, k=None):
    app.go("month")
    if k:
        app.js("k => { state.month = k; rerender(); }", k)
    return app.page.locator("#view")


def rings(app):
    """Category → amount under its ring"""
    pairs = app.page.locator("#view .rings .ring").evaluate_all(
        "L => L.map(b => [b.dataset.c, b.querySelector('b').textContent])"
    )
    return {c: norm(t) for c, t in pairs}


def number(text):
    """The amount in “€1,234” or “−€25”"""
    return int(re.sub(r"[^\d−]", "", text).replace("−", "-"))


def headline(view):
    return txt(view.locator("h1"))


def e2(app, v):
    return norm(app.js("v => e2(v)", v))


REFUND = "state.tx.push({id: 'refund1', d: '2026-11-11', a: -60, c: 'rc', n: 'Refund', s: 'bank'}); rerender()"


def tap(app, selector):
    app.page.locator(selector).first.click()
    app.page.wait_for_timeout(300)


def choose_month(app, k):
    app.page.select_option("#month-picker", k)
    app.page.wait_for_timeout(400)


# ---------- Header and rings ----------


def test_headline_names_the_open_budget(app):
    v = month_page(app)
    rest = app.js("projectMonthEnd().open")
    assert headline(v) == e0(app, rest)
    # 12 November: 18 days left
    daily = e0(app, rest / 18)
    assert txt(v.locator(".masthead .sentence")) == f"left in your budget, {daily} a day until month end."
    m = app.js("({w: model(CUR).spentVar, p: model(CUR).planVar})")
    balance = txt(v.locator("#balance .hint"))
    assert balance.startswith(f"{e0(app, m['w'])} of {e0(app, m['p'])} spent.")
    assert "is still waiting for your confirmation." in balance
    assert v.locator(".ring.over").evaluate_all("L => L.map(b => b.dataset.c)") == ["mo", "ak"]


def test_december_names_new_years_eve_and_the_last_day_says_today(browser, site):
    for day, ending in [(24, "a day until New Year’s Eve."), (31, "left in your budget for today.")]:
        p = new_page(browser, viewport={"width": 402, "height": 812})
        try:
            p.clock.set_fixed_time(datetime(2026, 12, day, 10, 30, tzinfo=ZoneInfo("Europe/Berlin")))
            p.goto(site["url"] + "/?demo#month")
            p.wait_for_function("window.modulesReady")
            p.click("#unlock")
            p.wait_for_selector("#view .masthead .sentence")
            assert txt(p.locator("#view .masthead .sentence")).endswith(ending)
        finally:
            p.context.close()


def test_past_and_future_month(app):
    v = month_page(app, "2026-10")
    d = app.js("model('2026-10').spentVar - model('2026-10').planVar")
    assert headline(v) == e0(app, d) and txt(v.locator(".masthead .sentence")) == "over your budget in October."
    assert v.locator("h1 .warn").count() == 1
    tap(app, "#view [data-act='mtoday']")
    assert app.js("state.month") == "2026-11" and v.locator("[data-act='mtoday']").count() == 0
    v = month_page(app, "2026-12")
    assert headline(v) == e0(app, app.js('model("2026-12").planVar'))
    assert txt(v.locator(".masthead .sentence")) == "planned for December."
    assert v.locator("#balance .row").count() == 0


def test_rings_add_up_to_the_headline(app):
    """What is unconfirmed takes as much budget from the rings as from the number on top, a refund returns none."""
    v = month_page(app)
    app.js(REFUND)
    amounts = rings(app)
    total = sum(max(0, number(t)) for t in amounts.values())
    assert abs(total - app.js("projectMonthEnd().open")) <= len(amounts) / 2
    assert headline(v) == e0(app, app.js("projectMonthEnd().open"))
    assert app.js("state.pending.some(p => pendingKind(p) === 'var')")


def test_rings_with_a_yearly_budget(app):
    """A yearly budget shows the year in its ring and comes last. The line below says how much of it is in the number
    on top."""
    app.js("['lm', 'kp'].forEach(c => { catOf(c).yearly = true; }); rerender()")
    v = month_page(app)

    def share():
        return txt(v.locator(".year-share"))

    ids = v.locator(".ring").evaluate_all("L => L.map(b => b.dataset.c)")
    assert ids[-2:] == ["lm", "kp"]
    assert all("per year" in v.locator(f".ring[data-c='{c}']").inner_text() for c in ["lm", "kp"])
    in_year = app.js("categoryFigures(CUR).filter(c => c.yearly).reduce((s, c) => s + c.free, 0)")
    assert in_year > 1 and share() == f"Yearly budgets, this month you can spend {e0(app, in_year)}"
    amounts = rings(app)
    monthly = [max(0, number(t)) for c, t in amounts.items() if c not in ("lm", "kp")]
    assert abs(sum(monthly) + in_year - app.js("projectMonthEnd().open")) <= len(monthly) / 2
    month_page(app, "2026-10")
    d = app.js("categoryFigures('2026-10').filter(c => c.yearly).reduce((s, c) => s + c.plan - c.spent, 0)")
    assert share() == f"Yearly budgets, in October {e0(app, abs(d))} {'left' if d >= 0 else 'over'}"
    month_page(app, "2026-12")
    planned = e0(app, app.js('planFor("lm", "2026-12") + planFor("kp", "2026-12")'))
    assert share() == f"Yearly budgets, in December {planned} planned"


def test_refund_is_not_new_budget(app):
    app.go("category/rc")
    v = app.page.locator("#view")
    gross, plan = app.js("spentBy(CUR, true).rc"), app.js("planFor('rc', CUR)")
    free = app.js("categoryFigures(CUR).find(c => c.id === 'rc').free")
    app.js(REFUND)
    assert headline(v) == e2(app, app.js("categoryFigures(CUR).find(c => c.id === 'rc').spent"))
    sentence = txt(v.locator(".sentence"))
    assert f"{e0(app, free)} left of {e0(app, plan)}." in sentence
    assert f"{e0(app, gross)} spent, €60 came back." in sentence and "A refund is not new budget." in sentence
    # Past months count net as at closing, the sentence says how it came about
    app.js("""state.tx.push({id: 'refund2', d: '2026-10-11', a: -60, c: 'rc', n: 'Refund', s: 'bank'});
        state.month = '2026-10'; rerender()""")
    sentence = txt(v.locator(".sentence"))
    assert "€60 came back." in sentence and "not new budget" not in sentence


def arc(app, c):
    """Filled share of the ring and its colour; (0, None) without an arc"""
    return app.js(
        """c => { const k = document.querySelectorAll(`#view .ring[data-c="${c}"] circle`);
            if (k.length < 2) return [0, null];
            const d = k[1].getAttribute('stroke-dasharray');
            return [d ? d.split(' ')[0] / (2 * Math.PI * 27) : 1, k[1].getAttribute('stroke')]; }""",
        c,
    )


def test_rings_show_what_is_left_in_profile_order(app):
    app.js("state.upcoming.push({id: 'vm1', d: '2026-11-20', a: 20, c: 'lm', n: 'Stock'})")
    v = month_page(app)
    app.js("rerender()")
    cats = app.js("""categoryFigures(CUR).map(c => ({id: c.id, name: c.name, over: c.over, plan: c.plan, free: c.free,
        above: c.spent - c.plan, tone: tone(c.id)}))""")
    assert v.locator(".ring").evaluate_all("L => L.map(b => b.dataset.c)") == [c["id"] for c in cats]
    for c in cats:
        ring = v.locator(f".ring[data-c='{c['id']}']")
        share, colour = arc(app, c["id"])
        label = norm(ring.get_attribute("aria-label"))
        if c["over"]:
            assert colour == "var(--warn-r)" and abs(share - min(1, c["above"] / c["plan"])) < 0.01, c
            assert label == f"{c['name']}, {e0(app, c['above'])} over the budget of {e0(app, c['plan'])}"
            assert number(ring.locator("b").inner_text()) == -round(c["above"])
            assert "over" in ring.get_attribute("class").split()
        else:
            assert colour == f"var(--{c['tone']}-2)" and abs(share - c["free"] / c["plan"]) < 0.01, c
            assert label == f"{c['name']}, {e0(app, c['free'])} left of {e0(app, c['plan'])}"
    # all spent: only the track, “€0” recedes
    app.js("""state.tx.push({id: 'r0', d: TODAY, a: planFor('hd', CUR) - (spentBy(CUR).hd || 0), c: 'hd',
        n: 'Example Ltd', s: 'bank'}); rerender()""")
    assert arc(app, "hd") == [0, None] and "is-empty" in v.locator(".ring[data-c='hd']").get_attribute("class")


def test_category_without_budget_and_spending_is_only_a_hint(app):
    app.js("""planOf('ak').stages = [{from: '2025-01', a: 0}]; planOf('ak').outliers = [];
        state.tx = state.tx.filter(t => t.c !== 'ak')""")
    v = month_page(app)
    app.js("rerender()")
    assert v.locator(".ring[data-c='ak']").count() == 0
    assert "Purchases" in txt(v.locator(".hint", has_text="No budget and no spending"))


def test_without_any_budget_or_transaction(app):
    month_page(app)
    app.js("""state.cats.forEach(c => { planOf(c.id).stages = []; planOf(c.id).outliers = []; });
        state.tx = []; state.pending = []; state.upcoming = []; rerender()""")
    v = app.page.locator("#view")
    assert headline(v) == "€0" and v.locator(".ring").count() == 0 and v.locator(".notice").count() == 0
    assert "No transactions in November." in txt(v.locator("#transactions"))


# ---------- Month bar, choosing the month ----------


def test_month_bar(app):
    v = month_page(app)
    bars = v.locator(".m-bar button")
    assert bars.evaluate_all("L => L.map(b => b.dataset.k)") == app.js("range('2026-10', '2027-11')")
    assert txt(v.locator(".m-bar p b")) == f"November {e0(app, app.js('leftover(CUR)'))}"
    assert v.locator(".m-bar [aria-pressed='true']").get_attribute("data-k") == "2026-11"
    assert "March 2027: " in v.locator(".m-bar [data-k='2027-03']").get_attribute("aria-label")
    # Further back, the bar is shifted around that month
    month_page(app, "2026-07")
    assert bars.first.get_attribute("data-k") == "2026-06" and bars.count() == 14


def test_month_bar_switches_without_jump_or_transition(app):
    app.page.set_viewport_size({"width": 402, "height": 812})
    v = month_page(app)
    app.js("""window.scrollTo(0, 150); window.transitions = 0;
        const s = document.startViewTransition && document.startViewTransition.bind(document);
        document.startViewTransition = f => { window.transitions++; return s(f); }; 0""")
    app.js("document.querySelector('.m-bar [data-k=\"2027-03\"]').click()")
    assert app.js("[state.month, window.scrollY, window.transitions]") == ["2027-03", 150, 0]
    assert txt(v.locator(".top-line .month-picker span")) == "March 2027"


def test_minus_in_the_bar(app):
    month_page(app)
    app.js("setMonthPlan('lm', '2027-01', 20000, false); rerender()")
    b = app.page.locator("#view .m-bar [data-k='2027-01']")
    assert "more out than in" in b.get_attribute("aria-label") and b.locator("i.minus").count() == 1


def test_choose_month_by_picker_swipe_and_buttons(app):
    v = month_page(app)
    assert v.locator(".top-line [data-act='mprev'], .top-line [data-act='mnext']").count() == 2
    choose_month(app, "2026-09")
    assert app.js("state.month") == "2026-09" and txt(v.locator(".top-line .month-picker span")) == "September"
    app.swipe(-140)
    assert app.js("state.month") == "2026-10"
    app.act("mprev")
    assert app.js("state.month") == "2026-09"


def test_top_line_and_bar_also_on_cash_flow(app):
    app.go("month/flow")
    v = app.page.locator("#view")
    assert v.locator(".top-line #month-picker").count() == 1
    assert v.locator(".top-line [data-act='monthView']").count() == 2
    assert v.locator(".m-bar button").count() == 14


@pytest.mark.parametrize("width, height", [(402, 812), (360, 740)])
def test_first_screen(app, width, height):
    """Number, sentence, rings, card and bar fit above the tab bar, and six-figure amounts do not stick out."""
    app.page.set_viewport_size({"width": width, "height": height})
    v = month_page(app)
    app.js("rerender()")
    if height == 812:
        bar = v.locator(".m-bar").bounding_box()
        assert bar["y"] + bar["height"] <= app.page.locator(".tabbar").bounding_box()["y"]
    app.js("""setMonthPlan('lm', CUR, 987654, false);
        state.tx.push({id: 'r9', d: TODAY, a: 345678, c: 'rc', n: 'Example Ltd', s: 'bank'});
        catOf('fh').name = 'Leisureactivitiesandclubsandsocieties'; rerender()""")
    for k in [None, "2026-10", "2027-03"]:
        month_page(app, k)
        outside = app.js("""[...document.querySelectorAll('#view *')].filter(e => {
            const r = e.getBoundingClientRect();
            return r.width && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('svg, .sr-only'); })
            .map(e => e.className)""")
        assert outside == [], k
        assert app.js("""[...document.querySelectorAll('#view .ring b')].every(b =>
            b.getBoundingClientRect().width <= b.parentElement.getBoundingClientRect().width + 1)""")
        top = app.js("""[...document.querySelectorAll('#view .top-line .place, #view .top-line .right')]
            .map(e => [e.scrollWidth, e.clientWidth])""")
        assert all(s <= c + 1 for s, c in top), (k, top)


# ---------- Transactions and closing ----------


def test_transactions_show_the_newest_first_then_all(app):
    v = month_page(app, "2026-10")
    n = app.js("""state.tx.filter(t => monthKey(t.d) === '2026-10' && t.k !== 'ign' && t.k !== 'umb').length
        + transfersIn('2026-10').length""")
    rows = v.locator("#transactions .row[data-id]")
    assert rows.count() == app.js("FIRST_SHOWN") < n
    button = v.locator("[data-act='spendAll']")
    assert txt(button) == f"Show all {n}"
    button.click()
    app.page.wait_for_timeout(200)
    opening = "#transactions [data-act='edit'], #transactions [data-act='txk'], #transactions [data-act='pot']"
    assert v.locator(opening).count() == n


def test_cards_above_the_bar(app):
    """What is waiting comes first; the second card (reallocate) is below the bar so the first screen is enough."""
    v = month_page(app)
    card = v.locator(".rings ~ .notice").first
    assert card.get_attribute("data-act") == "verify" and txt(card).startswith(str(app.js("state.pending.length")))
    assert v.locator(".m-bar ~ .notice[data-act='shift']").count() == 1
    app.js("state.pending = []; rerender()")
    assert v.locator(".rings + .notice[data-act='shift']").count() == 1
    assert v.locator("[data-act='verify']").count() == 0
    tap(app, "#view .notice[data-act='shift']")
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet-title").inner_text() == "Reallocate"
    app.act("close")
    assert month_page(app, "2026-10").locator(".notice").count() == 0


def test_below_the_bar_month_end_and_plan(app):
    v = month_page(app)
    assert v.locator("#balance [data-act='realinfo']").count() == 1
    assert v.locator("#balance [data-act='plancmp']").count() == 1
    assert "End of November" in txt(v.locator("#balance"))
    assert month_page(app, "2026-10").locator("#balance .row").count() == 0


def test_more_about_your_spending(app):
    v = month_page(app)
    more = v.locator("#more .group")
    for act in ["fixedCosts", "breakdown", "savingTips", "subscriptions", "searchOpen"]:
        assert more.locator(f"[data-act='{act}']").count() == 1, act
    assert more.locator("[data-act='monthplan']").get_attribute("data-m") == "2026-12"
    assert month_page(app, "2027-03").locator("#more [data-act='monthplan']").get_attribute("data-m") == "2027-03"


def test_year_opens_the_next_one_from_november(app):
    for k, year in [("2026-10", "2026"), ("2026-11", "2027"), ("2027-03", "2027")]:
        button = month_page(app, k).locator("#more [data-act='year']")
        assert button.get_attribute("data-y") == year and f"Year {year}" in txt(button)
    tap(app, "#view #more [data-act='year']")
    assert app.js("[state.route, String(state.planYear)]") == ["year", "2027"]


def test_closing_only_in_past_months(app):
    assert month_page(app).locator("#month-close").count() == 0
    closing = month_page(app, "2026-10").locator("#month-close")
    t = txt(closing)
    comparison = app.js("planCompare('2026-10')")
    assert norm(app.js("v => planDifferenceText(v)", comparison["dev"])) in t
    assert "Balance at end of October" in t and e0(app, app.js("state.actual['2026-10']")) in t


def test_close_an_open_month_by_hand(app):
    app.js("delete state.actual['2026-10']")
    closing = month_page(app, "2026-10").locator("#month-close")
    assert "October is still open" in txt(closing)
    tap(app, "#view [data-act='closeman']")
    app.page.fill("#closebal", "9000")
    tap(app, "#view [data-act='close-month']")
    assert app.js("state.actual['2026-10']") == 9000


# ---------- Fixed payments ----------


def test_fixed_payments(app):
    v = month_page(app)
    rows = app.js("fixedStatus(CUR).filter(FIXED_PARTS[0][1]).flatMap(g => g.rows).filter(fixedCounts)")
    arrived = sum(r["status"].startswith("✓") for r in rows)
    assert f"{arrived} of {len(rows)} are in" in txt(v.locator("#more [data-act='fixedCosts']"))
    tap(app, "#view #more [data-act='fixedCosts']")
    s = app.page.locator("#sheet")
    assert app.page.locator("#sheet-title").inner_text() == "Contracts in November"
    assert "Booked on 1 November" in txt(s) and "Expected on" in txt(s)
    assert s.locator("[data-act='expopen']").count() > 0 and s.locator("[data-act='txk']").count() >= arrived


def test_tick_off_a_fixed_payment_with_undo(app):
    month_page(app, "2026-10")
    before = app.js("state.tx.length")
    tap(app, "#view [data-act='fixedCosts']")
    button = app.page.locator("#sheet [data-act='fixedDebit']")
    n = button.count()
    assert n > 0
    button.first.click()
    app.page.wait_for_timeout(300)
    assert app.js("state.tx.length") == before + 1
    assert app.page.locator("#sheet [data-act='fixedDebit']").count() == n - 1
    tap(app, "#toast [data-act='undo']")
    assert app.js("state.tx.length") == before


# ---------- Breakdown, subscriptions, trips ----------


def test_where_your_money_goes(app):
    month_page(app)
    tap(app, "#view [data-act='breakdown']")
    s = app.page.locator("#sheet")
    total = app.js("spendIn([CUR]).reduce((a, t) => a + t.a, 0)")
    assert headline(s) == e0(app, total) and txt(s.locator(".masthead .sentence")) == "spent in November."
    tap(app, "#sheet [data-act='breakdownCat'][data-c='mo']")
    assert "Aral petrol station" in txt(s) and s.locator("[data-act='category'][data-c='mo']").count() == 1
    tap(app, "#sheet [data-act='breakdownPeriod'][data-r='y']")
    year = app.js("spendIn(periodMonths()).reduce((a, t) => a + t.a, 0)")
    assert headline(s) == e0(app, year)
    assert txt(s.locator(".masthead .sentence")) == "spent over twelve months."
    tap(app, "#sheet [data-act='category'][data-c='mo']")
    assert app.js("location.hash") == "#category/mo" and app.js("draft") is None


def test_flag_a_subscription(app):
    month_page(app)
    tap(app, "#view #more [data-act='subscriptions']")
    flag = app.page.locator("#sheet [data-act='subscription-flag']").first
    assert flag.get_attribute("aria-pressed") == "false"
    flag.click()
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet [data-act='subscription-flag']").first.get_attribute("aria-pressed") == "true"
    assert app.page.locator("#sheet-title").inner_text() == "Subscriptions"


def test_trips_only_if_there_are_any(app):
    assert month_page(app).locator("#more [data-act='showTrips']").count() == 0
    app.js("""state.trips = [{id: 'r1', name: 'Short break'}];
        state.tx.filter(t => t.d >= '2026-10-20' && t.d < '2026-10-24').forEach(t => t.trip = 'r1'); rerender()""")
    tap(app, "#view #more [data-act='showTrips']")
    tap(app, "#sheet [data-act='tripopen']")
    total = app.js("tripStats()[0].total")
    s = app.page.locator("#sheet")
    assert headline(s) == e0(app, total)
    assert txt(s.locator(".masthead .sentence")).startswith("is what Short break cost you.")
    app.page.fill("#tripname", "Autumn trip")
    tap(app, "#sheet [data-act='triprename']")
    assert app.js("state.trips[0].name") == "Autumn trip"


# ---------- Page of a category ----------


def test_ring_leads_to_the_category(app):
    month_page(app)
    tap(app, "#view .ring[data-c='rc']")
    assert app.js("location.hash") == "#category/rc"
    v = app.page.locator("#view")
    c = app.js("categoryFigures(CUR).find(c => c.id === 'rc')")
    assert txt(v.locator(".top-line .cat-name")) == "Restaurants"
    assert v.locator(".top-line [data-act='closeOverlay']").count() == 1
    assert headline(v) == e2(app, c["spent"])
    assert c["free"] == app.js("projectMonthEnd().openByCategory.rc")
    waiting = app.js("pendingEffect(CUR).cats.rc.out")
    sentence = txt(v.locator(".sentence"))
    assert sentence.startswith("in ")
    assert (
        f"{e0(app, c['free'])} left of {e0(app, c['plan'])}. {e0(app, waiting)} is still waiting for your confirmation."
    ) in sentence
    average = app.js("""mean(['2026-05','2026-06','2026-07','2026-08','2026-09','2026-10']
        .map(k => spentBy(k).rc || 0))""")
    assert f"Average {e0(app, average)}" in norm(v.locator(".chart svg").text_content())
    assert "Lieferando" in txt(v.locator("#transactions"))  # open suggestion of the category
    for act in ["plan", "cat"]:
        assert v.locator(f"[data-act='{act}']").count() == 1
    assert v.locator("[data-act='shift']").count() == 0


def test_bars_choose_the_month(app):
    app.go("category/rc")
    v = app.page.locator("#view")

    def bar_months():
        return v.locator("[data-act='catM']").evaluate_all("L => L.map(e => e.dataset.k)")

    assert bar_months() == app.js("range('2026-10', '2027-05')")
    choose_month(app, "2026-09")
    assert bar_months() == app.js("range('2026-04', '2026-11')")
    app.page.locator("#view [data-act='catM'][data-k='2026-08']").click()
    app.page.wait_for_timeout(300)
    assert app.js("state.month") == "2026-08" and app.js("location.hash") == "#category/rc"
    assert txt(v.locator("#transactions h2").first) == "August"
    app.swipe(-140)
    assert app.js("state.month") == "2026-09"


def test_future_month_shows_the_plan(app):
    app.go("category/rc")
    choose_month(app, "2027-02")
    v = app.page.locator("#view")
    assert headline(v) == e2(app, app.js("planFor('rc', '2027-02')"))
    sentence = txt(v.locator(".sentence"))
    assert sentence.startswith("planned for ") and "February 2027" in sentence


def test_over_budget_offers_reallocating(app):
    app.go("category/mo")
    v = app.page.locator("#view")
    c = app.js("categoryFigures(CUR).find(c => c.id === 'mo')")
    assert txt(v.locator(".sentence b.warn")) == f"{e0(app, c['spent'] - c['plan'])} over budget"
    assert v.locator("[data-act='shift']").count() == 1


def test_transactions_are_bundled_by_merchant(app):
    app.go("category/mo")
    v = app.page.locator("#view #transactions")
    fuel = app.js("""state.tx.filter(t => monthKey(t.d) === CUR && t.c === 'mo' && !t.k
        && t.n === 'Aral petrol station')""")
    bundle = v.locator("[data-act='catMerchant']", has_text="Aral")
    assert len(fuel) > 1 and f"{len(fuel)} transactions" in txt(bundle)
    assert e0(app, sum(t["a"] for t in fuel)) in txt(bundle)
    single_rows = v.locator("[data-act='edit']", has_text="Aral")
    assert bundle.get_attribute("aria-expanded") == "false" and single_rows.count() == 0
    bundle.click()
    assert single_rows.count() == len(fuel)
    # a single transaction opens directly
    tap(app, "#view #transactions [data-act='edit']")
    assert app.js("draft && draft.type") == "booking"


def test_unknown_category_shows_the_month_page(app):
    app.go("category/does-not-exist")
    assert app.page.locator("#view .rings").count() == 1


# ---------- Budget slider ----------


def drag_budget(app, v):
    app.js(
        """v => { const f = document.getElementById('cat-budget'); f.value = v;
            f.dispatchEvent(new Event('input', {bubbles: true})); }""",
        v,
    )
    app.page.wait_for_timeout(80)


def free_with_profile(app):
    """Free on the twelfth payday with the profile as it is now"""
    return app.js("""() => { setTimelineCache({});
        const L = buildTimeline(), T = affordDays('buy').filter(i => i > L.today),
        r = freeAt(L, T[11] ?? T[T.length - 1]); setTimelineCache(null); return r; }""")


def promised_free(view):
    return number(view.locator("#cat-outcome b.blue").inner_text().split(" ")[0])


def test_slider_previews_without_changing_anything(app):
    app.go("category/rc")
    v = app.page.locator("#view")
    profile = app.js("JSON.stringify(Store.profile())")
    current = app.js("stageFor('rc', addM(CUR, 1))")
    assert txt(v.locator("h2.pair")).startswith("Budget from December")
    assert txt(v.locator("#cat-value")) == e0(app, current)
    assert v.locator("#cat-ok").is_hidden() and v.locator(".slider .tick").count() == 1
    outcome = txt(v.locator("#cat-outcome"))
    assert "In a year this leaves" in outcome and "as recently it would be" in outcome
    node = app.js("window.budgetSlider = document.getElementById('cat-budget'), 1")
    drag_budget(app, 100)
    # only value, outcome and button are redrawn
    assert node and app.js("window.budgetSlider === document.getElementById('cat-budget')")
    assert txt(v.locator("#cat-value")) == "€100" and txt(v.locator("#cat-ok")) == "Set €100 from December"
    assert app.js("JSON.stringify(Store.profile())") == profile
    drag_budget(app, app.js("+document.getElementById('cat-budget').defaultValue"))
    assert v.locator("#cat-ok").is_hidden()


def test_applying_the_slider_keeps_its_promise(app):
    """The number named really comes out after saving; one-offs and later stages stay, Undo takes all of it back."""
    app.go("category/rc")
    app.js("""planOf('rc').stages.push({from: '2027-06', a: 170});
        planOf('rc').outliers.push({m: '2027-03', a: 500, note: 'Party'}); rerender()""")
    before = app.js("JSON.stringify(planOf('rc'))")
    drag_budget(app, 60)
    v = app.page.locator("#view")
    promised = promised_free(v)
    tap(app, "#view #cat-ok")
    assert app.js("stageFor('rc', '2026-12')") == 60 and app.js("stageFor('rc', '2027-06')") == 170
    assert app.js("planFor('rc', '2027-03')") == 500
    assert free_with_profile(app) == promised and promised_free(v) == promised
    assert txt(v.locator("#cat-value")) == "€60"
    assert "Restaurants: €60 from December 2026" in txt(app.page.locator("#toast"))
    tap(app, "#toast [data-act='undo']")
    assert app.js("JSON.stringify(planOf('rc'))") == before


def test_slider_of_a_yearly_budget(app):
    app.js("catOf('kp').yearly = true")
    app.go("category/kp")
    v = app.page.locator("#view")
    assert txt(v.locator("#cat-value")) == "€1,200"
    assert txt(v.locator("h2.pair")).startswith("Yearly budget from December")
    drag_budget(app, 600)
    tap(app, "#view #cat-ok")
    assert app.js("stageFor('kp', '2026-12')") == 50


def test_slider_when_nothing_is_free(app):
    app.js("state.reserve = 900000")
    app.go("category/rc")
    assert "the lowest balance would be" in txt(app.page.locator("#cat-outcome"))


def test_archived_category_has_no_slider(app):
    app.js("catOf('rc').archived = true")
    app.go("category/rc")
    assert app.page.locator("#view #cat-budget").count() == 0
    assert app.page.locator("#view [data-act='cat']").count() == 1


# ---------- Search ----------


def search(app, q=None):
    if app.js("location.hash") != "#search":
        month_page(app)
        tap(app, "#view [data-act='searchOpen']")
    if q is not None:
        app.page.fill("#q", q)
        app.page.wait_for_timeout(150)
    return app.page.locator("#results")


def hit_ids(results):
    return results.locator("[data-id]").evaluate_all("L => L.map(e => e.dataset.id)")


def test_search_has_the_cursor_in_the_field(app):
    search(app)
    assert app.js("document.activeElement.id") == "q"
    assert app.page.locator("#results [data-id]").count() == 20  # without input the last 20


def test_search_counts_and_sums(app):
    t = search(app, "rewe")
    amounts = app.js("state.tx.filter(t => t.n === 'Rewe' && !t.k).map(t => t.a)")
    since = app.js("monthLabel(monthKey(state.tx.filter(t => t.n === 'Rewe' && !t.k).map(t => t.d).sort()[0]))")
    assert txt(t.locator(".headline")) == e2(app, sum(amounts))
    average = e0(app, sum(amounts) / len(amounts))
    assert txt(t.locator(".sentence")) == f"{len(amounts)} times since {since}, on average {average}."
    assert t.locator("[data-act='edit']").count() == len(amounts)
    assert app.js("document.activeElement.id") == "q"  # typing keeps the field


def test_search_by_amount(app):
    app.js("""state.tx.push({id: 'b1x', d: '2026-11-01', a: 4250, c: 'lm', n: 'Test shop A'},
        {id: 'b2x', d: '2026-11-01', a: 42.5, c: 'lm', n: 'Test shop B'},
        {id: 'b3x', d: '2026-11-01', a: 142.5, c: 'lm', n: 'Test shop C'})""")
    assert hit_ids(search(app, "42,50")) == ["b2x"]
    ids = hit_ids(search(app, "42"))
    assert "b1x" in ids and "b2x" in ids and "b3x" not in ids


def test_search_also_finds_open_suggestions(app):
    row = search(app, "lieferando").locator("[data-act='verify']")
    assert row.count() == 1 and "not confirmed yet" in txt(row)


def test_search_filter_and_show_more(app):
    search(app)
    app.page.select_option("#filter-category", "lm")
    n = app.js("searchFilter(searchData()).length")
    assert n > 60
    t = app.page.locator("#results")
    assert t.locator("[data-id]").count() == 60
    tap(app, "#view [data-act='sMore']")
    assert t.locator("[data-id]").count() == min(n, 120)
    tap(app, "#view [data-act='finishSearch']")
    assert app.js("location.hash") == "#month" and app.js("state.searchText + '|' + state.searchCategory") == "|all"


# ---------- Narrow and dark ----------


def test_narrow_iphone_has_no_overflow(browser, site):
    a = open_app(
        browser, site, viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True, device_scale_factor=2
    )
    try:
        for route in ["month", "category/rc", "search"]:
            a.go(route)
            assert a.js("document.documentElement.scrollWidth") <= 360, route
        a.go("month")
        for act in ["fixedCosts", "breakdown", "savingTips", "subscriptions"]:
            tap(a, f"#view #more [data-act='{act}']")
            fits = "(() => { const s = document.querySelector('#sheet'); return s.scrollWidth <= s.clientWidth; })()"
            assert a.js(fits), act
            a.act("close")
        assert a.errors == []
    finally:
        a.page.context.close()


def save_contract(app):
    app.page.click("[data-act='vsave']")
    app.page.wait_for_timeout(300)


def test_contract_from_fixed_payments_leads_back_there(app):
    """Saving a contract opened from the fixed payments returns there, not to the item’s plan."""
    app.go("month")
    app.act("fixedCosts")
    app.act("contract", p="p_wohnen", v="v_strom")
    app.page.fill("#va", "49")
    save_contract(app)
    assert app.js("[draft.type, contractOf(itemOf('p_wohnen'), 'v_strom').a]") == ["fixedCosts", 49]
    # From an item’s plan it goes back there, from the plan page it just closes
    app.act("plan", c="p_wohnen")
    app.act("contract", p="p_wohnen", v="v_strom")
    save_contract(app)
    assert app.js("[draft.type, draft.c]") == ["plan", "p_wohnen"]
    app.js("closeSheet()")
    app.page.wait_for_timeout(300)
    app.act("contract", p="p_wohnen", v="v_strom")
    save_contract(app)
    assert app.js("draft") is None


def test_contracts_stay_in_the_month_they_were_opened_in(app):
    """A payment in January opens January, also after saving a contract; the month of the page stays."""
    app.act("fixedCosts", m="2027-01")
    title = app.page.locator("#sheet-title")
    assert title.inner_text() == "Contracts in January"
    app.page.locator("#sheet [data-act='contract'][data-v='v_strom']").click()
    app.page.wait_for_timeout(300)
    save_contract(app)
    assert title.inner_text() == "Contracts in January" and app.js("state.month === CUR")


def test_faster_than_planned_is_a_hint_without_coral(app):
    month_page(app)
    fast = app.js("""categoryFigures(CUR).filter(c => c.fast && !c.over && !c.yearly)
        .sort((a, b) => (b.proj - b.plan) - (a.proj - a.plan))""")
    assert fast
    c = fast[0]
    row = app.page.locator("#balance [data-act='category']")
    assert "Faster than planned" in txt(row)
    assert f"{c['name']} on track for {e0(app, c['proj'])} instead of {e0(app, c['plan'])}" in txt(row)
    assert row.locator(".warn").count() == 0
    month_page(app, "2026-10")
    assert app.page.locator("#balance [data-act='category']").count() == 0


def test_search_by_period_and_amount(app):
    app.js("""state.tx.push(...[['z1', '2026-11-05', 20], ['z2', '2026-09-05', 21], ['z3', '2026-02-05', 100.01],
        ['z4', '2025-06-05', 501]].map(([id, d, a]) => ({id, d, a, c: 'lm', n: 'Period shop'})))""")
    search(app, "period shop")

    def ids():
        return sorted(hit_ids(app.page.locator("#results")))

    everything = ["z1", "z2", "z3", "z4"]
    cases = (
        (
            "#filter-period",
            {"month": ["z1"], "3": ["z1", "z2"], "year": ["z1", "z2", "z3"], "lastYear": ["z4"], "": everything},
        ),
        ("#filter-amount", {"20": ["z1"], "100": ["z2"], "500": ["z3"], "over": ["z4"], "": everything}),
    )
    for field, expected in cases:
        for value, hits in expected.items():
            app.page.select_option(field, value)
            assert ids() == hits, (field, value)
    assert app.page.locator("#results svg[aria-label^='Per month'], #results [aria-label^='Per month']").count() > 0


def test_zero_has_no_minus_sign(app):
    amounts = app.js("[e0(-0.2), e2(-0.001), signed0(-0.4), signed2(0), e0(-1)]")
    assert [norm(x) for x in amounts] == ["€0", "€0.00", "€0", "€0.00", "−€1"]


@pytest.mark.parametrize("width", [360, 402])
def test_long_names_stay_on_screen(app, width):
    """Category and pot with a long name, also without spaces: everything stays on screen on pages and sheets."""
    app.page.set_viewport_size({"width": width, "height": 760})
    app.js("""(() => { catOf('rc').name = 'Restaurantvisitsanddeliveryservicesforthewholeextendedfamily';
        catOf('fh').name = 'Leisure, hobbies, clubs, courses and absolutely everything else';
        potOf('urlaub').name = 'Holiday account for the big journey overseas with everyone'; rerender(); })()""")
    outside = """sel => [...document.querySelectorAll(sel + ' *')].filter(e => { const r = e.getBoundingClientRect();
        return r.width && r.right > innerWidth + 1 && !e.closest('.scroll, svg'); })
        .map(e => e.className || e.tagName)"""
    for route in ("account", "month", "category/rc", "month/flow", "year"):
        app.go(route)
        if route != "year":
            assert app.js(outside, "#view") == [], route
        assert app.js("document.documentElement.scrollWidth <= innerWidth + 1"), route
    for opener in (
        "openBooking(state.tx.find(t => t.c === 'rc' && !t.k).id)",
        "openTransfer()",
        "openPlan('rc')",
        "openCategory('rc')",
        "openBreakdown()",
        "openShift('rc')",
    ):
        app.js(f"(() => {{ {opener}; }})()")
        app.page.wait_for_timeout(250)
        assert app.js(outside, "#sheet") == [], opener
