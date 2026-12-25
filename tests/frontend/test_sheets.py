"""Sheets: sorting transactions one after the other, the transaction sheet, pots.

The open suggestions are listed newest first: pf2, pf5, pf6, pf7, pf8 (12 November), then pf1, pf3, pf4 (11 November).
"""

import pytest

ORDER = ["pf2", "pf5", "pf6", "pf7", "pf8", "pf1", "pf3", "pf4"]
FIELD_FOCUSED = "!!(document.activeElement && document.activeElement.matches('input,select,textarea'))"


def txt(s):
    return s.replace("\xa0", " ")


def sheet(app):
    return txt(app.page.locator("#sheet").inner_text())


def title(app):
    return app.page.locator("#sheet-title").inner_text()


def open_sorting(app, id_=None):
    app.act("verify", **({"id": id_} if id_ else {}))
    app.page.wait_for_timeout(100)


def tap(app, selector):
    app.page.locator(f"#sheet {selector}").first.click()
    app.page.wait_for_timeout(420)


def undo(app):
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(400)


def open_ids(app):
    return app.js("state.pending.map(p => p.id)")


def counter(app):
    return app.page.locator("#sheet .transaction .from").inner_text()


def main_button(app):
    return app.page.locator("#sheet [data-act='pok']").inner_text()


def current(app):
    return app.js("draft && draft.type === 'verify' ? draft.id : null")


def budget_line(app):
    return txt(app.page.locator("#pbudget").inner_text())


def test_starts_with_the_newest_and_everything_needed_to_decide(app):
    open_sorting(app)
    assert current(app) == "pf2" and title(app) == "Sort transactions" and counter(app) == "1 of 8"
    s = sheet(app)
    assert "Lieferando" in s and "€24.90" in s and "Today, current account" in s and "AI suggestion." in s
    assert "What was this for?" in s
    assert app.page.locator("#sheet .sheet-head button").get_attribute("aria-label") == "Close"
    assert app.page.locator("#sheet [data-act='pCategory']").count() == app.js("active().length")
    assert app.page.locator("#sheet [data-act='pCategory'][aria-pressed='true']").get_attribute("data-c") == "rc"
    # The main button names the choice; the categories are keys in their tone
    assert main_button(app) == "Restaurants"
    assert app.page.locator("#sheet .keypad .key.t-" + app.js("tone('rc')") + "[data-c='rc']").count() == 1
    assert app.js(FIELD_FOCUSED) is False


def test_budget_line_calculates_like_the_category(app):
    open_sorting(app, "pf4")
    r = app.js("""(() => { const c = categoryFigures(CUR).find(c => c.id === 'mo');
        return {left: c.plan - c.spent - 89.9, e: e0(Math.abs(c.plan - c.spent - 89.9))}; })()""")
    line = budget_line(app)
    assert txt(r["e"]) in line and ("over budget" in line) == (r["left"] < 0)
    # Another category is only selected, nothing is booked yet
    tap(app, "[data-act='pCategory'][data-c='fh']")
    assert app.page.locator("#pbudget").inner_text().startswith("Leisure")
    assert "pf4" in open_ids(app) and current(app) == "pf4"
    tap(app, "[data-act='pok']")
    assert app.js("state.tx.find(t => t.id === 'pf4').c") == "fh"


def test_confirming_leaves_what_the_category_announced(app):
    """The amount announced before confirming is what the category ring shows afterwards, even if more waits there."""
    p = app.js("""(() => { const p = state.pending.find(p => pendingKind(p) === 'var' && pendingCategory(p) === 'rc');
        return {id: p.id, a: p.a}; })()""")
    app.js("id => openCheck(id)", p["id"])
    free = txt(app.js("e0(projectMonthEnd().openByCategory.rc)"))
    assert budget_line(app) == f"Restaurants: after this you have {free}."
    # Another category: the amount still comes off there
    app.page.click("#sheet [data-act='pCategory'][data-c='lm']")
    groceries = txt(app.js("a => e0(projectMonthEnd().openByCategory.lm - a)", p["a"]))
    assert budget_line(app) == f"Groceries: after this you have {groceries}."
    app.page.click("#sheet [data-act='pCategory'][data-c='rc']")
    app.page.click("#sheet [data-act='pok']")
    app.page.wait_for_timeout(500)
    app.js("closeSheet(); location.hash = '#month'")
    app.page.wait_for_timeout(400)
    assert f", {free} left of " in txt(app.page.locator("#view .ring[data-c='rc']").get_attribute("aria-label"))


def test_confirm_books_exactly_this_one_and_shows_the_next(app):
    open_sorting(app)
    top = app.page.locator("#sheet").bounding_box()["y"]
    tap(app, "[data-act='pok']")
    assert "pf2" not in open_ids(app) and len(open_ids(app)) == 7
    assert current(app) == "pf5" and counter(app) == "1 of 7"
    assert app.js("state.tx.find(t => t.id === 'pf2').c") == "rc"
    assert "Undo" in app.page.locator("#toast").inner_text()
    # The sheet does not move down, and the toast covers no button
    assert app.page.locator("#sheet").bounding_box()["y"] <= top + 1
    toast, button = (
        app.page.locator("#toast").bounding_box(),
        app.page.locator("#sheet [data-act='pok']").bounding_box(),
    )
    assert toast["y"] + toast["height"] < button["y"]


def test_double_tap_does_not_confirm_the_next_one(app):
    open_sorting(app)
    app.page.wait_for_timeout(400)
    app.page.locator("#sheet [data-act='pok']").dblclick()
    app.page.wait_for_timeout(400)
    assert len(open_ids(app)) == 7 and current(app) == "pf5"


def test_without_a_suggestion_choose_first(app):
    open_sorting(app, "pf7")
    assert app.page.locator("#sheet [data-act='pCategory'][aria-pressed='true']").count() == 0
    assert app.page.locator("#sheet [data-act='pok']").is_disabled()
    tap(app, "[data-act='pCategory'][data-c='hd']")
    assert app.page.locator("#sheet [data-act='pok']").is_enabled()
    tap(app, "[data-act='pok']")
    assert app.js("state.tx.find(t => t.id === 'pf7').c") == "hd" and current(app) == "pf8"


def test_fixed_payment_in_one_sentence(app):
    open_sorting(app, "pf3")
    s = sheet(app)
    assert app.page.locator("#sheet [data-act='pCategory']").count() == 0
    assert "Counts as " in s and "Recognised from the contract." in s
    tap(app, "[data-act='pok']")
    t = app.js("state.tx.find(t => t.id === 'pf3')")
    assert t["k"] == "fix" and t["v"] == "v_gym"


def test_transaction_entered_by_hand_is_merged(app):
    app.js("state.tx.push({id: 'hand', d: '2026-11-10', a: 54.2, c: 'rc', n: 'Shopping'})")
    open_sorting(app, "pf1")
    assert "Already booked as “Shopping” on 10 November" in sheet(app)
    assert app.page.locator("#sheet [data-act='pok']").count() == 0
    tap(app, "[data-act='pmerge']")
    assert app.js("state.tx.find(t => t.id === 'hand').ref") == "pf1"
    assert "pf1" not in open_ids(app) and current(app) == "pf3"


def test_saving_instalment_with_another_amount_asks(app):
    app.js("""state.pending.splice(0, state.pending.length, {id: 'pb1', d: '2026-11-10', a: 180, n: 'Holiday account',
            k: 'save', p: 'p_urlaub', pot: 'urlaub', dir: 'out', src: 'vertrag'});
        state.potTx = state.potTx.filter(
            q => !(q.k === 'template' && q.pot === 'urlaub' && (q.for || monthKey(q.d)) === CUR))""")
    open_sorting(app)
    s = sheet(app)
    assert "Planned: €200, received: €180." in s and "goes to Holiday account" in s
    assert counter(app) == "1 of 1" and main_button(app) == "Looks right"


def test_refund_and_transfer_are_chosen_in_the_sheet(app):
    open_sorting(app, "pf6")
    assert app.page.locator("#sheet [data-act='pok']").is_disabled()
    assert app.page.locator("#sheet [data-act='spreadRefund']").count() == 1
    tap(app, "[data-act='pCategory'][data-c='mo']")
    tap(app, "[data-act='pok']")
    t = app.js("state.tx.find(t => t.id === 'pf6')")
    assert t["a"] == -120.5 and t["c"] == "mo"
    open_sorting(app, "pf5")
    assert app.page.locator("#sheet [data-act='pok']").is_disabled()
    tap(app, "[data-act='pCategory'][data-pot='urlaub']")
    tap(app, "[data-act='pok']")
    assert app.js("state.tx.find(t => t.id === 'pf5').pot") == "urlaub"


def test_something_else_moves_straight_on(app):
    open_sorting(app, "pf2")
    tap(app, "[data-act='pmore']")
    assert app.page.locator("#sheet [data-act='pm-cat']").count() == 0  # the categories are already in the sheet
    tap(app, ".sheet-head [data-act='verify']")  # back
    assert current(app) == "pf2"
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pas'][data-k='ign']")
    assert app.js("state.tx.find(t => t.id === 'pf2').k") == "ign" and current(app) == "pf5"
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pm-pot']")
    tap(app, "[data-act='pchoose'][data-pot='depot']")
    assert app.js("state.tx.find(t => t.id === 'pf5').pot") == "depot" and current(app) == "pf6"


def test_creating_a_contract_moves_on(app):
    open_sorting(app, "pf7")
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pm-contract']")
    tap(app, "[data-act='pchoose'][data-p='p_abos']")
    tap(app, "[data-act='vsave']")
    assert "pf7" not in open_ids(app) and current(app) == "pf8"


def test_splitting_moves_on_afterwards(app):
    open_sorting(app, "pf1")
    tap(app, "[data-act='pCategory'][data-c='hd']")
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pm-split']")
    assert app.js("draft.type") == "split"
    assert app.js("state.tx.find(t => t.id === 'pf1').c") == "hd"  # the chosen category applies
    app.page.fill("#sheet [data-sp='a'][data-i='0']", "10")
    app.page.select_option("#sheet [data-sp='c'][data-i='0']", "rc")
    tap(app, "#spsave")
    assert app.js("partsOf('pf1').length") == 1 and current(app) == "pf3"


def test_leaving_the_split_moves_on_too(app):
    open_sorting(app, "pf1")
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pm-split']")
    tap(app, ".sheet-head [data-act='verify']")
    assert current(app) == "pf3" and app.js("partsOf('pf1').length") == 0


def test_undo_shows_the_transaction_again(app):
    open_sorting(app)
    tap(app, "[data-act='pok']")
    undo(app)
    assert len(open_ids(app)) == 8 and current(app) == "pf2" and counter(app) == "1 of 8"
    assert app.js("state.tx.some(t => t.id === 'pf2')") is False
    # after a choice from the menu too
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pas'][data-k='ign']")
    undo(app)
    assert current(app) == "pf2" and len(open_ids(app)) == 8


def test_undoing_the_last_one_reopens_the_sheet(app):
    app.js("state.pending.splice(0, state.pending.length, ...state.pending.filter(p => p.id === 'pf1')); rerender()")
    open_sorting(app)
    tap(app, "[data-act='pok']")
    assert app.js("draft") is None and app.page.locator(".sheet.show").count() == 0
    undo(app)
    assert current(app) == "pf1"


def test_undo_after_closing_opens_nothing(app):
    open_sorting(app)
    tap(app, "[data-act='pok']")
    tap(app, ".sheet-head [data-act='close']")
    undo(app)
    assert app.js("draft") is None and len(open_ids(app)) == 8
    # Outside sorting, a choice does not lead into it
    app.act("pmore", id="pf1")
    tap(app, "[data-act='pas'][data-k='ign']")
    assert app.js("draft") is None


def test_skipping_changes_nothing(app):
    open_sorting(app)
    for expected in ORDER[1:] + ORDER[:1]:
        tap(app, "[data-act='pskip']")
        assert current(app) == expected
    assert len(open_ids(app)) == 8


def test_offers_the_safe_ones_first_and_then_goes_on(app):
    n = app.js("safePending().length")
    open_sorting(app)
    assert f"{n} safe: confirm all at once" in sheet(app)
    tap(app, "[data-act='psafe']")
    tap(app, "[data-act='pall']")
    assert len(open_ids(app)) == 8 - n and current(app) == "pf2"
    assert "safe: confirm all" not in sheet(app)
    undo(app)
    assert len(open_ids(app)) == 8 and current(app) == "pf2"


@pytest.mark.parametrize(
    "opener",
    [
        "openBooking(state.tx.find(t => !t.k && !t.of).id)",
        "openSplit(state.tx.find(t => !t.k && !t.of && t.a > 0).id)",
        "openPot('urlaub')",
        "openTransfer()",
        "openMerchant('Rewe')",
        "openPendingMenu('pf1')",
        "openSafe()",
        "openTxInfo(state.tx.find(t => t.k === 'in' && !t.of).id)",
        "openRule('Rewe')",
    ],
)
def test_opening_shows_no_keyboard_and_nothing_overflows(app, opener):
    app.page.set_viewport_size({"width": 360, "height": 740})
    app.js(opener)
    app.page.wait_for_timeout(450)
    assert app.js(FIELD_FOCUSED) is False
    overflowing = """[...document.querySelectorAll('#sheet *')]
        .filter(e => !e.closest('.scroll,svg') && e.getBoundingClientRect().right > 361)
        .map(e => e.outerHTML.slice(0, 80))"""
    assert app.js(overflowing) == []
    too_small = app.js("""[...document.querySelectorAll('#sheet button, #sheet a')]
        .filter(e => e.getBoundingClientRect().height && e.getBoundingClientRect().height < 43.5)
        .map(e => e.outerHTML.slice(0, 80))""")
    assert too_small == []


def test_transaction_note_can_be_dismissed(app):
    tid = app.js("[...anomalies()].find(([, a]) => a.type === 'dup')[0]")
    app.act("edit", id=tid)
    assert "Duplicate?" in sheet(app)
    assert txt(app.page.locator("#sheet [data-act='anomok']").inner_text()) == "It’s fine"
    tap(app, "[data-act='anomok']")
    assert app.js(f"!!state.anomOk['{tid}']")


def test_pot_has_no_icon_choice_and_a_short_history(app):
    app.js("""for (let i = 1; i < 12; i++) state.potTx.push(
        {id: 'x' + i, pot: 'urlaub', d: '2026-10-' + String(i).padStart(2, '0'), a: 1, k: 'korr', n: 'Test ' + i})""")
    n = app.js("potEntries('urlaub').length")
    icon = app.js("potOf('urlaub').icon")
    app.act("pot", p="urlaub")
    assert app.page.locator("#sheet [data-act='poticon']").count() == 0
    assert app.page.locator("#pot-history .row").count() == 6
    tap(app, "[data-act='potAll']")
    assert app.page.locator("#pot-history .row").count() == n
    tap(app, "[data-act='potsave']")
    assert app.js("potOf('urlaub').icon") == icon


def test_rule_without_an_earlier_variable_transaction(app):
    app.js("openRule('Unknown')")
    assert "Unknown" in sheet(app)


def test_card_has_a_stack_behind_it(app):
    open_sorting(app)
    assert app.page.locator("#sheet .stack.double .transaction .sym.mono").inner_text() == "L"
    app.js("""state.pending.splice(0, state.pending.length, ...state.pending.filter(p => p.id === 'pf2'));
        closeSheet(); openCheck()""")
    assert app.page.locator("#sheet .stack.double, #sheet .stack.single").count() == 0


def test_always_sort_like_this_writes_the_rule_and_takes_it_back(app):
    rule = "state.rules.Lieferando"
    open_sorting(app, "pf2")
    switch = app.page.locator("#sheet [data-act='pAlways']")
    assert "Lieferando: always sort like this" in switch.inner_text()
    assert switch.get_attribute("aria-checked") == "false"
    tap(app, "[data-act='pAlways']")
    assert switch.get_attribute("aria-checked") == "true" and app.js(rule) is None  # only on confirming
    tap(app, "[data-act='pCategory'][data-c='lm']")
    assert switch.get_attribute("aria-checked") == "true" and main_button(app) == "Groceries"
    tap(app, "[data-act='pok']")
    assert app.js(rule) == "lm"
    undo(app)
    assert app.js(rule) is None and "pf2" in open_ids(app)
    # If the rule exists the switch is on. A one-off other choice switches it off and leaves the rule
    app.js(f"{rule} = 'rc'; closeSheet(); openCheck('pf2')")
    app.page.wait_for_timeout(400)
    assert switch.get_attribute("aria-checked") == "true"
    tap(app, "[data-act='pCategory'][data-c='lm']")
    assert switch.get_attribute("aria-checked") == "false"
    tap(app, "[data-act='pok']")
    assert app.js(f"[{rule}, state.tx.find(t => t.id === 'pf2').c]") == ["rc", "lm"]
    undo(app)
    # Switched off by hand and confirmed removes it
    app.js("closeSheet(); openCheck('pf2')")
    app.page.wait_for_timeout(400)
    tap(app, "[data-act='pAlways']")
    tap(app, "[data-act='pok']")
    assert app.js(rule) is None and app.js("state.tx.find(t => t.id === 'pf2').c") == "rc"


def test_switching_always_back_and_forth_keeps_another_rule(app):
    app.js("state.rules.Lieferando = 'rc'")
    open_sorting(app, "pf2")
    tap(app, "[data-act='pCategory'][data-c='lm']")
    tap(app, "[data-act='pAlways']")
    tap(app, "[data-act='pAlways']")
    tap(app, "[data-act='pok']")
    assert app.js("[state.rules.Lieferando, state.tx.find(t => t.id === 'pf2').c]") == ["rc", "lm"]


def test_renaming_keeps_the_link_to_the_bank(app):
    app.js("state.pending.find(p => p.id === 'pf2').ref = 'bankref-1'")
    open_sorting(app, "pf2")
    assert not app.page.locator("#pname").is_visible()
    tap(app, "[data-act='pname']")
    app.page.fill("#pname", "Pizza night")
    assert app.page.locator("#sheet .transaction .t1").inner_text() == "Pizza night"
    tap(app, "[data-act='pname']")  # closing discards nothing
    assert not app.page.locator("#pname").is_visible()
    assert app.page.locator("[data-act='pname'] .value").inner_text() == "Pizza night"
    tap(app, "[data-act='pAlways']")
    tap(app, "[data-act='pok']")
    booked = app.js("(t => [t.n, t.ref, t.c])(state.tx.find(t => t.id === 'pf2'))")
    assert booked == ["Pizza night", "bankref-1", "rc"]
    # The rule still applies to the merchant, not to the new name
    assert app.js("[state.rules.Lieferando, state.rules.Pizza || null]") == ["rc", None]
    assert app.js("check.name") is None  # the next transaction starts with its own name


def test_something_else_uses_the_same_keys(app):
    open_sorting(app, "pf3")
    tap(app, "[data-act='pmore']")
    tap(app, "[data-act='pm-cat']")
    assert app.page.locator("#sheet .keypad .key[data-act='pchoose']").count() == app.js("active().length")
    tap(app, ".key[data-c='fh']")
    assert app.js("state.tx.find(t => t.id === 'pf3').c") == "fh"


@pytest.mark.parametrize("width", [360, 402])
def test_toast_leaves_the_close_button_free(app, width):
    app.page.set_viewport_size({"width": width, "height": 740})
    open_sorting(app)
    tap(app, "[data-act='pok']")
    toast = app.page.locator("#toast").bounding_box()
    close = app.page.locator("#sheet .sheet-head [data-act='close']").bounding_box()
    assert toast["x"] + toast["width"] <= close["x"] or toast["y"] + toast["height"] <= close["y"]
