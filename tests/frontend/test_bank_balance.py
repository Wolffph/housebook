"""Closed months take income, fixed costs and saving from the bank. Invented transactions on 12 November 2026."""

from helpers import norm

# Invented bank transactions in October (closed) that differ from plan. The demo already has the salary (3,480 € on
# 28 October) and the rent (30 October) there. Added:
# - income without contract, insurance with a back payment, the loan instalment at month end
# - saving into a pot (k = 'umb') and saving ticked off as "fix" (that's what savings items without a pot look like)
BOOK = """(() => { const k = addM(CUR, -1);
  state.tx.push(
    {id: 'tb2', d: `${k}-15`, a: 40, c: 'p_sonst', k: 'in', p: 'p_sonst', n: 'Refund', s: 'bank'},
    {id: 'tb3', d: `${k}-01`, a: 161, c: 'p_vers', k: 'fix', p: 'p_vers', n: 'Insurance', s: 'bank'},
    {id: 'tb4', d: `${k}-28`, a: 260, c: 'kredit', k: 'fix', p: 'kredit', l: 'l_auto', n: 'Autobank', s: 'bank'},
    {id: 'tb5', d: `${k}-02`, a: 450, c: 'p_depot', k: 'umb', pot: 'depot', p: 'p_depot', n: 'Investments', s: 'bank'},
    {id: 'tb6', d: `${k}-01`, a: 200, c: 'p_urlaub', k: 'fix', p: 'p_urlaub', n: 'Holiday', s: 'manuell'});
  setBalanceCache(null); return k; })()"""

# Planned values by hand, independent of budgetLines() and model()
PLAN = """k => { const g = group => state.items.filter(p => p.g === group).reduce((s, p) => s + planFor(p.id, k), 0);
  return {inc: g('in'), fix: g('fix') + loanInstalments(k), save: g('save'), planVar: sum(planMonth(k))}; }"""


def planned_and_modelled(app, month_code):
    return app.js(f"""(() => {{ const k = {month_code}, x = model(k), plan = ({PLAN})(k);
        return {{closed: isClosed(k),
          model: [x.income, x.fix, x.save], plan: [plan.inc, plan.fix, plan.save]}}; }})()""")


def test_closed_month_follows_the_bank(app):
    k = app.js(BOOK)
    r = app.js(
        """k => { const x = model(k);
        return {income: x.income, fix: x.fix, save: x.save, buffer: x.buffer, spentVar: x.spentVar}; }""",
        k,
    )
    assert abs(r["income"] - (3480 + 40)) < 0.01
    assert abs(r["fix"] - (820 + 161 + 260)) < 0.01  # the rent of 30 October counts in October
    assert abs(r["save"] - (450 + 200)) < 0.01
    assert abs(r["buffer"] - (3520 - 1241 - 650 - r["spentVar"])) < 0.01


def test_month_without_item_transactions_stays_on_plan(app):
    # September: closed, with variable spending, but without any item transaction
    app.js(BOOK)
    r = planned_and_modelled(app, "addM(CUR, -2)")
    assert r["closed"] and r["model"] == r["plan"]


def test_running_month_stays_on_plan(app):
    app.js(BOOK)
    r = planned_and_modelled(app, "CUR")
    assert r["model"] == r["plan"]


def test_plan_and_close_stay_on_plan(app):
    k = app.js(BOOK)
    r = app.js(
        f"""k => {{ const plan = ({PLAN})(k), p = addM(k, -1);
        const expected = endBalance(p) + plan.inc - plan.fix - plan.save - plan.planVar + potTransfers(k)
          - unassignedNet(k);
        return {{target: planTarget(k), expected, shown: e0(expected)}}; }}""",
        k,
    )
    assert abs(r["target"] - r["expected"]) < 0.01
    app.js("k => { state.month = k; }", k)
    app.go("month")
    card = app.page.locator("#view section#month-close").inner_text()
    assert norm(r["shown"]) in norm(card)


def test_year_table_follows_the_bank(app):
    k = app.js(BOOK)
    r = app.js(
        """k => { const i = +k.slice(5, 7) - 1;
        return {i, res: [addM(k, -1), k].map(m => formatWhole(model(m).buffer))}; }""",
        k,
    )
    app.go("year")
    cells = app.page.locator("#ytab tr.res td").all_inner_texts()
    assert [cells[r["i"] - 1], cells[r["i"]]] == r["res"]


def test_first_month_stays_on_plan(app):
    # the first closed month is the starting point before the bank sync: plan, even with single transactions
    r = app.js("""(() => { const k = firstActual();
        state.tx.push({id:'ts1', d:`${k}-28`, a:3480, c:'p_gehalt', k:'in', p:'p_gehalt', n:'Salary', s:'bank'});
        const x = model(k), p = model(k, true);
        return {fix: x.fix, pfix: p.fix, save: x.save, psave: p.save, bank: followsBank(k)}; })()""")
    assert r["bank"] is False and abs(r["fix"] - r["pfix"]) < 0.01 and abs(r["save"] - r["psave"]) < 0.01


def test_rent_without_contract_on_transaction_counts_in_next_month(app):
    # item chosen by hand: the transaction has no t.v, so the contract with the matching amount applies
    r = app.js("""(() => { const x = itemOf('p_wohnen'), v = x.contracts[0], m = addM(CUR, -1);
        const t = {id:'tm1', d: dueDate(v, m), a: 820, c:'p_wohnen', k:'fix', p:'p_wohnen', n:'Example Lettings',
          s:'bank'};
        return {m, got: transactionMonth(t), n: x.contracts.length}; })()""")
    assert r["n"] > 1 and r["got"] == r["m"]
