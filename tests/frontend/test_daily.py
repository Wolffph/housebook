"""Confirming safe suggestions with one tap, and “Since yesterday” on the account page."""


def reload_app(app):
    app.page.reload()
    app.page.wait_for_function("window.modulesReady")
    app.page.click("#unlock")
    app.page.wait_for_timeout(500)


def test_safe_suggestions_confirmed_with_one_tap(app):
    ids = app.js("safePending().map(p => p.id)")
    # rule, history and contract count as safe; AI, no category, refund and pot choice do not
    assert {"pf1", "pf3", "pf4", "pf8"} <= set(ids)
    assert not {"pf2", "pf5", "pf6", "pf7"} & set(ids)
    before = app.js("state.pending.length")
    app.act("psafe")
    button = app.page.locator('#sheet [data-act="pall"]')
    assert f"{len(ids)} safe suggestions" in button.inner_text()
    button.click()
    app.page.wait_for_timeout(300)
    left = app.js("state.pending.map(p => p.id)")
    assert len(left) == before - len(ids) and "pf2" in left and "pf7" in left
    assert app.js("state.tx.find(t => t.id === 'pf8').k") == "fix"
    assert "confirmed" in app.page.locator("#toast").inner_text()
    app.act("undo")
    assert app.js("state.pending.length") == before
    assert app.js("state.tx.some(t => t.id === 'pf1')") is False


def test_account_offers_safe_suggestions_as_task(app):
    n = app.js("safePending().length")
    assert n > 0
    app.go("account")
    task = app.page.locator('#view [data-act="psafe"]')
    assert "safe suggestions" in task.inner_text() and str(n) in task.inner_text()
    # the task first shows what would be confirmed and does not confirm blindly
    task.click()
    app.page.wait_for_timeout(300)
    sheet = app.page.locator("#sheet")
    text = sheet.inner_text()
    for name in app.js("safePending().map(p => p.n)"):
        assert name in text
    assert "Lieferando" not in text  # the AI suggestion is not included
    # "Check one by one" leads to confirming step by step
    sheet.locator('[data-act="verify"]').click()
    app.page.wait_for_timeout(400)
    assert app.js("draft.type") == "verify"
    app.act("close")
    task.click()
    app.page.wait_for_timeout(300)
    sheet.locator('[data-act="pall"]').click()
    app.page.wait_for_timeout(300)
    assert app.js("safePending().length") == 0


def test_since_yesterday_no_longer_counts_confirmed_as_open(app):
    app.js("""(() => { const B = JSON.parse(localStorage.getItem(visitKey())); B.ids = B.ids.filter(id => id !== 'pf1');
      B.t = dParse(addD(TODAY, -1)).getTime(); localStorage.setItem(visitKey(), JSON.stringify(B)); })()""")
    reload_app(app)
    assert "one to confirm" in app.page.locator("#view .since").inner_text()
    app.js("confirmPending('pf1')")
    app.go("account")
    text = app.page.locator("#view .since").inner_text()
    assert "one new transaction" in text and "to confirm" not in text


def test_since_yesterday_shows_news_since_last_visit(app):
    # first visit: nothing to compare with, but the visit is remembered
    assert app.page.locator("#view .since").count() == 0
    remembered = app.js("JSON.parse(localStorage.getItem(visitKey()))")
    assert remembered and len(remembered["ids"]) > 2
    # last visit yesterday evening: two transactions were not there yet, the month end balance was €50 higher
    unseen = app.js("""(() => { const B = JSON.parse(localStorage.getItem(visitKey())),
        all = state.tx.filter(t => !t.k && !t.of && t.s !== 'manuell')
          .sort((a, b) => b.d.localeCompare(a.d)).slice(0, 2).map(t => t.id);
      B.ids = B.ids.filter(id => !all.includes(id)); B.t = dParse(addD(TODAY, -1)).getTime() + 20 * 3600e3;
      B.account += 50; localStorage.setItem(visitKey(), JSON.stringify(B)); return all; })()""")
    reload_app(app)
    since = app.page.locator("#view .since")
    assert since.count() == 1
    text = since.inner_text().replace("\xa0", " ")
    assert "Since yesterday" in text and "2 new transactions" in text
    assert "€50 less" in text
    # opening again right after: nothing new
    reload_app(app)
    assert app.page.locator("#view .since").count() == 0
    assert unseen


def test_savings_instalment_already_moved_is_not_safe(app):
    # already moved to the holiday account by hand, then the bank transaction with the same amount arrives
    app.js("""(() => { const x = itemOf('p_urlaub'), plan = planFor('p_urlaub', CUR);
        state.potTx.push({id:'q-hand', pot: potFor('p_urlaub'), d: TODAY, a: plan, n: x.name, k:'template', for: CUR});
        state.pending.push({id:'pb-dup', d: TODAY, a: plan, n:'Holiday account', k:'save', p:'p_urlaub',
          pot: potFor('p_urlaub'), dir:'out', src:'vertrag'}); })()""")
    assert "pb-dup" not in app.js("safePending().map(p => p.id)")


def test_since_yesterday_keeps_demo_and_month_change_apart(app):
    assert app.js("visitKey()") != "hb.visit"
    visit = app.js("JSON.parse(localStorage.getItem(visitKey()))")
    assert visit["m"] == app.js("CUR")
    # last visit in the previous month: no comparison, the balance belongs to another month end
    app.js("""(() => { const B = JSON.parse(localStorage.getItem(visitKey())); B.m = addM(CUR, -1); B.account += 999;
        B.t = dParse(addD(TODAY, -1)).getTime(); localStorage.setItem(visitKey(), JSON.stringify(B)); })()""")
    reload_app(app)
    assert app.page.locator("#view .since").count() == 0
