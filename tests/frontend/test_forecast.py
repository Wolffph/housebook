"""Projection: booked payments are recognised without a fixed link to their contract, expected payments can be tapped
(already arrived, not this month, no longer coming), and there is one notion of “plan”.

Demo: Housing has Rent €820 (on the 30th, October's booked as b1), Electricity €48 (1st, booked as b2), Internet
€39.99 (25th, open) and the Broadcasting fee (quarterly, not in November). Subscriptions: Mobile phone €22 (booked as
b3), Music subscription (12th, open).
"""

import pytest

SHEET = ".sheet"
EXPECTED_ROW = "[data-act='expopen'][data-v='v_net']"
NOV_MONTH = "transactionMonth(state.tx.find(t => t.id === '{}'))"
# Names of everything the timeline still expects in December
DECEMBER = """(() => { const L = buildTimeline();
    return L.days.flatMap((d, i) => monthKey(d) === '2026-12' ? L.paymentsOn(i).map(z => z.name) : []); })()"""


def items(app):
    """What the projection still expects this month"""
    return app.js("projectMonthEnd().expected.map(i => i.name)")


def open_fixed_costs(app):
    """The “Fixed costs” sheet of the Month page"""
    app.go("month")
    app.page.wait_for_timeout(500)
    app.page.click("section#more [data-act='fixedCosts']")
    app.page.wait_for_timeout(300)
    return app.page.locator(SHEET)


def add_tx(app, **t):
    t.setdefault("s", "bank")
    app.js("t => { state.tx.push(t); rerender(); }", t)


def add_housing_tx(app, id, d, a, n, **extra):
    """A transaction booked to Housing without a link to a contract"""
    add_tx(app, id=id, d=d, a=a, n=n, c="p_wohnen", k="fix", p="p_wohnen", **extra)


def click(app, selector):
    app.page.click(f"{SHEET} {selector}")
    app.page.wait_for_timeout(300)


def undo(app):
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)


def contract(app, pid, vid):
    return app.js(f"contractOf(itemOf('{pid}'), '{vid}')")


def housing_rows(app):
    return app.js("""Object.fromEntries(fixedStatus(CUR).find(g => g.id === 'p_wohnen').rows
        .map(r => [r.name, r.status]))""")


# ---------- 1. Recognition without t.v ----------


def test_manually_assigned_transaction_counts_as_paid(app):
    """A booked internet bill assigned to Housing, without t.v, is no longer expected."""
    assert "Internet" in items(app)
    end = app.js("projectMonthEnd().end")
    add_housing_tx(app, "tnet", "2026-11-10", 39.99, "NetCo")
    assert "Internet" not in items(app)
    assert app.js("projectMonthEnd().end") == pytest.approx(end + 39.99, abs=0.01)
    rows = housing_rows(app)
    assert rows["Internet"].startswith("✓") and "NetCo" not in rows  # no loose row next to it


def test_different_amount_pays_the_closest_open_payment(app):
    """€44 is closer to electricity (€48), which is already paid: the transaction pays the open internet bill."""
    add_housing_tx(app, "tnet", "2026-11-10", 44, "NetCo")
    assert "Internet" not in items(app)
    rows = housing_rows(app)
    assert rows["Electricity"].startswith("✓ €48.00") and rows["Internet"].startswith("✓ €44.00")


def test_a_transaction_pays_only_one_contract(app):
    app.js("state.tx = state.tx.filter(t => t.id !== 'b2'); rerender()")  # electricity not booked this time
    assert {"Electricity", "Internet"} <= set(items(app))
    add_housing_tx(app, "tx44", "2026-11-10", 44, "Power and internet")
    left = items(app)
    assert ("Electricity" in left) != ("Internet" in left)  # exactly one stays open
    assert "Electricity" not in left  # €44 is closer to €48 than to €39.99


def test_amount_too_far_off_stays_open(app):
    """More than 15 % off with several contracts: no match, the transaction is listed on its own."""
    add_housing_tx(app, "tnn", "2026-11-10", 60, "Back payment")
    assert "Internet" in items(app)
    assert housing_rows(app)["Back payment"].startswith("✓ €60.00")


def test_rent_is_recognised_without_contract_link(app):
    """Booked on 28 November, without t.v and with another amount: it is November's rent."""
    assert "Rent" in items(app)
    add_housing_tx(app, "tmi", "2026-11-28", 830, "Lettings")
    assert "Rent" not in items(app)
    assert housing_rows(app)["Rent"].startswith("✓ €830.00")


def test_large_payment_without_contract_link_is_recognised_as_booked(app):
    app.js("""itemOf('p_vers').contracts = [
        {id: 'v_kfz', name: 'Car insurance', a: 600, day: 1, every: 12, anchor: '2026-12'},
        {id: 'v_hr', name: 'Contents insurance', a: 90, day: 1, every: 12, anchor: '2027-01'}]; rerender()""")
    assert "Car insurance" in app.js(DECEMBER)
    add_tx(app, id="tkfz", d="2026-11-29", a=640, c="p_vers", k="fix", p="p_vers", n="Insurance Ltd")
    assert "Car insurance" not in app.js(DECEMBER)


# ---------- 2. Tapping an expected payment ----------


def open_internet(app):
    app.act("realinfo")
    row = app.page.locator(f"{SHEET} {EXPECTED_ROW}")
    assert row.count() == 1
    row.click()
    app.page.wait_for_timeout(300)


def test_expected_payments_can_be_tapped(app):
    app.act("realinfo")
    vids = app.page.locator(f"{SHEET} [data-act='expopen']").evaluate_all("bs => bs.map(b => b.dataset.v)")
    assert {"v_net", "v_musik"} <= set(vids)
    open_internet(app)
    s = app.page.locator(SHEET).inner_text()
    assert "Internet" in s and "Already arrived" in s and "Not this month" in s and "No longer coming" in s


def test_already_arrived_assigns_the_transaction(app):
    """Booked as groceries by mistake: it is listed first, one tap turns it into the internet contract."""
    add_tx(app, id="tlm", d="2026-11-10", a=39.99, c="lm", n="NetCo Ltd")
    add_tx(app, id="tfar", d="2026-11-10", a=400, c="lm", n="Bulk shop")
    add_tx(app, id="tin", d="2026-11-10", a=-39.99, c="lm", n="Refund")
    before = app.js("({...state.tx.find(t => t.id === 'tlm')})")
    groceries = app.js("spentBy(CUR).lm")
    open_internet(app)
    ids = app.page.locator(f"{SHEET} [data-act='expassign']").evaluate_all("bs => bs.map(b => b.dataset.id)")
    assert ids[0] == "tlm" and "tfar" not in ids and "tin" not in ids
    assert "b2" not in ids  # €48 would be close enough, but it already pays the electricity
    click(app, "[data-act='expassign'][data-id='tlm']")
    t = app.js("state.tx.find(t => t.id === 'tlm')")
    assert (t["k"], t["p"], t["v"], t["c"]) == ("fix", "p_wohnen", "v_net", "p_wohnen")
    assert app.js("spentBy(CUR).lm") == pytest.approx(groceries - 39.99)
    assert "Internet" not in items(app)
    assert app.page.locator(f"{SHEET}.show").count() == 0
    undo(app)
    assert app.js("state.tx.find(t => t.id === 'tlm')") == before
    assert "Internet" in items(app)


def test_already_arrived_links_the_contract_within_the_same_item(app):
    """Already under Housing but too far off to be recognised: the tap links it to the internet contract."""
    add_housing_tx(app, "tnn", "2026-11-10", 49.5, "New NetCo")
    # €49.50 is over 15 % off (electricity is closer, but paid): it stays open but is offered in the list
    assert "Internet" in items(app)
    open_internet(app)
    click(app, "[data-act='expassign'][data-id='tnn']")
    assert app.js("state.tx.find(t => t.id === 'tnn').v") == "v_net"
    assert "Internet" not in items(app)


def test_ticked_off_without_a_transaction(app):
    open_internet(app)
    click(app, "[data-act='vmark'][data-v='v_net']")
    assert "Internet" not in items(app)
    assert app.page.locator(f"{SHEET}.show").count() == 0
    assert app.js("state.tx.some(t => t.v === 'v_net' && t.s === 'manuell')")
    undo(app)
    assert "Internet" in items(app)


def test_not_this_month(app):
    plan, fc = app.js("planFor('p_wohnen', CUR)"), app.js("forecast(CUR)")
    december = app.js("planFor('p_wohnen', addM(CUR, 1))")
    open_internet(app)
    click(app, "[data-act='vskip']")
    assert contract(app, "p_wohnen", "v_net")["skip"] == ["2026-11"]
    stored = "Store.profile().posten.find(x => x.id === 'p_wohnen').vertraege.find(v => v.id === 'v_net').skip"
    assert app.js(stored) == ["2026-11"]
    assert "Internet" not in items(app)
    # The item's plan is the sum of its contracts: November drops, the projection rises, December stays
    assert app.js("planFor('p_wohnen', CUR)") == pytest.approx(plan - 39.99)
    assert app.js("forecast(CUR)") == pytest.approx(fc + 39.99)
    assert app.js("planFor('p_wohnen', addM(CUR, 1))") == pytest.approx(december)
    assert housing_rows(app)["Internet"] == "not this month"
    # A payment that still arrives counts in November: the month follows the rhythm, not the skip
    month = "assignMonth({d: '2026-11-24', a: 39.99}, contractOf(itemOf('p_wohnen'), 'v_net'))"
    assert app.js(month) == "2026-11"
    undo(app)
    assert "skip" not in contract(app, "p_wohnen", "v_net")
    assert "Internet" in items(app)


def test_not_this_month_can_be_reverted_from_fixed_costs(app):
    """After the toast is gone: tap the “not this month” row under fixed costs and expect it after all."""
    open_internet(app)
    click(app, "[data-act='vskip']")
    open_fixed_costs(app).locator(EXPECTED_ROW).click()
    app.page.wait_for_timeout(300)
    click(app, "[data-act='vunskip']")
    assert "skip" not in contract(app, "p_wohnen", "v_net")
    assert "Internet" in items(app)


def test_editing_a_contract_keeps_the_skipped_month(app):
    app.js("contractOf(itemOf('p_wohnen'), 'v_net').skip = ['2026-11']")
    app.act("contract", p="p_wohnen", v="v_net")
    app.page.fill("#va", "41")
    click(app, "[data-act='vsave']")
    v = contract(app, "p_wohnen", "v_net")
    assert v["a"] == 41 and v["skip"] == ["2026-11"]


def test_no_longer_coming(app):
    december = app.js("planFor('p_wohnen', addM(CUR, 1))")
    open_internet(app)
    click(app, "[data-act='vend']")
    assert contract(app, "p_wohnen", "v_net")["end"] == "2026-10"
    assert "Internet" not in items(app)
    assert app.js("planFor('p_wohnen', addM(CUR, 1))") == pytest.approx(december - 39.99)
    undo(app)
    assert "end" not in contract(app, "p_wohnen", "v_net")


def test_no_longer_coming_after_payment_ends_with_this_month(app):
    app.act("expopen", p="p_abos", v="v_handy")  # the phone is already booked in November (b3)
    click(app, "[data-act='vend']")
    assert contract(app, "p_abos", "v_handy")["end"] == "2026-11"


def test_fixed_payments_of_the_month_can_be_tapped(app):
    sheet = open_fixed_costs(app)
    row = sheet.locator(EXPECTED_ROW)
    assert row.count() == 1 and "Internet" in row.inner_text()
    assert sheet.locator("[data-act='expopen'][data-v='v_strom']").count() == 0  # already there
    row.click()
    app.page.wait_for_timeout(300)
    assert "Already arrived" in app.page.locator(SHEET).inner_text()


def test_income_offers_no_transaction_list(app):
    app.act("expopen", p="p_gehalt", v="v_gehalt")
    s = app.page.locator(SHEET).inner_text()
    assert "Not this month" in s and app.page.locator(f"{SHEET} [data-act='expassign']").count() == 0


# ---------- 3. One notion of plan ----------


def test_one_notion_of_plan(app):
    app.act("realinfo")
    s = app.page.locator(SHEET).inner_text()
    assert "Planned balance" not in s
    # The sheet names no plan, only the balance; with nothing debited early it equals the plan view's (endBalance)
    assert "as planned" not in s and f"End of November {app.js('e0(endBalance(CUR))')}" in s.replace("\n", " ")
    app.act("plancmp", m="2026-11")
    s = app.page.locator(SHEET).inner_text()
    assert "Planned balance" not in s and "than planned" in s


# ---------- Only due contracts, late payments, the same match everywhere ----------


def monthly(id, a, day, **extra):
    return {"id": id, "name": id, "a": a, "day": day, "every": 1, "anchor": "2026-01", **extra}


def invented_item(*contracts, g="fix"):
    """An invented budget item with these contracts"""
    return {"id": "p_x", "g": g, "name": "Test", "plan": {"stages": [], "outliers": []}, "contracts": list(contracts)}


def match_of(app, item, tx):
    """Contract and month that matchContracts gives a transaction of an invented item"""
    return app.js(
        """([x, t]) => { state.items.push(x);
            try { const e = matchContracts(x, [t]).get(t); return e ? [e.v.id, e.m] : null; }
            finally { state.items.pop(); } }""",
        [item, tx],
    )


def test_loose_transaction_matches_only_due_contracts(app):
    x = invented_item(monthly("older", 39.99, 5, end="2026-06"), monthly("new", 44.99, 5, anchor="2026-07"))
    assert match_of(app, x, {"id": "x1", "d": "2026-08-06", "a": 42, "p": "p_x"}) == ["new", "2026-08"]
    x = invented_item(monthly("yearly", 500, 10, every=12, anchor="2026-03"), monthly("mon", 450, 10))
    assert match_of(app, x, {"id": "x2", "d": "2026-08-10", "a": 480, "p": "p_x"}) == ["mon", "2026-08"]


def test_day_decides_between_equally_close_amounts(app):
    x = invented_item(monthly("a", 40, 5), monthly("b", 44, 25))
    assert match_of(app, x, {"id": "x3", "d": "2026-11-22", "a": 42, "p": "p_x"}) == ["b", "2026-11"]


def test_late_payment_counts_in_the_open_month(app):
    """Electricity is due on 1 November and arrives on the 20th (without v): November, not December."""
    app.js("state.tx = state.tx.filter(t => t.id !== 'b2'); rerender()")
    add_housing_tx(app, "tst", "2026-11-20", 48, "City utilities")
    assert app.js(NOV_MONTH.format("tst")) == "2026-11"
    assert "Electricity" not in items(app)
    assert housing_rows(app)["Electricity"].startswith("✓ €48.00")


def test_rent_booked_late_counts_in_november(app):
    app.js("state.tx = state.tx.filter(t => t.id !== 'b1'); rerender()")
    add_housing_tx(app, "tmi", "2026-11-16", 820, "Lettings")
    assert app.js(NOV_MONTH.format("tmi")) == "2026-11"
    assert housing_rows(app)["Rent"].startswith("✓ €820.00")
    assert "Rent" not in items(app)


def test_already_arrived_fixes_the_month(app):
    """Assigned through “Already arrived”, the month of the sheet applies."""
    app.js("state.tx = state.tx.filter(t => t.id !== 'b1'); rerender()")
    add_tx(app, id="tmv", d="2026-11-26", a=820, c="lm", n="Lettings")
    app.act("expopen", p="p_wohnen", v="v_miete")
    app.page.wait_for_timeout(300)
    click(app, "[data-act='expassign'][data-id='tmv']")
    t = app.js("state.tx.find(t => t.id === 'tmv')")
    assert (t["v"], t["for"]) == ("v_miete", "2026-11")
    assert app.js(NOV_MONTH.format("tmv")) == "2026-11"
    assert housing_rows(app)["Rent"].startswith("✓ €820.00")


def test_actuals_and_projection_match_alike(app):
    """The loose rent of 28 November (€830, not €820) is November's in the actuals too; October's stays there."""
    add_housing_tx(app, "tmi", "2026-11-28", 830, "Lettings")
    assert app.js(NOV_MONTH.format("tmi")) == "2026-11"
    assert app.js("actualForItem('p_wohnen', CUR)") == pytest.approx(830 + 48)
    assert app.js("actualForItem('p_wohnen', '2026-10')") == pytest.approx(820)


def test_skipped_month_is_a_one_off_in_the_plan(app):
    app.js("contractOf(itemOf('p_wohnen'), 'v_net').skip = ['2027-01']; rerender()")
    r = app.js("""(() => { const ks = range('2026-11', '2027-02'), vals = ks.map(k => planFor('p_wohnen', k)),
            st = ks.map(k => stageFor('p_wohnen', k));
        return {st, vals, out: vals.map((v, i) => Math.abs(v - st[i]) > 0.005)}; })()""")
    assert len({round(v, 2) for v in r["st"]}) == 1  # the stage has no dent
    assert r["vals"][2] == pytest.approx(r["vals"][0] - 39.99)
    assert r["out"] == [False, True, True, False]  # December: broadcasting fee (quarterly), January: skipped


def test_no_longer_coming_after_paid_rent(app):
    """November's rent is booked: the contract ends with November, no month stays doubled or loose."""
    add_housing_tx(app, "tmd", "2026-11-28", 820, "Lettings", v="v_miete")
    app.act("expopen", p="p_wohnen", v="v_miete")
    assert "November 2026" in app.page.locator(SHEET).inner_text()
    click(app, "[data-act='vend']")
    assert contract(app, "p_wohnen", "v_miete")["end"] == "2026-11"


def test_bonus_does_not_slip_into_the_next_month(app):
    """Salary paid on 1 November, a bonus assigned by hand on the 15th: both count in November."""
    x = invented_item(monthly("salary", 3000, 1), g="in")
    payments = [
        {"id": "g1", "d": "2026-11-01", "a": 3000, "p": "p_x"},
        {"id": "g2", "d": "2026-11-15", "a": 500, "p": "p_x"},
    ]
    got = app.js(
        """([x, ts]) => { state.items.push(x);
            try { const M = matchContracts(x, ts); return ts.map(t => M.get(t).m); }
            finally { state.items.pop(); } }""",
        [x, payments],
    )
    assert got == ["2026-11", "2026-11"]
