"""Transfers into pots from the bank transaction of the standing order."""

# The holiday pot gets a standing order of €200
SETUP = """(() => {
  itemOf('p_urlaub').contracts = [
    {id: 'v_u', name: 'Holiday standing order', a: 200, day: %(day)s, every: 1, anchor: '2026-01'}];
  state.potTx = state.potTx.filter(
    t => !(t.k === 'template' && t.pot === 'urlaub' && (t.for || monthKey(t.d)) === CUR));
  state.pending = state.pending.filter(p => p.p !== 'p_urlaub');
})()"""
ASKS_FOR_TRANSFER = "pendingSavingTransfers().some(t => t.pot === 'urlaub')"
BOOKED = "state.potTx.filter(t => t.k === 'template' && t.pot === 'urlaub' && (t.for || monthKey(t.d)) === CUR)"


def add_standing_order(app, day=10):
    app.js(SETUP % {"day": day})


def add_bank_suggestion(app, a):
    app.js(f"""state.pending.push({{id: 'pb1', d: CUR + '-10', a: {a}, n: 'Holiday account', k: 'save', p: 'p_urlaub',
        v: 'v_u', pot: 'urlaub', dir: 'out', src: 'vertrag'}})""")


def test_matching_amount_is_transferred_automatically(app):
    add_standing_order(app)
    add_bank_suggestion(app, 200)
    assert app.js("autoSavings()") == 1
    assert app.js("state.pending.some(p => p.id === 'pb1')") is False
    assert app.js("state.potTx.some(t => t.k === 'template' && t.pot === 'urlaub' && t.for === CUR && t.a === 200)")
    assert app.js("state.tx.find(t => t.id === 'pb1').k") == "umb"
    assert app.js(ASKS_FOR_TRANSFER) is False


def test_different_amount_asks_first(app):
    add_standing_order(app)
    add_bank_suggestion(app, 180)
    assert app.js("autoSavings()") == 0
    assert app.js("state.pending.some(p => p.id === 'pb1')")
    task = app.js("tasks().find(t => t.t.includes('Holiday fund'))")
    assert task and "180" in task["t"] and "200" in task["t"]
    assert "instead of" in app.js("pendingText(state.pending.find(p => p.id === 'pb1')).what")
    assert app.js(ASKS_FOR_TRANSFER) is False  # no second task for the same transfer


def test_transfer_task_waits_for_the_standing_order(app):
    # Due on 10 November: no task until five days later
    add_standing_order(app, day=10)
    assert app.js(ASKS_FOR_TRANSFER) is False
    # Due on 1 November and not arrived: the task shows
    add_standing_order(app, day=1)
    assert app.js(ASKS_FOR_TRANSFER)


def test_without_standing_order_the_task_shows(app):
    app.js(f"""itemOf('p_urlaub').contracts = [];
        state.potTx = state.potTx.filter(t => !{BOOKED}.includes(t))""")
    assert app.js(ASKS_FOR_TRANSFER)


def test_no_second_transfer(app):
    add_standing_order(app)
    # Already transferred by hand through the task, then the bank transaction arrives
    app.js("state.potTx.push({id: 'qh', pot: 'urlaub', d: TODAY, a: 200, n: 'Holiday fund', k: 'template'})")
    add_bank_suggestion(app, 200)
    assert app.js("autoSavings()") == 0
    assert app.js(f"{BOOKED}.length") == 1


def test_compares_with_the_amount_of_the_due_contract(app):
    add_standing_order(app)
    app.js("""itemOf('p_urlaub').contracts.push(
        {id: 'v_j', name: 'Annual bonus', a: 500, day: 15, every: 12, anchor: CUR})""")
    add_bank_suggestion(app, 200)
    assert app.js("autoSavings()") == 1
