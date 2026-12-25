"""Account page: the balance, the balance line, what is free, what needs doing and what is coming up.
Invented demo data on 12 November 2026."""

import pytest
from conftest import open_app
from helpers import RECURRING_JS, e0, norm, text

H1, SENTENCE = "#account-head h1", "#account-head .sentence"


def tap_chart(app, fraction, y=100):
    """Taps the chart at the given fraction (0 to 1) of its width."""
    b = app.page.locator("#view .finger").bounding_box()
    app.page.mouse.click(b["x"] + b["width"] * fraction, b["y"] + min(y, b["height"] - 5))
    app.page.wait_for_timeout(100)


# ---------- Balance and one sentence ----------


def headline(app):
    return text(app, H1).replace("\n", " ")


def test_top_shows_the_balance_and_how_long_it_lasts(app):
    assert headline(app) == norm(app.js("e2(buildTimeline().balances[buildTimeline().today])"))
    assert text(app, SENTENCE) == "Lasts until your salary on 28 November."
    assert text(app, "#view > .top-line .place") == "Current account"
    assert app.page.locator("#view > .top-line [data-act='searchOpen']").count() == 1
    assert app.page.locator("#view > .top-line a[href='#settings']").count() == 1


def test_card_names_the_free_money_like_can_i_afford_it(app):
    free = app.js("freeSeries(buildTimeline())")
    t = text(app, "#free-at .info-card .t1")
    j = next(i for i, f in enumerate(free) if f["v"] >= 10)
    assert j == 0 and t == f"{e0(app, free[0]['v'])} is free"
    month = app.js("d => monthLabel(monthKey(d))", free[-1]["d"])
    assert text(app, "#free-at .info-card .t2") == norm(f"At the end of {month}, it’s {e0(app, free[-1]['v'])}")
    assert app.page.locator("#free-at .info-card svg rect").count() == len(free)
    app.act("canAfford")
    label = norm(app.page.get_attribute("[data-act='affordWhen']", "aria-label"))
    assert label == f"Today, {e0(app, free[0]['v'])} free, works"


def test_card_names_the_day_if_money_is_only_free_later(app):
    app.js("(() => { const L = buildTimeline(); state.sync.balances.Giro -= freeAt(L, L.today); rerender(); })()")
    free = app.js("freeSeries(buildTimeline())")
    j = next((i for i, f in enumerate(free) if f["v"] >= 10), -1)
    t = text(app, "#free-at .info-card .t1")
    if j > 0:
        day = app.js("d => formatLongDay(d)", free[j]["d"])
        assert t == norm(f"From {day}, {e0(app, free[j]['v'])} is free")
    else:
        assert t.startswith("Nothing is free right now") or "short by" in t


def test_red_ahead_is_the_statement_and_names_the_reason(app):
    app.js("state.plans.ak.outliers = [{m: '2027-03', a: 40000, note: 'Kitchen'}]; rerender()")
    e = app.js("""(() => { const L = buildTimeline(), e = tightSpot(L);
        return {k: e.k, minus: e.minus, shortfall: -L.balances[e.lowestDay], day: formatLongDay(L.days[e.lowestDay])};
        })()""")
    assert e["minus"]
    assert text(app, SENTENCE) == norm(f"In {app.js('k => monthLabel(k)', e['k'])} your account goes into the red.")
    warning = text(app, "#free-at .info-card.warn .t1")
    assert warning == f"On {norm(e['day'])} you’re short by {e0(app, e['shortfall'])}"
    # The chart shows the year straight away, the reason is below the card
    assert app.page.locator("[data-act='timeSpan'][aria-pressed='true']").inner_text() == "1 year"
    assert "Purchases in March" in norm(app.page.locator("#free-at .row").first.inner_text())


def test_extra_repayment_this_month_leads_to_the_loan(app):
    app.js("""state.loans[0].bal = 40000; state.loans[0].til = 200; state.loans[0].extras = [{m: CUR, a: 12000}];
        rerender()""")
    first = app.page.locator("#free-at .row").first
    t = norm(first.inner_text())
    assert "Extra repayment of €12,000 in November" in t and "More than you have right now." in t
    assert first.get_attribute("data-act") == "loan" and "Debt" not in t
    first.click()
    app.page.wait_for_timeout(300)
    assert app.js("[draft.type, draft.id]") == ["loan", "l_auto"]


def test_close_to_the_reserve_there_is_no_warning_row(app):
    """No single reason and no red: the card is enough."""
    app.js("state.reserve = 30000; rerender()")
    assert app.js("(() => { const e = tightSpot(buildTimeline()); return !!e && !e.minus; })()")
    assert "Short by" not in text(app, "#view") and "to reach the reserve" not in text(app, "#view")
    assert text(app, "#free-at .info-card .t1") == "Nothing is free right now"


def test_card_opens_can_i_afford_it(app):
    app.page.click("#free-at [data-act='canAfford']")
    app.page.wait_for_timeout(300)
    assert app.js("draft.type") == "canAfford"


def test_account_in_the_red(app):
    app.js("state.sync.balances.Giro = -120; rerender()")
    assert headline(app) == norm(app.js("e2(-120)"))
    assert app.page.locator(f"{H1} .warn").count() == 1
    assert "by plan, your account is back in the black" in text(app, SENTENCE)


# ---------- Chart and finger ----------


def test_choose_the_range(app):
    assert [norm(t) for t in app.page.locator(".choice button").all_inner_texts()] == ["5 weeks", "3 months", "1 year"]
    assert "Coming up" in text(app, "#account-upcoming")
    app.page.click("[data-act='timeSpan'][data-n='12']")
    assert app.page.locator("[data-act='timeSpan'][aria-pressed='true']").get_attribute("data-n") == "12"
    # Over a year the list goes by month, with the large payments only
    assert "ends at" in text(app, "#account-upcoming .right-link, #account-upcoming h2 small")
    amounts = app.js("""[...document.querySelectorAll('#account-upcoming .row .amt')]
        .map(a => parseAmount(a.firstChild.textContent.replace(/[−+€\\s]/g, '')))""")
    assert amounts and all(abs(v) >= 250 for v in amounts)


def test_select_a_day_in_the_chart_and_go_back(app):
    tap_chart(app, 0.75)
    i = app.js("state.day")
    a, b = app.js("[accountChart.from, accountChart.to]")
    assert i == pytest.approx(a + 0.75 * (b - a), abs=1)
    assert headline(app) == e0(app, "buildTimeline().balances[state.day]")
    day = app.js("""(() => { const d = accountChart.timeline.days[state.day];
        return `${WEEKDAYS[dParse(d).getDay()]}, ${formatLongDay(d)}`; })()""")
    assert text(app, "#view > .top-line .place") == norm(day)
    assert app.page.locator("#crosshair").get_attribute("visibility") == "visible"
    value_text = app.page.locator(".finger").get_attribute("aria-valuetext")
    assert value_text.startswith(app.js("dLong(accountChart.timeline.days[state.day])"))
    app.page.click("[data-act='dayToday']")
    assert app.js("state.day") is None and text(app, "#view > .top-line .place") == "Current account"
    assert app.page.locator("#crosshair").get_attribute("visibility") == "hidden"


def test_dragging_selects_a_day_and_scrolling_does_not(app):
    b = app.page.locator("#view .finger").bounding_box()
    x, y, m = b["x"] + b["width"] * 0.3, b["y"] + 90, app.page.mouse
    m.move(x, y)
    m.down()
    m.move(x + 60, y, steps=6)
    m.up()
    assert app.js("state.day") is not None
    app.page.click("[data-act='dayToday']")
    # A vertical swipe to scroll selects nothing: the browser then cancels the pointer
    app.js("""(() => { const f = document.querySelector('.finger'),
        o = {bubbles: true, clientX: 200, clientY: 300, pointerId: 7};
        f.dispatchEvent(new PointerEvent('pointerdown', o));
        f.dispatchEvent(new PointerEvent('pointermove', {...o, clientY: 330}));
        f.dispatchEvent(new PointerEvent('pointercancel', o)); })()""")
    assert app.js("state.day") is None


def test_header_does_not_jump_while_dragging(app):
    before = app.page.locator(".chart").first.bounding_box()["y"]
    for q in (0.05, 0.4, 0.6, 0.95):
        tap_chart(app, q)
        assert app.page.locator(".chart").first.bounding_box()["y"] >= before - 0.5
        before = app.page.locator(".chart").first.bounding_box()["y"]


def test_past_day_shows_its_transactions(app):
    i = app.js("""(() => { const L = buildTimeline();
        return L.days.findIndex(d => d < TODAY && d >= L.days[accountChart.from]
        && state.tx.some(t => t.d === d && !t.k && !t.of)); })()""")
    app.js("i => moveFinger(i)", i)
    day = app.js("accountChart.timeline.days[state.day]")
    assert "Transactions on" in text(app, "#account-upcoming")
    rows = app.js("d => state.tx.filter(t => t.d === d && !t.of && t.k !== 'ign').length", day)
    assert app.page.locator("#account-upcoming .row").count() == rows


def test_arrow_keys_select_the_day(app):
    app.page.focus(".finger")
    app.page.keyboard.press("ArrowRight")
    h = app.js("accountChart.timeline.today")
    assert app.js("state.day") == h
    app.page.keyboard.press("ArrowRight")
    assert app.js("state.day") == h + 1


# ---------- Coming up ----------


def upcoming_titles(app):
    return app.page.locator("#account-upcoming .row .t1").all_inner_texts()


def test_coming_up_shows_three_rows_and_more_on_request(app):
    expected = app.js("""(() => { const L = buildTimeline();
        return paymentGroups(L, L.today + 1, L.monthEnds[TIMELINE_MONTHS]).slice(0, 15)
            .map(g => g.z.length === 1 ? g.z[0].name : null); })()""")
    assert len(upcoming_titles(app)) == 3
    shown = zip(upcoming_titles(app), expected, strict=False)
    assert [n for n, x in shown if x] == [x for x in expected[:3] if x]
    assert "after that" not in text(app, "#account-upcoming")
    app.page.click("#account-upcoming [data-act='upcomingMore']")
    assert len(upcoming_titles(app)) == 15
    app.page.click("#account-upcoming [data-act='upcomingMore']")
    assert len(upcoming_titles(app)) == 3
    assert app.page.locator("#account-upcoming [data-act='vmnew']").count() == 1
    month_end = text(app, "#account-upcoming h2 [data-act='realinfo']")
    assert month_end == f"End of November {e0(app, 'accountEnd()')}"


def test_payments_lead_to_where_they_are_changed(app):
    app.js("state.upcoming.push({id: 'v1', a: 80, d: '2026-11-13', c: 'ak', n: 'Shelf'}); rerender()")
    app.page.click("#account-upcoming [data-act='vmopen'][data-id='v1']")
    app.page.wait_for_timeout(300)
    assert "Shelf" in app.js("document.getElementById('vmn').value")
    app.act("close")
    app.page.click("#account-upcoming [data-act='upcomingMore']")
    assert app.page.locator("#account-upcoming [data-act='expopen']").count() > 0


# ---------- To do and what stands out ----------

ANOMALY_ROWS = "#stands-out .row"
ANOMALY_COUNT = "ANOM.size + (recurring()[0] ? 1 : 0)"


def anomaly_rows(app):
    return app.js(
        "s => [...document.querySelectorAll(s)].map(e => ({act: e.dataset.act, t: e.textContent}))", ANOMALY_ROWS
    )


def test_stands_out_shows_at_most_two_entries(app):
    total = app.js(ANOMALY_COUNT)
    assert total > 2
    items = anomaly_rows(app)
    assert len(items) == 2
    more = app.page.locator("#view [data-act='more-anomalies']")
    assert more.count() == 1 and more.inner_text().strip() == f"{total - 2} more"
    more.click()
    app.page.wait_for_timeout(200)
    all_rows = anomaly_rows(app)
    assert len(all_rows) == total and all_rows[:2] == items
    assert "Show less" in app.page.locator("#view [data-act='more-anomalies']").inner_text()
    # Kept in state only, not in the profile
    assert "showAll" not in app.js("JSON.stringify(Store.profile())")


def test_unusual_transactions_come_before_the_contract_suggestion(app):
    app.js(RECURRING_JS)
    app.js("state.showAllAnomalies = true; rerender()")
    kinds = [{"edit": 0, "wkopen": 1}[i["act"]] for i in anomaly_rows(app)]
    assert kinds == sorted(kinds) and set(kinds) == {0, 1}


def test_without_anomalies_the_section_is_missing(app):
    app.js("ANOM.forEach((a, id) => state.anomOk[id] = true); rerender()")
    assert len(anomaly_rows(app)) == app.js(ANOMALY_COUNT) <= 2
    assert app.page.locator("#view [data-act='more-anomalies']").count() == 0


def test_to_do_shows_at_most_three_with_icons(app):
    n = app.js("tasks().length")
    assert n > 3
    rows = app.page.locator("#todos .row")
    assert rows.count() == 3 and app.page.locator("#todos .row .sym").count() == 3
    app.page.click("#todos [data-act='todosMore']")
    assert rows.count() == n and app.page.locator("#todos .row .sym").count() == n


def test_recent_includes_forward_dated_transactions(app):
    """On Fridays the bank already books some on Monday: they are on top with their day, later ones are not."""
    app.js("""state.tx.push({id: 'soon', d: addD(TODAY, 2), a: 12, c: 'lm', n: 'Test shop', s: 'bank'},
        {id: 'later', d: addD(TODAY, 20), a: 12, c: 'lm', n: 'Test shop later', s: 'bank'}); rerender()""")
    assert app.page.locator("#recent h2 span").first.inner_text() == app.js("dLong(addD(TODAY, 2))")
    assert app.page.locator("#recent [data-id='soon']").count() == 1
    assert app.page.locator("#recent [data-id='later']").count() == 0


def test_recent_shows_days_and_leads_to_search(app):
    days = app.js("""[...new Set(state.tx.filter(t => isVisible(t) && !t.of && t.d <= TODAY).map(t => t.d))]
        .sort().reverse().slice(0, 7)""")
    heads = app.page.locator("#recent h2 span").all_inner_texts()
    assert len(heads) == len(days) == 7 and heads[0] == "Today"
    app.page.click("#recent [data-act='searchOpen']")
    app.page.wait_for_timeout(300)
    assert app.js("location.hash") == "#search"


# ---------- Monthly review: on Account until 7 days after the month ends ----------


def write_review(app, at):
    app.js(f"""(() => {{ const m = lastClosed();
        state.reviews[m] = {{text: 'Test review'{", at: '" + at + "'" if at else ""}}};
        delete state.dismissed['rv:' + m]; rerender(); }})()""")


def test_review_disappears_after_seven_days(app):
    # October is closed, the review written on 1 November: on 12 November no longer on Account
    assert app.js("lastClosed()") == "2026-10"
    write_review(app, "2026-11-01")
    assert "Test review" not in text(app, "#view")
    assert app.page.locator("[data-act='rvhide']").count() == 0
    write_review(app, None)  # without a date the days count from the end of the month
    assert "Test review" not in text(app, "#view")


def test_review_of_a_late_close_still_gets_seven_days(app):
    write_review(app, "2026-11-05")
    assert "Test review" in text(app, "#view")
    app.page.click("[data-act='rvhide']")
    app.page.wait_for_timeout(200)
    assert "Test review" not in text(app, "#view")
    write_review(app, "2026-11-04")
    assert "Test review" not in text(app, "#view")


# ---------- Rest of the page ----------


def test_bank_balance_from_the_previous_month(app):
    # No projection then, but the sheet still shows the balance
    app.js("state.sync.at = Math.floor(new Date(2026, 9, 31, 20, 0) / 1000); rerender()")
    assert app.js("projectMonthEnd()") is None and app.js("!!bankNow()")
    app.page.click("#account-upcoming h2 [data-act='realinfo']")
    app.page.wait_for_timeout(300)
    s = text(app, "#sheet")
    assert "Balance according to the bank" in s and "first bank sync in November" in s


def test_nothing_sticks_out_of_the_screen(browser, site):
    a = open_app(
        browser, site, viewport={"width": 360, "height": 740}, device_scale_factor=2, is_mobile=True, has_touch=True
    )
    for route in ("account", "wealth"):
        a.go(route)
        for n in ("1", "12"):
            if route == "account":
                a.page.click(f"[data-act='timeSpan'][data-n='{n}']")
            assert a.js("document.documentElement.scrollWidth") <= 360
            assert a.js("""[...document.querySelectorAll('#view .chart svg text')]
                .every(t => { const b = t.getBBox(); return b.x >= -1 && b.x + b.width <= 361; })""")
    assert a.errors == []
    a.page.context.close()
