"""Assigning fixed costs: turn a transaction into a budget item, items without a contract, recurring expenses as
contracts."""

SHEET = ".sheet"
WITHOUT_CONTRACT = "itemsWithoutContract().map(x => x.id)"
RECURRING = "recurring().map(x => x.m)"


def tx(app, id_):
    return app.js(f"state.tx.find(t => t.id === '{id_}')")


def variable_id(app):
    """A variable bank transaction of the current month that is not split"""
    return app.js("""state.tx.find(t => !t.k && !t.of && !t.from && t.a > 0 && monthKey(t.d) === CUR
        && !partsOf(t.id).length).id""")


def undo(app):
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)


def test_variable_transaction_becomes_a_fixed_cost_and_can_be_undone(app):
    tid = variable_id(app)
    before = tx(app, tid)
    spent = app.js(f"spentBy(CUR)['{before['c']}']")
    app.act("edit", id=tid)
    app.page.click(f"{SHEET} [data-act='bpost'][data-p='p_vers']")
    assert "Insurance" in app.page.locator("#hint").inner_text()
    app.page.click(f"{SHEET} [data-act='bsave']")
    t = tx(app, tid)
    assert t["k"] == "fix" and t["p"] == "p_vers" and t["c"] == "p_vers" and "sub" not in t
    # No longer part of the category budget but of the item’s fixed costs
    assert abs(app.js(f"spentBy(CUR)['{before['c']}']") - (spent - t["a"])) < 0.01
    assert app.js("actualForItem('p_vers', CUR)") >= t["a"]
    undo(app)
    t = tx(app, tid)
    assert t == before


def test_saving_instalment_with_a_pot_transfers(app):
    tid = variable_id(app)
    before = tx(app, tid)
    count = app.js("state.potTx.length")
    app.act("edit", id=tid)
    app.page.click(f"{SHEET} [data-act='bpost'][data-p='p_urlaub']")
    assert "Holiday account" in app.page.locator("#hint").inner_text()
    app.page.click(f"{SHEET} [data-act='bsave']")
    t = tx(app, tid)
    assert t["k"] == "umb" and t["p"] == "p_urlaub" and t["pot"] == "urlaub"
    q = app.js(f"state.potTx.find(q => q.txId === '{tid}')")
    assert q and q["k"] == "template" and q["pot"] == "urlaub" and q["a"] == t["a"] and q["for"] == "2026-11"
    undo(app)
    assert tx(app, tid) == before
    assert app.js("state.potTx.length") == count


def test_fixed_cost_back_to_a_category(app):
    # b2 came in as the electricity contract under housing
    app.act("txk", id="b2")
    assert app.page.locator(f"{SHEET} [data-act='bpost'][data-p='p_wohnen']").get_attribute("aria-pressed") == "true"
    app.page.click(f"{SHEET} [data-act='bcat'][data-c='hd']")
    assert app.page.locator(f"{SHEET} [data-act='bpost'][data-p='p_wohnen']").get_attribute("aria-pressed") == "false"
    app.page.click(f"{SHEET} [data-act='bsave']")
    t = tx(app, "b2")
    assert t["c"] == "hd" and not any(k in t for k in ("k", "p", "v", "pot"))
    undo(app)
    t = tx(app, "b2")
    assert t["k"] == "fix" and t["p"] == "p_wohnen" and t["v"] == "v_strom"


def test_income_keeps_the_info_sheet(app):
    app.act("txk", id="b5")  # salary
    assert app.page.locator(f"{SHEET} [data-act='bpost']").count() == 0
    assert app.page.locator(f"{SHEET} [data-act='txkdel']").count() == 1


def test_items_without_contract_are_listed_in_the_plan(app):
    # Insurance, holiday fund and investments have a plan but no contract; income does not count
    assert app.js(WITHOUT_CONTRACT) == ["p_vers", "p_urlaub", "p_depot"]
    app.go("month/flow")
    app.page.wait_for_timeout(500)
    app.page.click("#items [data-act='acc'][data-g='fix']")
    hint = app.page.locator("#items [data-act='without-contract']")
    assert "Insurance" in hint.inner_text() and "bank sync" in hint.inner_text()
    app.page.locator("#items [data-act='without-contract']").first.click()
    app.page.wait_for_timeout(300)
    assert app.page.locator(f"{SHEET} [data-act='contract'][data-p='p_vers']").count() == 1
    # Needs none: it disappears, undo brings it back
    app.page.click(f"{SHEET} [data-act='skip-contract'][data-p='p_urlaub']")
    assert app.js(WITHOUT_CONTRACT) == ["p_vers", "p_depot"]
    undo(app)
    assert "p_urlaub" in app.js(WITHOUT_CONTRACT)
    # Creating a contract opens the usual contract sheet for the item
    app.page.locator("#items [data-act='without-contract']").first.click()
    app.page.wait_for_timeout(300)
    app.page.click(f"{SHEET} [data-act='contract'][data-p='p_vers']")
    app.page.wait_for_timeout(300)
    assert "Insurance" in app.page.locator(SHEET).inner_text()
    app.page.fill("#vname", "Liability")
    app.page.fill("#va", "6,50")
    app.page.click(f"{SHEET} [data-act='vsave']")
    assert "p_vers" not in app.js(WITHOUT_CONTRACT)


# A merchant charging almost the same in consecutive months, and two that do not qualify
REPEATING = """(() => {
  [['2026-08-09', 14.90], ['2026-09-09', 14.90], ['2026-10-09', 15.40], ['2026-11-09', 14.95]].forEach(([d, a], i) =>
    state.tx.push({id:'wk' + i, d, a, c:'fh', n:'Learning Online', s:'bank'}));
  /* varies too much: 10 % */
  [['2026-09-14', 20], ['2026-10-14', 22], ['2026-11-04', 21]].forEach(([d, a], i) =>
    state.tx.push({id:'wx' + i, d, a, c:'fh', n:'Laundry', s:'bank'}));
  /* gap in October */
  [['2026-08-20', 9], ['2026-09-20', 9], ['2026-11-02', 9]].forEach(([d, a], i) =>
    state.tx.push({id:'wl' + i, d, a, c:'fh', n:'Magazine', s:'bank'}));
  rerender();
})()"""


def test_recurring_expense_is_suggested_as_a_contract(app):
    assert app.js("recurring().length") == 0  # streaming and music already have contracts
    app.js(REPEATING)
    r = app.js("recurring()")
    assert [x["m"] for x in r] == ["learning online"]
    assert r[0]["ks"] == ["2026-09", "2026-10", "2026-11"]
    app.go("account")
    app.page.click("#view [data-act='more-anomalies']")  # unusual transactions and categories come first
    suggestion = app.page.locator("#view [data-act='wkopen']")
    assert suggestion.count() == 1 and "Learning Online comes every month" in suggestion.inner_text()
    suggestion.click()
    app.page.wait_for_timeout(300)
    sheet = app.page.locator(SHEET).inner_text()
    assert "Leisure" in sheet and "stay under" in sheet
    app.page.click(f"{SHEET} [data-act='wkpost'][data-p='p_abos']")
    app.page.wait_for_timeout(300)
    # The sheet is prefilled; November is already booked as a variable expense, so the contract starts in December
    assert app.page.input_value("#vname") == "Learning Online"
    assert app.page.input_value("#va") == "14.95"
    assert app.page.input_value("#vmatch") == "learning online"
    assert app.page.input_value("#vday") == "9"
    assert app.page.input_value("#vanchor") == "2026-12"
    app.page.click(f"{SHEET} [data-act='vsave']")
    v = app.js("itemOf('p_abos').contracts.find(v => v.name === 'Learning Online')")
    assert v and v["a"] == 14.95 and v["anchor"] == "2026-12" and v["match"] == "learning online"
    assert app.js("recurring().length") == 0
    # Earlier transactions stay variable leisure expenses
    assert app.js("state.tx.filter(t => t.id.startsWith('wk')).every(t => !t.k && t.c === 'fh')")
    undo(app)
    assert app.js("recurring().length") == 1


def test_recurring_suggestion_can_be_dismissed(app):
    app.js(REPEATING)
    app.act("wkopen", m="learning online")
    app.page.click(f"{SHEET} [data-act='wkno']")
    assert app.js("recurring().length") == 0
    assert app.js("state.dismissed['wk:learning online']")
    app.go("account")
    assert app.page.locator("#view [data-act='wkopen']").count() == 0
    app.act("wkopen", m="learning online")  # dismissed: no sheet
    assert app.page.locator(".sheet.show").count() == 0


def save_unchanged(app, id_):
    app.js(f"openBooking('{id_}')")
    app.page.wait_for_timeout(300)
    app.page.click(f"{SHEET} [data-act='bsave']")


def test_saving_an_unchanged_income_keeps_it(app):
    # The notes on Account open transactions with “edit”, income too
    before = tx(app, "b5")
    save_unchanged(app, "b5")
    t = tx(app, "b5")
    assert t["k"] == "in" and t["p"] == "p_gehalt" and t["v"] == "v_gehalt" and t["c"] == "p_gehalt"
    assert t == before


def test_saving_a_ticked_off_instalment_keeps_it(app):
    app.js("""itemOf('p_urlaub').contracts = [
        {id:'v_u', name:'Holiday standing order', a:200, day:1, every:1, anchor:'2026-01'}];
      state.potTx = state.potTx.filter(q => !(q.k === 'template' && q.pot === 'urlaub'
        && (q.for || monthKey(q.d)) === CUR))""")
    app.act("vmark", p="p_urlaub", v="v_u", m="2026-11")
    tid = app.js("state.tx.find(t => t.p === 'p_urlaub' && t.s === 'manuell').id")
    pot_bookings = f"JSON.stringify(state.potTx.filter(q => q.txId === '{tid}'))"
    before, booked = tx(app, tid), app.js(pot_bookings)
    save_unchanged(app, tid)
    assert tx(app, tid) == before
    assert app.js(pot_bookings) == booked


def test_already_transferred_instalment_is_not_booked_twice(app):
    app.js("state.potTx.push({id:'qh', pot:'urlaub', d:'2026-11-02', a:200, n:'Holiday fund', k:'template'})")
    tid = variable_id(app)
    app.act("edit", id=tid)
    app.page.click(f"{SHEET} [data-act='bpost'][data-p='p_urlaub']")
    app.page.click(f"{SHEET} [data-act='bsave']")
    t = tx(app, tid)
    assert t["k"] == "umb" and t["pot"] == "urlaub"
    assert app.js(f"state.potTx.some(q => q.txId === '{tid}')") is False


def test_transfer_counts_in_the_month_of_the_contract(app):
    # Standing order on the 30th; the booking of 2 November (weekend) counts for October
    app.js("""itemOf('p_urlaub').contracts = [
        {id:'v_u', name:'Holiday standing order', a:200, day:30, every:1, anchor:'2026-01'}];
      state.potTx = state.potTx.filter(q => !(q.k === 'template' && q.pot === 'urlaub' && monthKey(q.d) === '2026-10'));
      state.tx.push({id:'u30', d:'2026-11-02', a:200, c:'fh', n:'Holiday account', s:'bank'})""")
    app.act("edit", id="u30")
    app.page.click(f"{SHEET} [data-act='bpost'][data-p='p_urlaub']")
    app.page.click(f"{SHEET} [data-act='bsave']")
    t = tx(app, "u30")
    assert t["v"] == "v_u"
    assert app.js("state.potTx.find(q => q.txId === 'u30').for") == "2026-10"


def test_paid_from_a_pot_cannot_be_reassigned(app):
    app.js("state.tx.push({id:'ft', d:'2026-11-05', a:80, c:'mo', n:'Garage', s:'bank', from:'auto'})")
    assert app.js("rePostable(state.tx.find(t => t.id === 'ft'))") is False


def test_recurring_merchants_are_told_apart_by_full_name(app):
    # The same first word, different merchants: separate suggestions, dismissed one by one
    app.js("""[['2026-09-03', 30], ['2026-10-03', 30], ['2026-11-03', 30]].forEach(([d, a], i) =>
      state.tx.push({id:'pa' + i, d, a, c:'ak', n:'PayPal Records', s:'bank'}));
      [['2026-09-20', 30], ['2026-10-20', 30], ['2026-11-04', 30]].forEach(([d, a], i) =>
      state.tx.push({id:'pb' + i, d, a, c:'ak', n:'PayPal Bookclub', s:'bank'}))""")
    assert sorted(app.js(RECURRING)) == ["paypal bookclub", "paypal records"]
    app.act("wkopen", m="paypal bookclub")
    app.page.click(f"{SHEET} [data-act='wkno']")
    assert app.js(RECURRING) == ["paypal records"]
