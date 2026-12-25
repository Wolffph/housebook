"""Updating the plan when a contract payment differs. Invented data on 12 November 2026."""


def set_amount(app, tx_id, amount):
    app.js("([id, a]) => { state.tx.find(t => t.id === id).a = a; rerender(); }", [tx_id, amount])


def anomaly(app, tx_id, *fields):
    code = "([id, fields]) => { const a = ANOM.get(id); return a && Object.fromEntries(fields.map(f => [f, a[f]])); }"
    return app.js(code, [tx_id, list(fields)])


def test_fixed_contract_gets_more_expensive(app):
    set_amount(app, "b2", 52)  # electricity: planned 48
    assert anomaly(app, "b2", "type", "actual", "planned") == {"type": "plan", "actual": 52, "planned": 48}
    app.go("account")
    assert "Not as planned" in app.page.locator("#view").inner_text()
    app.act("edit", id="b2")
    app.page.click(".sheet [data-act='planadopt']")
    assert app.js("itemOf('p_wohnen').contracts.find(v => v.id === 'v_strom').a") == 52
    assert app.js("ANOM.has('b2')") is False


def test_salary_becomes_a_new_stage(app):
    cur = app.js("CUR")
    set_amount(app, "b5", 3550)  # salary without a fixed amount: the plan comes from the stages
    assert anomaly(app, "b5", "type", "from", "isIncome") == {"type": "plan", "from": cur, "isIncome": True}
    app.act("edit", id="b5")
    app.page.click(".sheet [data-act='planadopt']")
    stage = app.js("cur => planOf('p_gehalt').stages.find(s => s.from === cur)", cur)
    assert stage == {"from": cur, "a": 3550}


def test_just_this_once_and_amount_varies(app):
    set_amount(app, "b5", 3900)
    app.act("edit", id="b5")
    app.page.click(".sheet [data-act='anomok']")
    assert app.js("ANOM.has('b5')") is False
    before = app.js("JSON.stringify(planOf('p_gehalt'))")
    set_amount(app, "b2", 60)
    app.js("itemOf('p_wohnen').var = true; rerender()")
    assert app.js("ANOM.has('b2')") is False
    assert app.js("JSON.stringify(planOf('p_gehalt'))") == before
    # switch in the plan sheet
    app.js("itemOf('p_wohnen').var = false; openPlan('p_wohnen')")
    app.page.click(".sheet [data-act='pvar']")
    assert app.js("itemOf('p_wohnen').var") is True


def test_notification_sheet_in_the_preview(app):
    app.go("settings")
    assert "Notifications" in app.page.locator("#view").inner_text()
    app.page.click("#view [data-act='push']")
    app.page.wait_for_timeout(300)
    text = app.page.locator(".sheet").inner_text()
    assert "New transactions to confirm" in text and "no amounts" in text and "preview" in text
