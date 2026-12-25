"""Savings potential: “Plan too high” as one card, savings and room in the plan kept apart, the savings rate over
12 months (the calculation).

In the demo data groceries, restaurants, health and clothing have been under plan for months, household runs too
fast, the bank says insurance costs €17 more than planned, and there are two subscriptions.
"""

import pytest

BUNDLE = "potentials().list.find(p => p.type === 'plansTooHigh')"
BUNDLE_CARD = "[data-act='potsel'][data-k='hoch']"


def txt(locator):
    return locator.inner_text().replace("\xa0", " ")


def open_potentials(app):
    """Opens the savings potential sheet from the Month page"""
    app.go("month")
    app.page.click("#view [data-act='savingTips']")
    app.page.wait_for_timeout(300)
    return app.page.locator("#sheet")


def planned_value(app, c):
    """The amount the month plan sheet shows for a category"""
    return app.js(f"parseAmount(document.querySelector(\"[data-mp][data-c='{c}']\").value)")


# ---------- 1. Bundling similar potentials ----------


def test_plans_too_high_become_one_card(app):
    r = app.js(f"""(() => {{ const L = potentials().list, b = {BUNDLE};
        return {{single: L.filter(p => p.type === 'planTooHigh').length,
            cats: b && b.categories.map(i => i.c).sort(), perYear: b && b.perYear,
            sum: b && b.categories.reduce((s, i) => s + i.perYear, 0),
            n: L.filter(p => p.type === 'plansTooHigh').length}}; }})()""")
    assert r["single"] == 0 and r["n"] == 1
    assert r["cats"] == ["gk", "lm", "rc"]  # clothing has no spending: a yearly budget is suggested instead of €0
    assert r["perYear"] == r["sum"]
    cards = open_potentials(app).locator(BUNDLE_CARD)
    assert cards.count() == 1
    t = txt(cards)
    assert "3 categories have been under plan for months" in t
    for name in ["Groceries", "Restaurants", "Health"]:
        assert name in t
    lm = app.js(f"{BUNDLE}.categories.find(i => i.c === 'lm')")
    assert lm["target"] < lm["cur"]
    assert f"€{lm['target']:,}" in t


def test_single_category_keeps_its_own_card(app):
    app.js("['lm', 'rc'].forEach(c => state.dismissed['hoch:' + c] = addM(CUR, 3))")
    r = app.js("""potentials().list.filter(p => p.type === 'planTooHigh' || p.type === 'plansTooHigh')
        .map(p => p.key)""")
    assert r == ["hoch:gk"]


def test_bundle_opens_the_month_plan_prefilled(app):
    b = app.js(f"(() => {{ const b = {BUNDLE}; return {{items: b.categories, next: addM(CUR, 1)}}; }})()")
    nxt, items = b["next"], {i["c"]: i for i in b["items"]}
    transport = app.js(f"planFor('mo', '{nxt}')")
    open_potentials(app).locator(BUNDLE_CARD).click()
    app.page.wait_for_timeout(300)
    sheet = app.page.locator("#sheet")
    assert "Plan December" in txt(sheet)
    for c, i in items.items():
        assert planned_value(app, c) == pytest.approx(i["target"])
        button = sheet.locator(f"[data-act='mpmode'][data-c='{c}']")
        assert button.get_attribute("aria-pressed") == "true" and button.inner_text().startswith("from")
    # Other categories keep their plan and stay at “only”
    assert planned_value(app, "mo") == transport
    assert sheet.locator("[data-act='mpmode'][data-c='mo']").get_attribute("aria-pressed") == "false"
    sheet.locator("[data-act='mpsave']").click()
    app.page.wait_for_timeout(300)
    lm = items["lm"]
    r = app.js(f"""({{next: planFor('lm', '{nxt}'), later: planFor('lm', addM('{nxt}', 3)), now: planFor('lm', CUR),
        stage: planOf('lm').stages.some(s => s.from === '{nxt}'),
        gone: !potentials().list.some(p => p.type === 'plansTooHigh' || p.type === 'planTooHigh'),
        planned: !!state.dismissed['plan:{nxt}']}})""")
    assert r["next"] == lm["target"] and r["later"] == lm["target"] and r["stage"] and r["gone"]
    # The task “Plan December”, due from the 25th, is not affected
    assert r["planned"] is False
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)
    assert app.js(f"planFor('lm', '{nxt}')") == lm["cur"]


def test_row_reset_in_the_bundle_rests_for_three_months(app):
    """Setting a suggested row back to the old plan means keeping it: the hint rests as after “Leave it”."""
    b = app.js(f"(() => {{ const b = {BUNDLE}; return b.categories.find(i => i.c === 'rc'); }})()")
    app.act("potsel", k="hoch")
    app.page.fill("[data-mp][data-c='rc']", str(b["cur"]))
    app.page.locator("#sheet [data-act='mpsave']").click()
    app.page.wait_for_timeout(300)
    assert app.js("planFor('rc', addM(CUR, 1))") == b["cur"]
    listed = "potentials().list.some(p => p.key === 'hoch:rc' || (p.categories || []).some(i => i.c === 'rc'))"
    assert app.js(listed) is False


def test_month_plan_without_prefill_is_unchanged(app):
    app.act("monthplan", m=app.js("addM(CUR, 1)"))
    assert app.page.locator("#sheet [data-act='mpmode'][aria-pressed='true']").count() == 0
    assert planned_value(app, "lm") == app.js("planFor('lm', addM(CUR, 1))")


# ---------- 2. Savings potential and room in the plan ----------


def kinds(app):
    return app.js("Object.fromEntries(potentials().list.map(p => [p.key, p.kind]))")


def test_potentials_have_a_kind(app):
    k = kinds(app)
    assert k["hoch"] == "slack"  # planned higher than spent: saves no money
    assert k["schnell:hd"] == "savings"  # spending less is real money
    assert k["nachziehen:p_vers"] == "savings"  # a contract got dearer
    assert k["abos"] == "savings"  # cancelling
    assert k["puffer"] == "" and k["reserve"] == ""


def test_totals_are_separate(app):
    r = app.js("""(() => { const P = potentials();
        const sum = kind => P.list.filter(p => p.kind === kind).reduce((a, p) => a + p.sum, 0);
        return {savings: P.savings, slack: P.slack, savingsSum: sum('savings'), slackSum: sum('slack'),
            subscriptions: P.list.find(p => p.key === 'abos').sum, total: P.total}; })()""")
    assert r["savings"] == r["savingsSum"] and r["slack"] == r["slackSum"]
    assert r["savings"] > 0 and r["slack"] > 0
    assert r["subscriptions"] == 0  # none marked to cancel
    assert r["total"] is None


def test_flagged_subscriptions_count_as_savings(app):
    before = app.js("potentials().savings")
    yearly = app.js("""(() => { const a = subscriptionList()[0]; state.subscriptionFlags[a.m] = true;
        return a.monthly * 12; })()""")
    # rounded to €10 like the card
    assert app.js("potentials().savings") == pytest.approx(before + app.js(f"roundTo10({yearly})"))


def test_higher_income_than_planned_is_room(app):
    # The money already arrives, the plan only gets more honest
    app.js("state.tx.filter(t => t.p === 'p_gehalt' && t.d < `${CUR}-01`).forEach(t => t.a = 3530)")
    assert kinds(app)["nachziehen:p_gehalt"] == "slack"


def test_less_income_than_planned_counts_nowhere(app):
    app.js("state.tx.filter(t => t.p === 'p_gehalt' && t.d < `${CUR}-01`).forEach(t => t.a = 3400)")
    assert kinds(app)["nachziehen:p_gehalt"] == ""


def test_sheet_shows_both_totals(app):
    t = txt(open_potentials(app))
    assert "free up" not in t
    P = app.js("potentials()")
    assert "Savings potential" in t and "Room in the plan" in t
    for v in (P["savings"], P["slack"]):
        assert app.js(f"e0(roundTo100({v}))").replace("\xa0", " ") in t
    assert "saves no money" in t


# ---------- 3. Savings rate (calculation) ----------


def saving_months(app):
    return app.js("""range(addM(CUR, -11), CUR).filter(k => (k === CUR || followsBank(k)) && model(k).income > 0)
        .map(k => ({k, q: model(k).save / model(k).income, plan: k === CUR}))""")


def test_savings_rate_months_and_average(app):
    months, r = saving_months(app), app.js("savingsRate()")
    # June, July, August and October by the bank, November by plan; May (the start) and September (no item
    # bookings) are missing
    assert [m["k"] for m in months] == ["2026-06", "2026-07", "2026-08", "2026-10", "2026-11"]
    assert [x["k"] for x in r["rows"]] == [m["k"] for m in months]
    for x, m in zip(r["rows"], months, strict=True):
        assert x["rate"] == pytest.approx(m["q"], abs=1e-6) and x["plan"] == m["plan"]
    # The average covers only the months by the bank
    average = app.js("""(() => { const ks = range(addM(CUR, -11), addM(CUR, -1))
            .filter(k => followsBank(k) && model(k).income > 0);
        return ks.reduce((s, k) => s + model(k).save, 0) / ks.reduce((s, k) => s + model(k).income, 0); })()""")
    assert r["n"] == 4 and r["avg"] == pytest.approx(average)


def test_savings_rate_without_closed_months(app):
    # Only the current month (by plan): no average
    app.js("state.tx = state.tx.filter(t => !t.p || monthKey(t.d) === CUR)")
    r = app.js("savingsRate()")
    assert len(r["rows"]) == 1 and r["rows"][0]["plan"] and r["avg"] is None


def test_bundle_keeps_a_one_off_in_the_next_month(app):
    # The comparison is with the stage, and saving keeps the one-off
    nm = app.js("addM(CUR, 1)")
    app.js(f"""planOf('rc').outliers = planOf('rc').outliers.filter(o => o.m !== '{nm}')
        .concat({{m: '{nm}', a: 400, note: 'Party'}})""")
    P = app.js("""(() => { const p = potentials().list.find(
            x => x.type === 'plansTooHigh' || (x.type === 'planTooHigh' && x.cat === 'rc'));
        return p && (p.categories ? p.categories.find(i => i.c === 'rc') : p); })()""")
    if P:
        assert P["cur"] == app.js(f"stageFor('rc', '{nm}')")
    app.js("openTooHighPlan(); saveMonthPlan()")
    assert app.js(f"planOf('rc').outliers.some(o => o.m === '{nm}' && o.a === 400)")
