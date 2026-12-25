"""Upcoming expenses: noted ahead, they count towards the month-end balance until a bank transaction resolves them."""

import pytest

# Money until the end of the month before the open budget is deducted: every upcoming expense lowers it,
# even if its category still has budget left
FREE = "(() => { const R = projectMonthEnd(); return R ? R.end + R.open : forecast(CUR) + model(CUR).open; })()"
TASKS = "tasks().map(t => t.t)"


def note_upcoming(app, a, d, c, n=""):
    """Through the sheet on Account, like tapping “Note upcoming expense”"""
    app.go("account")
    app.page.locator('#view [data-act="vmnew"]').click()
    app.page.wait_for_timeout(250)
    app.page.fill("#vma", a)
    app.page.fill("#vmd", d)
    app.page.select_option("#vmc", c)
    app.page.fill("#vmn", n)
    app.page.locator('[data-act="vmsave"]').click()
    app.page.wait_for_timeout(300)


def figures(app, c):
    return app.js(
        f"""c => {{ const free = {FREE}, R = projectMonthEnd(), k = categoryFigures(CUR).find(x => x.id === c);
            return {{free, end: R ? R.end : null, rest: R ? R.open : null, spent: k.spent, proj: k.proj}}; }}""",
        c,
    )


def test_counts_towards_month_end_balance(app):
    before = figures(app, "ak")
    note_upcoming(app, "300", "2026-11-20", "ak", "New shelf")
    assert app.js("state.upcoming.length") == 1
    v = app.js("state.upcoming[0]")
    assert v["a"] == 300 and v["d"] == "2026-11-20" and v["c"] == "ak" and v["n"] == "New shelf"
    after = figures(app, "ak")
    # Like a transaction: the money until month end drops by the full amount, and the category counts it once
    # instead of projecting it linearly
    assert after["free"] == pytest.approx(before["free"] - 300)
    assert after["spent"] == pytest.approx(before["spent"] + 300)
    assert after["proj"] == pytest.approx(before["proj"] + 300)
    # Projection from the bank balance: as if the money had already been debited
    assert after["end"] + after["rest"] == pytest.approx(before["end"] + before["rest"] - 300)
    app.page.click("#account-upcoming [data-act='upcomingMore']")
    section = app.page.locator("#account-upcoming").inner_text().replace("\xa0", " ")
    assert "New shelf" in section and "noted" in section
    app.act("realinfo")
    assert "Upcoming\nnot debited yet\n−€300.00" in app.page.locator("#sheet").inner_text().replace("\xa0", " ")
    app.act("close")
    app.act("undo")
    assert app.js("state.upcoming.length") == 0
    assert figures(app, "ak")["free"] == pytest.approx(before["free"])


def test_without_bank_balance_and_in_a_later_month(app):
    app.js("state.sync = null; rerender()")
    free = app.js(FREE)
    app.js("state.upcoming.push({id: 'vm1', a: 120, d: '2026-11-25', c: 'fh', n: ''}); rerender()")
    assert app.js(FREE) == pytest.approx(free - 120)
    # An upcoming expense in December only counts there
    december = app.js("spentBy('2026-12').fh")
    app.js("state.upcoming.push({id: 'vm2', a: 80, d: '2026-12-05', c: 'fh', n: ''}); rerender()")
    assert app.js(FREE) == pytest.approx(free - 120)
    assert app.js("spentBy('2026-12').fh") == pytest.approx(december + 80)
    # Closed months stay untouched
    booked = """state.tx.filter(t => monthKey(t.d) === '2026-10' && t.c === 'fh' && !t.from && !t.k)
        .reduce((s, t) => s + t.a, 0)"""
    assert app.js("spentBy('2026-10').fh") == app.js(booked)


def test_bank_transaction_resolves_upcoming_expense(app):
    free = app.js(FREE)
    # The suggestion pf4 is DB Vertrieb, €89.90 on 11 November, suggested as transport
    app.js("state.upcoming.push({id: 'vmb', a: 90, d: '2026-11-10', c: 'fh', n: 'Train ticket'}); rerender()")
    assert app.js("upcomingMatch().get('vmb').id") == "pf4"
    # The suggestion is already in the balance, so the upcoming expense does not count twice
    assert app.js(FREE) == pytest.approx(free)
    # Without a rule the suggestion takes over the category of the upcoming expense, with one the rule applies
    suggested = "pendingCategory(state.pending.find(p => p.id === 'pf4'))"
    assert app.js(suggested) == "fh"
    app.js("state.rules['DB'] = 'mo'")
    assert app.js(suggested) == "mo"
    app.js("delete state.rules['DB']; rerender()")
    app.act("verify", id="pf4")
    assert "Matches the upcoming expense" in app.page.locator("#sheet").inner_text()
    app.page.locator('#sheet [data-act="pok"]').click()
    app.page.wait_for_timeout(300)
    assert app.js("state.tx.find(t => t.id === 'pf4').c") == "fh"
    assert app.js("state.upcoming.length") == 0
    assert "upcoming expense" in app.page.locator("#toast").inner_text().lower()
    app.act("undo")
    assert app.js("state.upcoming.map(v => v.id)") == ["vmb"]
    assert app.js("state.pending.some(p => p.id === 'pf4')") is True


def test_no_match_outside_the_window(app):
    # Too far away (due on the 20th, booked on the 11th) or too different an amount
    app.js("""state.upcoming.push({id: 'v1', a: 90, d: '2026-11-20', c: 'mo', n: ''},
        {id: 'v2', a: 120, d: '2026-11-11', c: 'mo', n: ''})""")
    assert app.js("upcomingMatch().size") == 0
    # Transactions already confirmed when it is noted do not resolve it
    t = app.js("state.tx.find(t => !t.k && t.a > 20 && t.d === TODAY)")
    note_upcoming(app, str(t["a"]).replace(".", ","), t["d"], t["c"])
    v = app.js("state.upcoming.find(v => v.id !== 'v1' && v.id !== 'v2')")
    assert t["id"] in v["x"]
    assert app.js("id => (upcomingMatch().get(id) || {}).id", v["id"]) != t["id"]


def test_overdue_upcoming_expense_becomes_a_task(app):
    free = app.js(FREE)
    app.js("""state.upcoming.push({id: 'va', a: 333, d: addD(TODAY, -3), c: 'ak', n: 'Workbench'},
        {id: 'vb', a: 44, d: addD(TODAY, -1), c: 'ak', n: 'Cable'},
        {id: 'vc', a: 555, d: '2026-10-28', c: 'ak', n: 'Lamp'}); rerender()""")
    # Still counted, the one from last month too (in the current month)
    assert app.js(FREE) == pytest.approx(free - 333 - 44 - 555)
    titles = app.js(TASKS)
    assert any("Workbench upcoming, not booked yet" in t for t in titles)
    assert any("Lamp" in t for t in titles)
    assert not any("Cable" in t for t in titles)
    app.go("account")
    app.page.locator('#todos [data-act="todosMore"]').click()
    app.page.locator('#todos .row:has-text("Workbench upcoming")').click()
    app.page.wait_for_timeout(250)
    app.page.locator('[data-act="vmkeep"]').click()
    app.page.wait_for_timeout(250)
    assert not any("Workbench" in t for t in app.js(TASKS))
    assert app.js("state.upcoming.some(v => v.id === 'va')") is True
    app.act("vmopen", id="vc")
    app.page.locator('[data-act="vmdel"]').click()
    app.page.wait_for_timeout(250)
    assert app.js("state.upcoming.map(v => v.id)") == ["va", "vb"]
    assert app.js(FREE) == pytest.approx(free - 333 - 44)


def test_editing_an_upcoming_expense(app):
    note_upcoming(app, "50", "2026-11-18", "rc", "Dinner with friends")
    vid = app.js("state.upcoming[0].id")
    app.page.click("#account-upcoming [data-act='upcomingMore']")
    app.page.locator(f'#view [data-act="vmopen"][data-id="{vid}"]').click()
    app.page.wait_for_timeout(250)
    app.page.fill("#vma", "65")
    app.page.locator('[data-act="vmsave"]').click()
    app.page.wait_for_timeout(250)
    assert app.js("state.upcoming.length") == 1 and app.js("state.upcoming[0].a") == 65
    # The category page lists it too
    app.act("category", c="rc", m=app.js("CUR"))
    assert app.js("location.hash") == "#category/rc"
    assert "Dinner with friends" in app.page.locator("#view").inner_text()
    assert app.js("Store.profile().vormerk.length") == 1


def test_existing_suggestion_does_not_resolve_a_new_one(app):
    # pf4 is already suggested before the upcoming expense is noted
    free = app.js(FREE)
    note_upcoming(app, "89,90", "2026-11-12", "fh", "Another trip")
    v = app.js("state.upcoming[0]")
    assert "pf4" in v["x"]
    assert app.js("upcomingMatch().size") == 0
    assert app.js(FREE) == pytest.approx(free - 89.9)


def test_category_taken_from_upcoming_expense_is_not_safe(app):
    safe = "safePending().map(p => p.id)"
    # pf1: Edeka Markt, €54.20 on 11 November, suggested as groceries like last time
    assert "pf1" in app.js(safe)
    app.js("state.upcoming.push({id: 'vs', a: 54, d: '2026-11-10', c: 'fh', n: ''})")
    assert app.js("upcomingMatch().get('vs').id") == "pf1"
    assert "pf1" not in app.js(safe)
    # The same category as the suggestion stays safe
    app.js("state.upcoming[0].c = 'lm'")
    assert "pf1" in app.js(safe)


def test_editing_keeps_excluded_transactions_and_match(app):
    app.js("state.upcoming.push({id: 've', a: 90, d: '2026-11-10', c: 'fh', n: 'Train', x: ['old1']}); rerender()")
    assert app.js("upcomingMatch().get('ve').id") == "pf4"
    free = app.js(FREE)
    app.act("vmopen", id="ve")
    app.page.fill("#vmn", "Train home")
    app.page.locator('[data-act="vmsave"]').click()
    app.page.wait_for_timeout(250)
    v = app.js("state.upcoming[0]")
    assert v["n"] == "Train home" and "old1" in v["x"] and "pf4" not in v["x"]
    assert app.js("upcomingMatch().get('ve').id") == "pf4"
    assert app.js(FREE) == pytest.approx(free)


def test_only_bank_transactions_resolve(app):
    t = app.js("state.tx.find(t => !t.k && t.a > 20 && t.s === 'applepay' && t.d >= '2026-11-01')")
    matched = "(upcomingMatch().get('vp') || {}).id"
    app.js(
        """t => { state.upcoming.push({id: 'vp', a: t.a, d: t.d, c: t.c, n: ''});
            state.tx.filter(x => x.id !== t.id).forEach(x => { if (Math.abs(x.a - t.a) < 10) x.a += 50; }); }""",
        t,
    )
    assert app.js(matched) != t["id"]
    app.js("t => { state.tx.find(x => x.id === t.id).s = 'bank'; }", t)
    assert app.js(matched) == t["id"]


def test_archived_category_stays_in_the_sheet(app):
    app.js("""state.upcoming.push({id: 'vz', a: 40, d: '2026-11-20', c: 'kp', n: 'Shoes'});
        catOf('kp').archived = true; rerender()""")
    app.act("vmopen", id="vz")
    assert app.js("document.getElementById('vmc').value") == "kp"
    # Without a category nothing is saved
    app.js("""document.getElementById('vmc').innerHTML = '<option value=""></option>';
        document.getElementById('vmc').value = ''""")
    app.page.locator('[data-act="vmsave"]').click()
    app.page.wait_for_timeout(250)
    assert app.js("state.upcoming[0].c") == "kp"
    assert "category" in app.page.locator("#toast").inner_text()


def test_matched_upcoming_expense_stays_visible_until_confirmed(app):
    """If the app matches the wrong suggestion, the upcoming expense must still be there to change."""
    app.js("""state.upcoming.splice(0, state.upcoming.length,
            {id: 'v9', d: '2026-11-11', a: 54, c: 'ak', n: 'Present'});
        resetUpcomingCache(); rerender()""")
    assert app.js("upcomingMatch().get('v9').n") == "Edeka Markt" and app.js("openUpcomingEntries().length") == 0
    for route in ("month", "category/ak"):
        app.go(route)
        row = app.page.locator("#view .row[data-act='vmopen'][data-id='v9']")
        assert row.count() == 1 and "Bank transaction is in, 11\xa0Nov" in row.inner_text()
    # Not counted twice: the money is already part of the suggestion
    assert app.js("upcomingSum(CUR)") == 0
