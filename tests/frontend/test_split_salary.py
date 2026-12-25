"""Splitting the salary: an income contract with “fixed pay as planned, rest as <item>”.

The demo has Base salary (plan €3,480, contract “Salary” with the rest going to Variable pay) and Variable pay.
"""

import re

SHEET = ".sheet"
# An invented salary payment suggested by the bank sync
SUGGESTION = """([id, d, a, p, v]) => { state.pending.push({id, d, a, n: 'Example AG', s: 'bank', k: 'in', dir: 'in',
    src: 'vertrag', p, v, c: p, ref: 'ref-' + id}); rerender(); }"""
SAFE_IDS = "safePending().map(p => p.id)"
SALARY_CONTRACT = "contractOf(itemOf('p_gehalt'), 'v_gehalt')"
# A second contract on Variable pay that recognises the same transfer as the salary contract
SECOND_CONTRACT = """itemOf('p_var').contracts = [{id: 'v_var2', name: 'Award', day: 28, every: 1, anchor: '2026-01',
    match: 'example ag salary'}]"""


def txt(s):
    return re.sub("[\xa0\u202f]", " ", s)


def tx(app, id_):
    return app.js(f"state.tx.find(t => t.id === '{id_}') || null")


def parts(app, id_):
    return app.js(f"state.tx.filter(t => t.of === '{id_}')")


def suggest(app, id_, a, d="2026-11-26", p="p_gehalt", v="v_gehalt"):
    app.js(SUGGESTION, [id_, d, a, p, v])


def split_of(app, id_):
    """How the app says it will split the suggestion"""
    return txt(app.js(f"pendingText(state.pending.find(p => p.id === '{id_}')).split"))


def confirm(app, id_):
    """Confirms a suggestion the way a user does: open it and accept it"""
    app.act("verify", id=id_)
    app.page.click(f"{SHEET} [data-act='pok']")
    app.page.wait_for_timeout(300)


def undo(app):
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)


def test_demo_salary_has_a_rest_item(app):
    assert app.js(f"{SALARY_CONTRACT}.rest") == "p_var"
    rest_parts = app.js("state.tx.filter(t => t.of && t.k === 'in')")
    assert len(rest_parts) == 1 and rest_parts[0]["p"] == "p_var" and rest_parts[0]["a"] == 150
    main = tx(app, rest_parts[0]["of"])
    assert main["p"] == "p_gehalt" and main["a"] == 3480 and main["ta"] == 3630


def test_rest_option_only_for_income_contracts(app):
    app.js("openContract('p_gehalt', 'v_gehalt')")
    select = app.page.locator(f"{SHEET} #vrest")
    assert select.count() == 1 and select.input_value() == "p_var"
    values = select.locator("option").evaluate_all("os => os.map(o => o.value)")
    assert values[0] == "" and "p_var" in values and "p_gehalt" not in values and "p_wohnen" not in values
    assert "Fixed pay as planned, rest as Variable pay" in select.inner_text()
    # Switch the option off and save, undo brings it back
    select.select_option("")
    app.page.click(f"{SHEET} [data-act='vsave']")
    assert "rest" not in app.js(SALARY_CONTRACT)
    undo(app)
    assert app.js(f"{SALARY_CONTRACT}.rest") == "p_var"
    # A fixed cost contract has no rest option
    app.js("openContract('p_wohnen', 'v_miete')")
    assert app.page.locator(f"{SHEET} #vrest").count() == 0


def test_suggestion_shows_and_books_the_split(app):
    # The fixed pay is the plan in the payment month: €3,500 in November with its one-off
    app.js("planOf('p_gehalt').outliers.push({m: '2026-11', a: 3500})")
    suggest(app, "pg1", 4000)
    app.act("verify", id="pg1")
    line = app.page.locator(f"{SHEET} p", has_text="Will be split")
    # The whole sentence, not cut off on a phone
    assert txt(line.inner_text()) == "Will be split: €3,500 Base salary + €500 Variable pay."
    assert line.evaluate("e => e.scrollWidth <= e.clientWidth")
    app.page.click(f"{SHEET} [data-act='pok']")
    app.page.wait_for_timeout(300)
    t = tx(app, "pg1")
    assert (t["k"], t["p"], t["v"], t["a"], t["ta"]) == ("in", "p_gehalt", "v_gehalt", 3500, 4000)
    [q] = parts(app, "pg1")
    assert (q["k"], q["p"], q["c"], q["a"], q["d"], q["s"]) == ("in", "p_var", "p_var", 500, "2026-11-26", "teil")
    assert app.js("[actualForItem('p_gehalt', '2026-11'), actualForItem('p_var', '2026-11')]") == [3500, 500]
    assert "Variable pay" in txt(app.page.locator("#toast").inner_text())
    # Undo: the suggestion is back, no transaction and no part
    undo(app)
    assert tx(app, "pg1") is None and parts(app, "pg1") == []
    assert app.js("state.pending.some(p => p.id === 'pg1')") is True


def test_amount_up_to_fixed_pay_stays_base_salary(app):
    suggest(app, "pg2", 3400)
    assert split_of(app, "pg2") == ""
    confirm(app, "pg2")
    t = tx(app, "pg2")
    assert t["a"] == 3400 and t["p"] == "p_gehalt" and "ta" not in t and parts(app, "pg2") == []


def test_second_contract_with_the_same_keyword(app):
    # The suggestion arrived before the option was set and hangs on the second contract: the one with a rest wins
    app.js(SECOND_CONTRACT)
    suggest(app, "pg3", 4000, p="p_var", v="v_var2")
    assert split_of(app, "pg3") == "€3,480 Base salary + €520 Variable pay"
    confirm(app, "pg3")
    t = tx(app, "pg3")
    assert (t["p"], t["v"], t["a"]) == ("p_gehalt", "v_gehalt", 3480)
    assert [(q["p"], q["a"]) for q in parts(app, "pg3")] == [("p_var", 520)]
    # The contract sheet names the redundant second contract and deletes it only on a tap
    app.js("openContract('p_gehalt', 'v_gehalt')")
    sheet = txt(app.page.locator(SHEET).inner_text())
    assert "Award" in sheet and "redundant" in sheet
    assert app.js("itemOf('p_var').contracts.length") == 1
    app.page.click(f"{SHEET} [data-act='vrestdel']")
    assert app.js("itemOf('p_var').contracts.length") == 0
    assert app.page.locator(f"{SHEET} #vrest").count() == 1  # the contract sheet stays open
    assert app.page.locator(f"{SHEET} [data-act='vrestdel']").count() == 0
    undo(app)
    assert app.js("itemOf('p_var').contracts.length") == 1


def test_safe_suggestions_are_split(app):
    suggest(app, "pg4", 4000)
    assert "pg4" in app.js(SAFE_IDS)
    app.js("openSafe()")
    assert "€3,480 Base salary + €520 Variable pay" in txt(app.page.locator(SHEET).inner_text())
    app.page.click(f"{SHEET} [data-act='pall']")
    app.page.wait_for_timeout(300)
    assert tx(app, "pg4")["a"] == 3480 and [q["a"] for q in parts(app, "pg4")] == [520]


def test_new_contract_with_rest_from_a_suggestion(app):
    # “Regular income” in the menu of a suggestion: creating a contract with a rest and ticking it off splits at once
    app.js("itemOf('p_gehalt').contracts = []")
    suggest(app, "pg5", 4000, p="", v="")
    app.js("state.pending.find(p => p.id === 'pg5').k = 'gut'")
    app.act("pm-contract", id="pg5")
    app.page.click(f"{SHEET} [data-act='pchoose'][data-p='p_gehalt']")
    app.page.wait_for_timeout(300)
    app.page.select_option(f"{SHEET} #vrest", "p_var")
    app.page.click(f"{SHEET} [data-act='vsave']")
    app.page.wait_for_timeout(300)
    t = tx(app, "pg5")
    assert t["p"] == "p_gehalt" and t["a"] == 3480 and [q["a"] for q in parts(app, "pg5")] == [520]


def test_split_can_be_changed_and_removed_in_the_transaction_sheet(app):
    suggest(app, "pg6", 4000)
    confirm(app, "pg6")
    app.act("txk", id="pg6")
    sheet = txt(app.page.locator(SHEET).inner_text())
    assert "€4,000.00" in sheet and "Variable pay" in sheet
    assert app.page.locator(f"{SHEET} #split-remainder").input_value() == "520"
    app.page.fill(f"{SHEET} #split-remainder", "800")
    app.page.click(f"{SHEET} [data-act='gsplit']")
    app.page.wait_for_timeout(300)
    assert tx(app, "pg6")["a"] == 3200 and [q["a"] for q in parts(app, "pg6")] == [800]
    # The part opens the sheet of the salary transaction
    part_id = parts(app, "pg6")[0]["id"]
    app.act("txk", id=part_id)
    assert app.js("draft && draft.id") == "pg6" and app.page.locator(f"{SHEET} #split-remainder").count() == 1
    app.page.click(f"{SHEET} [data-act='gunsplit']")
    app.page.wait_for_timeout(300)
    t = tx(app, "pg6")
    assert t["a"] == 4000 and "ta" not in t and parts(app, "pg6") == []
    undo(app)
    assert tx(app, "pg6")["a"] == 3200 and [q["a"] for q in parts(app, "pg6")] == [800]


def test_booked_salary_can_be_split_afterwards(app):
    # October’s salary (b5) arrived before the option: split it in its sheet, suggested is amount minus fixed pay
    app.js("state.tx.find(t => t.id === 'b5').a = 3600")
    app.act("txk", id="b5")
    assert app.page.locator(f"{SHEET} #split-remainder").input_value() == "120"
    app.page.click(f"{SHEET} [data-act='gsplit']")
    app.page.wait_for_timeout(300)
    assert tx(app, "b5")["a"] == 3480 and [(q["p"], q["a"]) for q in parts(app, "b5")] == [("p_var", 120)]


def test_deleting_takes_the_part_along(app):
    suggest(app, "pg7", 4000)
    confirm(app, "pg7")
    app.act("txk", id="pg7")
    app.page.click(f"{SHEET} [data-act='txkdel']")
    app.page.wait_for_timeout(300)
    assert tx(app, "pg7") is None and parts(app, "pg7") == []
    undo(app)
    assert tx(app, "pg7")["a"] == 3480 and len(parts(app, "pg7")) == 1


def test_part_counts_in_the_month_of_the_salary(app):
    # Salary of the 30th for October, booked on 2 November because of the weekend: the rest counts in October too
    r = app.js("""(() => { const x = itemOf('p_gehalt');
        x.contracts = [{id: 'v_g2', name: 'Salary', day: 30, every: 1, anchor: '2026-01', match: 'example ag salary',
            rest: 'p_var'}];
        state.tx = state.tx.filter(t => t.p !== 'p_gehalt' && t.p !== 'p_var');
        state.tx.push(
            {id: 'tg1', d: '2026-11-02', a: 3480, ta: 4000, c: 'p_gehalt', k: 'in', p: 'p_gehalt', v: 'v_g2',
                n: 'Example AG', s: 'bank'},
            {id: 'tg1-r', d: '2026-11-02', a: 520, c: 'p_var', k: 'in', p: 'p_var', n: 'Example AG', s: 'teil',
                of: 'tg1'});
        return {m: transactionMonth(state.tx.find(t => t.id === 'tg1-r')), actual: actualForItem('p_var', '2026-10'),
            nov: actualForItem('p_var', '2026-11')}; })()""")
    assert r["m"] == "2026-10" and r["actual"] == 520 and r["nov"] == 0


# ---------- Edge cases ----------


def test_redirects_even_if_the_second_contract_is_gone(app):
    # The suggestion came in on a second contract that has been deleted since (v is orphaned). The merchant knows the
    # contract with a rest from earlier salaries (b5): redirect and split, also through “safe suggestions”
    suggest(app, "pg11", 4000, p="p_var", v="v_gone")
    assert split_of(app, "pg11") == "€3,480 Base salary + €520 Variable pay"
    assert "pg11" in app.js(SAFE_IDS)
    app.act("pall")
    t = tx(app, "pg11")
    assert (t["p"], t["v"], t["a"]) == ("p_gehalt", "v_gehalt", 3480)
    assert [q["a"] for q in parts(app, "pg11")] == [520]


def test_orphaned_contract_without_rest_is_not_safe(app):
    app.js(f"delete {SALARY_CONTRACT}.rest")
    suggest(app, "pg12", 4000, p="p_var", v="v_gone")
    assert "pg12" not in app.js(SAFE_IDS)


def test_fixed_pay_minus_salary_already_booked(app):
    # €3,000 of base salary already arrived in November: the second transfer first fills up the fixed pay (€480)
    app.js("""state.tx.push({id: 'tgx', d: '2026-11-25', a: 3000, c: 'p_gehalt', k: 'in', p: 'p_gehalt', v: 'v_gehalt',
        n: 'Example AG', s: 'bank'})""")
    suggest(app, "pg13", 1000)
    assert split_of(app, "pg13") == "€480 Base salary + €520 Variable pay"
    confirm(app, "pg13")
    assert tx(app, "pg13")["a"] == 480 and [q["a"] for q in parts(app, "pg13")] == [520]
    # Fixed pay reached: a further transfer goes to the rest item entirely
    suggest(app, "pg14", 300)
    confirm(app, "pg14")
    t = tx(app, "pg14")
    assert (t["p"], t["a"]) == ("p_var", 300) and "ta" not in t and parts(app, "pg14") == []


def test_no_split_with_two_contracts_without_amount(app):
    # The plan can’t be assigned to one of two contracts without an amount, so there is no split
    app.js("""itemOf('p_gehalt').contracts.push({id: 'v_g3', name: 'Allowance', day: 15, every: 1, anchor: '2026-01',
        match: 'allowance'})""")
    suggest(app, "pg15", 4000)
    assert split_of(app, "pg15") == ""
    confirm(app, "pg15")
    assert tx(app, "pg15")["a"] == 4000 and parts(app, "pg15") == []


def test_explicit_choice_is_not_redirected(app):
    # A chosen item or contract counts, even with the same keyword as the contract with a rest
    app.js(SECOND_CONTRACT)
    suggest(app, "pg16", 4000, p="p_var", v="v_var2")
    app.js("confirmPending('pg16', {k: 'in', p: 'p_var', v: 'v_var2'})")
    t = tx(app, "pg16")
    assert (t["p"], t["v"], t["a"]) == ("p_var", "v_var2", 4000) and parts(app, "pg16") == []


def test_live_part_is_sent_only_after_confirmation(app):
    suggest(app, "pl1", 4000)
    suggest(app, "pl2", 4000, d="2026-12-28")  # its own month: pl1 already counts locally in November
    calls = app.js("""async () => { setAppMode('live'); await Sync.openOutbox(); const calls = []; let fail = true;
        const error = fields => Promise.reject(Object.assign(new Error('failed'), fields));
        Api.get = () => error({network: true});
        Api.post = (p, b) => { calls.push('post ' + p); return fail ? error({status: 400}) : Promise.resolve(b); };
        Api.put = (p, b) => { calls.push('put ' + p); return Promise.resolve({version: 1}); };
        Api.del = p => { calls.push('del ' + p); return Promise.resolve(null); };
        const pause = () => new Promise(r => setTimeout(r, 100));
        confirmPending('pl1', {quiet: true}); await pause();
        fail = false; confirmPending('pl2', {quiet: true}); await pause();
        return calls.filter(c => !c.includes('/profile')); }""")
    assert not any("/tx/pl1-r" in c for c in calls)  # confirmation rejected: no part on the server
    i, j = calls.index("post /pending/pl2/confirm"), calls.index("put /tx/pl2-r")
    assert i < j


def test_deleting_a_transaction_deletes_its_parts(app):
    # For every split: deleting in the transaction sheet removes the parts, or they would count in the budget orphaned
    tid = app.js("""(() => { const t = state.tx.find(t => !t.k && !t.of && !t.from && t.a > 20
            && monthKey(t.d) === CUR && !partsOf(t.id).length);
        state.tx.push({id: t.id + '-t1', d: t.d, a: 10, c: 'fh', n: t.n, s: 'teil', of: t.id});
        t.ta = t.a; t.a -= 10; return t.id; })()""")
    app.act("edit", id=tid)
    app.page.click(f"{SHEET} [data-act='bdelete']")
    app.page.wait_for_timeout(300)
    assert tx(app, tid) is None and parts(app, tid) == []
    undo(app)
    assert tx(app, tid) is not None and len(parts(app, tid)) == 1


def test_since_last_visit_shows_the_whole_payment(app):
    suggest(app, "pg17", 4000)
    confirm(app, "pg17")
    app.js("state.tx.forEach(t => { if (t.id.startsWith('pg17')) t.d = TODAY; })")
    html = app.js("""(() => { const B = JSON.parse(localStorage.getItem(visitKey()));
        B.t = dParse(addD(TODAY, -1)).getTime(); localStorage.setItem(visitKey(), JSON.stringify(B));
        setLastVisit(null); return accountRecent(); })()""")
    assert "one new transaction" in html and "+€4,000.00" in txt(html)
    assert "520.00" not in txt(html) and "3,480.00" not in txt(html)


def test_contract_with_matching_amount_is_not_redirected(app):
    """A fixed extra payment with the same keyword stays with its contract, as in the bank sync (amount matches)."""
    match = app.js(f"{SALARY_CONTRACT}.match")
    app.js(f"""itemOf('p_var').contracts = [{{id: 'v_extra', name: 'Extra pay', a: 250, day: 26, every: 1,
        anchor: '2026-01', match: {match!r}}}]""")
    suggest(app, "pz1", 250, p="p_var", v="v_extra")
    assert not split_of(app, "pz1")
    confirm(app, "pz1")
    t = tx(app, "pz1")
    assert (t["p"], t["v"], t["a"]) == ("p_var", "v_extra", 250) and parts(app, "pz1") == []


def test_quick_undo_leaves_no_part(app):
    suggest(app, "pr1", 4000)
    app.js("""(() => { setAppMode('live'); window.CALLS = [];
        Api.post = (p, b) => { CALLS.push('post ' + p); return new Promise(r => setTimeout(() => r(b), 600)); };
        Api.put = (p, b) => { CALLS.push('put ' + p); return Promise.resolve({version: 1}); };
        Api.del = p => { CALLS.push('del ' + p); return Promise.resolve(null); }; })()""")
    confirm(app, "pr1")
    undo(app)
    app.page.wait_for_timeout(800)
    assert not any("/tx/pr1-r" in c and c.startswith("put") for c in app.js("CALLS"))
    assert parts(app, "pr1") == []


def test_part_pays_no_contract_in_the_window(app):
    app.js("""itemOf('p_var').contracts = [{id: 'v_pr', name: 'Award', day: 28, every: 1, anchor: '2026-01',
        match: 'award'}]""")
    suggest(app, "pt1", 4000)
    confirm(app, "pt1")
    assert len(parts(app, "pt1")) == 1
    assert app.js("contractEndMonth(itemOf('p_var'), itemOf('p_var').contracts[0])") == app.js("addM(CUR, -1)")
