"""Reserve and emergency fund, with invented data on 12 November 2026."""

from helpers import e0, norm, text


def test_suggestion_covers_a_month_and_the_emergency_fund_comes_on_top(app):
    s = app.js("suggestReserve()")
    # Reserve: one month of fixed costs plus variable budget, rounded up to €500
    assert s["total"] % 500 == 0 and s["fixed"] + s["variable"] <= s["total"] < s["fixed"] + s["variable"] + 500
    assert s["peak"]["v"] >= s["fixed"] + s["variable"] - 1
    # Emergency fund: three months of basic needs, separate from the reserve
    assert s["months"] == 3 and s["emergencyTarget"] % 500 == 0 and s["emergencyTarget"] >= 3 * s["basic"]
    app.act("reserve")
    t = text(app, "#sheet")
    assert "a month without salary" in t and f"Suggestion {e0(app, s['total'])}" in t and "Emergency fund" in t
    app.page.click("#sheet [data-act='add-emergency-pot']")
    app.page.wait_for_timeout(300)
    assert app.js("emergencyPot() && emergencyPot().nw") is True
    assert f"short by {e0(app, s['emergencyTarget'])}" in text(app, "#sheet")
    assert app.page.locator("#sheet [data-act='add-emergency-pot']").count() == 0
    app.page.click("#sheet [data-act='ressuggest']")
    app.page.wait_for_timeout(300)
    assert app.js("state.reserve") == s["total"]


def test_reserve_can_be_entered_by_hand(app):
    app.act("reserve")
    app.page.fill("#resv", "3,200")
    app.page.click("#sheet [data-act='ressave']")
    app.page.wait_for_timeout(300)
    assert app.js("[state.reserve, draft]") == [3200, None]


def test_migration_drops_the_old_calculator_inputs(app):
    """The scenario calculator and the outlook are gone, including their profile entries"""
    profile = app.js("Store.profile()")
    assert "scen" not in profile and "ausblick" not in profile
    assert app.js("migrateProfile({schema: 3, ausblick: {geburt: 1990}, cats: []})") == {"schema": 5, "cats": []}


def move_slider(app, value):
    app.js(
        """v => { const r = document.getElementById('reserve-slider'); r.value = v;
            r.dispatchEvent(new Event('input', {bubbles: true})); }""",
        value,
    )


def first_free(app):
    """Like the card on Account: today, otherwise the first payday with something free."""
    return app.js("""(() => { const x = freeSeries(buildTimeline()).find(x => x.v > 0); return x ? [x.d, x.v] : null;
        })()""")


def test_slider_shows_the_effect_and_keeps_its_promise(app):
    app.go("settings")
    r = app.page.locator("#reserve-slider")
    assert [r.get_attribute(a) for a in ("min", "max", "step", "value")] == ["0", "10000", "100", "5000"]
    assert app.page.locator("#view [data-act='reserveSlider']").count() == 0
    assert "With €5,000 in reserve" in text(app, "#set-outcome")
    move_slider(app, 1000)
    assert text(app, "#view h1") == "€1,000"
    assert app.js("state.reserve") == 5000  # only previewed
    outcome = text(app, "#set-outcome")
    button = app.page.locator("#view [data-act='reserveSlider']")
    assert "With €1,000 in reserve" in outcome and norm(button.inner_text()) == "Set reserve to €1,000"
    promised = text(app, "#set-outcome b.blue")
    button.click()
    app.page.wait_for_timeout(300)
    assert app.js("state.reserve") == 1000
    _, v = first_free(app)
    assert promised == f"{e0(app, v)} would be free"
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)
    assert app.js("state.reserve") == 5000 and text(app, "#view h1") == "€5,000"


def test_slider_above_its_range_and_without_free_money(app):
    app.js("state.reserve = 12500")
    app.go("settings")
    assert int(app.page.locator("#reserve-slider").get_attribute("max")) >= 12500
    app.js("state.reserve = 5000; rerender()")
    move_slider(app, 10000)
    app.js("""state.tx.push({id: 'huge', d: TODAY, a: 60000, c: 'lm', n: 'Test shop', s: 'bank'}); state.bals = [];
        state.sync = null; rerender()""")
    move_slider(app, 9000)
    assert "nothing would be free" in text(app, "#set-outcome")
