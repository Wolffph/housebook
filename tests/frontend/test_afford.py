"""The “Can I afford it?” sheet: pick an amount, see from when it works, add it to the plan. Invented demo data on
12 November 2026. The calculation itself is checked in test_timeline.py."""

import pytest
from helpers import e0, norm, text

SHEET = "#sheet"


@pytest.fixture
def afford(app):
    app.page.click("#view [data-act='canAfford']")
    app.page.wait_for_timeout(300)
    return app


def set_amount(app, a):
    app.page.fill("#afford-amount", str(a))
    app.page.wait_for_timeout(100)


def set_type(app, v):
    """Once and monthly are chosen in the sheet, repaying is opened from the loans."""
    if v == "repay":
        app.js("openAfford('repay')")
    else:
        app.page.click(f"[data-act='affordType'][data-v='{v}']")
    app.page.wait_for_timeout(100)


def verdict(app):
    return text(app, "#afford-result h1")


def pick_month(app, month):
    """Taps the bar of the payday in that month."""
    app.js(
        """m => [...document.querySelectorAll('[data-act=affordWhen]')]
            .find(b => monthKey(draft.G.before.days[+b.dataset.v]) === m).click()""",
        month,
    )


def stored_profile(app):
    return app.js("JSON.stringify(Store.profile())")


def button_text(app):
    return norm(app.page.locator("#afford-ok").inner_text())


def confirm_plan(app):
    app.page.click("#afford-ok")
    app.page.wait_for_timeout(300)


def bar_labels(app):
    return [
        norm(x)
        for x in app.js(
            """[...document.querySelectorAll('[data-act=affordWhen]')]
                .map(b => b.getAttribute('aria-label').split(',')[0])"""
        )
    ]


def test_starts_with_buying(afford):
    types = "[...document.querySelectorAll('[data-act=affordType]')].map(b => b.dataset.v)"
    assert afford.js(types) == ["buy", "monthly"]
    assert afford.js("[draft.entryType, draft.a]") == ["buy", 500]
    assert afford.page.input_value("#afford-name") == ""
    assert afford.page.get_attribute("#afford-name", "maxlength") == "40"
    assert afford.page.get_attribute("#afford-name", "placeholder") == "What? e.g. sofa"
    assert afford.page.locator(f"{SHEET} .chart svg").count() == 1
    # Trying things out changes nothing in the plan, and no keyboard pops up on opening
    assert afford.js("document.activeElement.tagName") != "INPUT"


def test_repaying_suggests_what_is_free_on_the_next_payday(afford):
    free = afford.js("(() => { const L = buildTimeline(); return freeAt(L, L.paydays.find(i => i > L.today)); })()")
    set_type(afford, "repay")
    s = text(afford, SHEET)
    assert afford.js("draft.a") == min(free, 6400)
    assert "Yes, " in s and "Saves" in s and "Car loan" in s
    assert afford.page.locator("#afford-name").count() == 0


def test_typing_keeps_field_and_cursor(afford):
    afford.page.click("#afford-name")
    afford.page.keyboard.type("Sofa")
    afford.page.click("#afford-amount")
    afford.js("(() => { window.__field = document.getElementById('afford-amount'); })()")
    afford.page.fill("#afford-amount", "1200")
    assert afford.js("document.activeElement === window.__field && window.__field.isConnected")
    assert afford.js("[draft.a, draft.n]") == [1200, "Sofa"]


def test_bars_show_the_numbers_of_the_card(afford):
    values = afford.js("[...document.querySelectorAll('#afford-chart text.z')].map(t => t.textContent)")
    assert values[:7] == afford.js("freeSeries(buildTimeline()).map(f => formatWhole(f.v))")
    b = afford.page.locator("[data-act='affordWhen']").nth(2)
    value = b.get_attribute("data-v")
    assert b.get_attribute("aria-pressed") == "false"
    b.click()
    assert afford.js("[String(draft.i), document.activeElement.dataset.v]") == [value, value]
    assert afford.page.locator("[data-act='affordWhen']").nth(2).get_attribute("aria-pressed") == "true"
    afford.page.locator("[data-act='affordWhen']").nth(2).click()
    assert afford.js("draft.i") is None


def test_name_survives_redrawing(afford):
    afford.page.fill("#afford-name", "Sofa")
    set_type(afford, "monthly")
    assert afford.page.locator("#afford-name").count() == 0
    set_type(afford, "buy")
    assert afford.page.input_value("#afford-name") == "Sofa"


def test_purchase_name_shows_in_line_list_and_message(afford):
    afford.page.fill("#afford-name", "<b>Sofa</b>")
    set_amount(afford, 700)
    m = afford.js("monthKey(draft.G.before.days[draft.destination.i])")
    confirm_plan(afford)
    assert afford.js("m => planOf('ak').outliers.find(o => o.m === m).purchases[0].n", m) == "<b>Sofa</b>"
    assert text(afford, "#toast").startswith("<b>Sofa</b> added to plan")
    names = """(() => { const L = buildTimeline(); return L.days.flatMap((d, i) => L.paymentsOn(i).map(z => z.name));
        })()"""
    assert "<b>Sofa</b>" in afford.js(names)
    # Account then shows the month of the purchase, and the sentence on top names it
    assert "<b>Sofa</b>" in text(afford, "#account-upcoming")
    assert text(afford, "#account-head .sentence").startswith("After <b>Sofa</b> in ")
    assert afford.page.locator("#view b", has_text="Sofa").count() == 0


def test_later_repayment_is_noted_as_upcoming(afford):
    set_type(afford, "repay")
    set_amount(afford, 500)
    pick_month(afford, "2027-05")
    assert button_text(afford) == "For 28 May – add as upcoming"
    line = afford.js("[...buildTimeline().balances]")
    confirm_plan(afford)
    assert text(afford, "#toast").startswith("€500 extra repayment in May noted")
    assert afford.js("state.loans[0].extras") == [{"m": "2027-05", "a": 500}]
    # Voluntary: until May arrives the line does not change
    assert afford.js("[...buildTimeline().balances]") == pytest.approx(line, nan_ok=True)


def test_trying_out_saves_nothing(afford):
    before = stored_profile(afford)
    for v in ("buy", "monthly", "repay"):
        set_type(afford, v)
        set_amount(afford, 900)
        afford.page.locator("[data-act='affordWhen']").nth(3).click()
    assert stored_profile(afford) == before


def test_add_repayment_to_plan_and_undo(afford):
    set_type(afford, "repay")
    set_amount(afford, "1,000")
    assert afford.js("draft.a") == 1000
    m, pieces = afford.js("[monthKey(draft.G.before.days[draft.G.i]), draft.G.pieces]")
    confirm_plan(afford)
    extras = "state.loans[0].extras.map(x => [x.m, x.a])"
    assert afford.js(extras) == [[m, 1000]] and len(pieces) == 1
    # Once more in the same month: one entry, added up
    afford.act("canAfford")
    set_type(afford, "repay")
    set_amount(afford, 200)
    pick_month(afford, m)
    if afford.js("draft.G.ok"):
        confirm_plan(afford)
        assert afford.js(extras) == [[m, 1200]]
    afford.page.click("#toast [data-act='undo']")
    afford.page.wait_for_timeout(300)
    assert sum(x["a"] for x in afford.js("state.loans[0].extras")) in (0, 1000)


def test_purchase_becomes_a_one_off_with_a_note(afford):
    set_type(afford, "buy")
    set_amount(afford, 700)
    # The budget is already slightly overspent: the purchase goes on top of what was spent
    m, day, a = afford.js("""(() => { const d = draft.G.before.days[draft.destination.i], m = monthKey(d);
        return [m, +d.slice(8), Math.max(planFor('ak', m), spentBy(m, true).ak)]; })()""")
    confirm_plan(afford)
    one_off = afford.js("m => state.plans.ak.outliers.find(o => o.m === m)", m)
    assert one_off["a"] == pytest.approx(a + 700) and one_off["note"] == "Planned purchase"
    assert one_off["purchases"] == [{"d": day, "a": 700}]
    assert "added to plan" in text(afford, "#toast")


def test_monthly_cost_becomes_a_stage(afford):
    set_type(afford, "monthly")
    set_amount(afford, 40)
    afford.page.select_option("#afford-category", "rc")
    m, a = afford.js("""(() => { const m = monthKey(draft.G.before.days[draft.destination.i]);
        return [m, planFor('rc', m)]; })()""")
    confirm_plan(afford)
    assert afford.js("m => planFor('rc', m)", m) == a + 40
    assert afford.js("m => planFor('rc', addM(m, 6))", m) == a + 40
    assert afford.js("m => planFor('rc', addM(m, -1))", m) == a


def test_paid_from_a_pot(afford):
    set_type(afford, "buy")
    balance = afford.js("potBal('urlaub')")
    set_amount(afford, int(balance) - 10)
    afford.page.select_option("#afford-pot", "urlaub")
    s = text(afford, "#afford-result")
    assert "covers it" in s and "Nothing changes in the current account" in s
    assert not afford.page.locator("#afford-ok").is_visible()
    # If the pot is not enough, only the rest counts for the current account
    set_amount(afford, int(balance) + 300)
    assert afford.js("draft.G.fromAccount") == pytest.approx(int(balance) + 300 - balance)
    assert f"{e0(afford, balance)} will come from Holiday account" in text(afford, "#afford-result")


def test_too_much_names_the_maximum_and_offers_it(afford):
    set_type(afford, "buy")
    set_amount(afford, 90000)
    assert verdict(afford) == "No, not that much"
    assert "in the next 12 months" in text(afford, "#afford-result")
    most = afford.js("draft.G.atMost.a")
    assert button_text(afford) == f"{e0(afford, most)} – add to plan"
    assert most < 90000


def test_nothing_possible_names_this_months_extra_repayment(app):
    app.js("""state.loans[0].bal = 40000; state.loans[0].til = 200; state.loans[0].extras = [{m: CUR, a: 12000}];
        rerender()""")
    app.act("canAfford")
    set_amount(app, 300)
    s = text(app, "#afford-result")
    assert "No, not right now" in s and "the planned extra repayments" in s
    assert not app.page.locator("#afford-ok").is_visible()


def test_buttons_and_field_stay_in_step(afford):
    set_amount(afford, "1500")
    afford.page.click("[data-act='affordMore'][data-v='100']")
    # No thousands separator: deleting a digit of “1,600” would leave “1,60”, which reads as 1.60
    assert afford.js("[draft.a, document.getElementById('afford-amount').value]") == [1600, "1600"]
    afford.page.locator("#afford-amount").press("End")
    afford.page.locator("#afford-amount").press("Backspace")
    assert afford.js("draft.a") == 160
    set_amount(afford, "")
    assert "What amount?" in text(afford, "#afford-result") and not afford.page.locator("#afford-ok").is_visible()


def test_without_debt_there_is_no_repaying(app):
    app.js("state.loans = []; rerender()")
    app.js("openAfford('repay')")
    app.page.wait_for_timeout(300)
    assert app.js("draft.entryType") == "buy"
    types = "[...document.querySelectorAll('[data-act=affordType]')].map(b => b.dataset.v)"
    assert app.js(types) == ["buy", "monthly"]


# ---------- The promise holds: after adding, the plan has the same line ----------

OVERSPENT = "state.tx.push({id: 'big', d: '2026-11-11', a: 688, c: 'rc', n: 'Big party', s: 'bank'}); rerender()"
SOFA = "planOf('ak').outliers = [{m: '2027-03', a: 1000, note: 'Sofa'}]; rerender()"


def add_and_compare(app):
    """Accepts the suggestion and returns, per day up to a year on, what was promised and what the plan says now."""
    promise = app.js("""(() => { const {i, a} = draft.destination, G = affordWith(() =>
            canAfford({entryType: draft.entryType, a, i, fromPot: draft.fromPot || undefined}));
        return {i, h: G.before.today, day: G.before.days[i],
        line: [...G.after.balances.slice(i, timelineEnd(G.after, i) + 1)],
            end: timelineEnd(G.after, i)}; })()""")
    confirm_plan(app)
    # A future extra repayment is only noted and counts once its month arrives: assume it here
    promise["after"] = app.js(
        """z => [...buildTimeline({extras: Object.fromEntries(state.loans.map(l => [l.id, l.extras]))})
            .balances.slice(z.i, z.end + 1)]""",
        promise,
    )
    return promise


@pytest.mark.parametrize(
    "kind,a,c,setup",
    [
        ("repay", 1000, None, None),
        ("repay", 2380, None, None),
        ("repay", 5000, None, None),
        ("buy", 300, "ak", None),
        ("buy", 300, "rc", OVERSPENT),
        ("buy", 100, "fh", None),
        ("buy", 3000, "rc", None),
        ("buy", 5000, "ak", None),
        ("buy", 3000, "ak", SOFA),
        ("monthly", 40, "rc", None),
        ("monthly", 40, "rc", OVERSPENT),
        ("monthly", 5000, "lm", None),
        ("monthly", 60, "ak", SOFA),
    ],
)
def test_promise_still_holds_after_adding(app, kind, a, c, setup):
    if setup:
        app.js(f"(() => {{ {setup}; }})()")
    app.act("canAfford")
    set_type(app, kind)
    set_amount(app, a)
    if c:
        app.page.select_option("#afford-category", c)
    z = add_and_compare(app)
    # For today itself the line keeps showing the bank balance, from tomorrow on it is the same
    start = 1 if z["i"] == z["h"] else 0
    assert z["after"][start:] == pytest.approx(z["line"][start:], abs=0.02), z["day"]


def test_repaying_today_means_today(afford):
    """€1,880 is free today, more after the salary. What is not free today only works on the 28th."""
    set_type(afford, "repay")
    today, later = afford.js("""(() => { const L = buildTimeline();
        return [freeAt(L, L.today), freeAt(L, L.paydays[0])]; })()""")
    assert today < later
    set_amount(afford, today)
    assert verdict(afford) == "Yes, today"
    set_amount(afford, today + 20)
    assert verdict(afford) == "Yes, from 28 November"
    afford.page.locator("[data-act='affordWhen']").first.click()
    s = text(afford, "#afford-result")
    assert verdict(afford) == "No, not yet" and "From 28 November it works" in s


def test_what_was_planned_today_is_no_longer_free(afford):
    """Twice “today” in a row: what is set aside for the first repayment is not available again."""
    free = afford.js("(() => { const L = buildTimeline(); return freeAt(L, L.today); })()")
    set_type(afford, "repay")
    set_amount(afford, 1000)
    confirm_plan(afford)
    assert text(afford, "#free-at .info-card .t1") == f"{e0(afford, free - 1000)} is free"
    row = norm(afford.page.locator("#account-upcoming .row", has_text="Extra repayment").first.inner_text())
    assert "in November" in row
    # Changed by hand, the payday applies again
    afford.js("(() => { openLoan('l_auto'); draft.extraMonth = CUR; draft.extraAmount = '800'; })()")
    afford.act("lxsave")
    assert afford.js("state.loans[0].extras") == [{"m": "2026-11", "a": 800}]
    on_payday = "L.paymentsOn(L.paydays[0]).some(z => z.entryType === 'extra')"
    assert afford.js(f"(() => {{ const L = buildTimeline(); return {on_payday}; }})()")


def test_repayment_starts_when_the_remaining_debt_applies(app):
    """The remaining debt is as of end of November: a repayment before that is unknown, “Today” is missing."""
    app.js("state.loans[0].asOf = CUR; rerender()")
    app.act("canAfford")
    set_type(app, "repay")
    set_amount(app, 100)
    labels = bar_labels(app)
    assert "Today" not in labels and labels[0] == "28 December"
    assert verdict(app) == "Yes, from 28 December" and app.js("draft.G.pieces[0].m") == "2026-12"
    assert button_text(app) == "For 28 December – add as upcoming"


def test_purchase_in_an_overspent_category_lowers_the_month_end(app):
    """Restaurants far over budget: the purchase goes on top instead of vanishing in what was spent."""
    app.js(f"(() => {{ {OVERSPENT}; }})()")
    before = app.js("[accountEnd(), planTarget(CUR)]")
    app.act("canAfford")
    set_type(app, "buy")
    set_amount(app, 300)
    app.page.select_option("#afford-category", "rc")
    assert verdict(app) == "Yes, today"
    confirm_plan(app)
    assert app.js("accountEnd()") == pytest.approx(before[0] - 300)


def test_purchase_keeps_its_day(app):
    """The purchase stays on the day it was promised for, the older one-off at the start of the month. Changing the
    month’s budget changes the rest. If it no longer covers the purchase, that is dropped."""
    app.js(f"(() => {{ {SOFA}; }})()")
    app.act("canAfford")
    set_type(app, "buy")
    set_amount(app, 3000)
    pick_month(app, "2027-03")
    app.js("draft.destination = {i: draft.i, a: 3000}")
    app.act("affordPlan")
    days = """(() => { const L = buildTimeline(), o = {}; L.days.forEach((d, i) => { if (monthKey(d) === '2027-03')
        L.paymentsOn(i).filter(z => z.entryType === 'onceOnly').forEach(z => o[d] = Math.round(z.a)); }); return o;
        })()"""
    sofa = 1000 - app.js("stageFor('ak', '2027-03')")
    assert app.js(days) == {"2027-03-01": -sofa, "2027-03-28": -3000}
    app.js("setMonthPlan('ak', '2027-03', planFor('ak', '2027-03') - 500, false)")
    assert app.js(days) == {"2027-03-01": -(sofa - 500), "2027-03-28": -3000}
    app.js("setMonthPlan('ak', '2027-03', 1000, false)")
    assert app.js(days) == {"2027-03-01": -sofa}


def test_monthly_cost_starts_next_month(afford):
    set_type(afford, "monthly")
    set_amount(afford, 20)
    assert verdict(afford) == "Yes, from December"
    assert bar_labels(afford)[:2] == ["from December", "from January"]
    confirm_plan(afford)
    assert "more a month for" in text(afford, "#toast") and "from December" in text(afford, "#toast")


def test_paying_from_a_pot_says_what_is_left_to_do(afford):
    """The plan only holds what the current account pays. The pot’s part is moved when buying, the sheet says so."""
    set_type(afford, "buy")
    balance = afford.js("potBal('urlaub')")
    set_amount(afford, int(balance) + 300)
    afford.page.select_option("#afford-pot", "urlaub")
    assert "move it over when you buy" in text(afford, "#afford-result")


# ---------- A planned purchase until it is paid ----------

PURCHASES = """(() => { const L = buildTimeline(), o = []; L.days.forEach((d, i) => L.paymentsOn(i).forEach(z => {
    if (z.entryType === 'onceOnly' && z.name === PURCHASE) o.push([d, Math.round(z.a)]); })); return o; })()"""


@pytest.fixture
def big_budget(app):
    """Purchases with a budget of €1,000 a month, €100 of it spent, nothing else in this category"""
    app.js("""(() => { state.tx = state.tx.filter(t => t.c !== 'ak' || monthKey(t.d) !== CUR); state.pending = [];
        planOf('ak').stages = [{from: '2025-01', a: 1000}]; planOf('ak').outliers = [];
        state.tx.push({id: 'small', d: '2026-11-03', a: 100, c: 'ak', n: 'Shelf', s: 'bank'}); rerender(); })()""")
    return app


@pytest.mark.parametrize("how", ["booked", "suggested", "noted"])
def test_paid_purchase_is_no_longer_a_future_payment(big_budget, how):
    """Prices are estimates: €180 instead of €200 is the purchase too."""
    big_budget.js("addToPlan('ak', '2026-11-20', 200); rerender()")
    assert big_budget.js(PURCHASES) == [["2026-11-20", -200]]
    open_before = big_budget.js("projectMonthEnd().openByCategory.ak")
    big_budget.js(
        {
            "booked": "state.tx.push({id: 'paid', d: TODAY, a: 180, c: 'ak', n: 'Lamp', s: 'bank'})",
            "suggested": """state.pending.push({id: 'paid', d: TODAY, a: 180, c: 'ak', n: 'Lamp', s: 'bank', k: 'var',
            dir: 'out'})""",
            "noted": "state.upcoming.push({id: 'paid', d: '2026-11-20', a: 180, c: 'ak', n: 'Lamp'})",
        }[how]
    )
    big_budget.js("rerender()")
    assert big_budget.js(PURCHASES) == []
    # The budget only changes by what is really gone
    assert big_budget.js("projectMonthEnd().openByCategory.ak") == pytest.approx(open_before - 180)


def test_what_was_booked_before_planning_is_another_purchase(big_budget):
    big_budget.js("""state.tx.push({id: 'older', d: TODAY, a: 200, c: 'ak', n: 'Lamp', s: 'bank'});
        addToPlan('ak', '2026-11-20', 200); rerender()""")
    assert big_budget.js(PURCHASES) == [["2026-11-20", -200]]
    # Two similar purchases: the first is paid, the second is still there
    big_budget.js("""addToPlan('ak', '2026-11-27', 210);
        state.tx.push({id: 'fresh', d: '2026-11-11', a: 205, c: 'ak', n: 'Chair', s: 'bank'}); rerender()""")
    assert big_budget.js(PURCHASES) == [["2026-11-27", -210]]


def test_planned_purchase_stays_when_the_budget_is_slightly_overspent(big_budget):
    """A few euros too many on other things: the purchase stays on its day with what the budget still allows."""
    big_budget.js("""planOf('ak').stages[0].a = 100; addToPlan('ak', '2026-11-20', 700);
        state.tx.push({id: 'over', d: TODAY, a: 50, c: 'ak', n: 'Shelf', s: 'bank'}); rerender()""")
    assert big_budget.js(PURCHASES) == [["2026-11-20", -650]]
    # If more than a quarter is missing, that was probably the purchase
    big_budget.js("state.tx.push({id: 'heavy', d: TODAY, a: 400, c: 'ak', n: 'Wardrobe', s: 'bank'}); rerender()")
    assert big_budget.js(PURCHASES) == []


def test_more_budget_does_not_change_the_planned_purchase(big_budget):
    big_budget.js("addToPlan('ak', '2026-12-28', 700)")
    for a, purchase in ((1900, 700), (1500, 700), (600, None)):
        big_budget.js("a => { setMonthPlan('ak', '2026-12', a, false); rerender(); }", a)
        assert big_budget.js(PURCHASES) == ([["2026-12-28", -purchase]] if purchase else []), a
    one_offs = "planOf('ak').outliers.map(o => [o.m, o.a, o.purchases])"
    assert big_budget.js(one_offs) == [["2026-12", 600, None]]


def test_reallocating_keeps_the_planned_purchase(big_budget):
    """What is set aside for the purchase is not spare. Giving away the rest or getting more keeps the purchase."""
    spare = big_budget.js("spareBudget('ak')")
    big_budget.js("""addToPlan('ak', '2026-11-20', 200);
        state.tx.push({id: 'x', d: TODAY, a: planFor('rc', CUR), c: 'rc', n: 'Big party', s: 'bank'}); rerender()""")
    assert big_budget.js("spareBudget('ak')") == spare
    big_budget.js("openShift('rc')")
    big_budget.js("draft.source = 'ak'; draft.amount = '200'; saveShift()")
    # €200 less is exactly the stage: the one-off stays all the same because the purchase is in it
    assert big_budget.js("planFor('ak', CUR)") == 1000 and big_budget.js(PURCHASES) == [["2026-11-20", -200]]
    big_budget.js("setMonthPlan('ak', CUR, 1300, false, 'Reallocated from Groceries'); rerender()")
    assert big_budget.js("planFor('ak', CUR)") == 1300 and big_budget.js(PURCHASES) == [["2026-11-20", -200]]
