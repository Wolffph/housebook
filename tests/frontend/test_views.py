"""Account, plan and year views, with invented data on 12 November 2026."""


def open_view(app, route="month/flow"):
    app.go(route)
    app.page.wait_for_timeout(500)


def test_line_starts_at_the_bank_balance(app):
    app.go("account")
    f = app.js("""(() => { const L = buildTimeline(), R = projectMonthEnd();
        return {end: L.balances[L.monthEnds[0]], expected: R.account, start: L.balances[L.today], bank: R.bank.total};
        })()""")
    assert abs(f["end"] - f["expected"]) < 0.01
    assert f["start"] == f["bank"]
    assert app.page.locator("#view .chart svg").count() == 1


def test_projection_counts_a_large_single_transaction_once(app):
    r = app.js("""(() => { const c = active()[0], plan = model(CUR).plan[c.id], before = categoryFigures(CUR)[0].proj;
        state.tx.push({id: 'tlarge', d: TODAY, a: plan / 2, c: c.id, n: 'Testkauf'});
        const after = categoryFigures(CUR)[0].proj; return {plan, diff: after - before}; })()""")
    assert abs(r["diff"] - r["plan"] / 2) < 0.01


def test_plan_names_are_not_cut_off_and_empty_items_are_chips(app):
    open_view(app)
    v = app.page.locator("#items")
    for g in ["in", "fix", "save", "var"]:
        app.page.click(f"#items [data-act='acc'][data-g='{g}']")
    names = v.locator("[data-act='plan'] .t1").all_inner_texts()
    assert names and all("…" not in n for n in names)
    assert app.js("[...document.querySelectorAll('#items .t1')].every(e => e.scrollWidth <= e.clientWidth + 1)")
    zero = app.js("""state.items.map(p => p.id).concat(active().map(c => c.id))
        .filter(id => range(addM(CUR, 1), addM(CUR, 12)).every(k => planFor(id, k) < 0.5)).length""")
    assert zero and v.locator(".chip[data-act='plan']").count() == zero


def test_year_table_deviation_is_measured_against_the_plan(app):
    # Closed months: each month's plan starts from the previous actual balance. Income, fixed costs and saving
    # follow the plan (model with planOnly), not the bank as in the basic calculation
    r = app.js("""(() => { const k = addM(CUR, -1), p = addM(k, -1), x = model(k, true);
        return {closed: isClosed(k), pt: planTarget(k),
                expected: endBalance(p) + x.income - x.fix - x.save - x.planVar + potTransfers(k) - unassignedNet(k),
                first: planTarget(firstActual())}; })()""")
    assert r["closed"] and abs(r["pt"] - r["expected"]) < 0.01 and r["first"] is None
    want = app.js("""(() => { const v = endBalance(addM(CUR, -1)) - planTarget(addM(CUR, -1));
        return (v >= 0 ? '+' : '') + formatWhole(v); })()""")
    open_view(app, "year")
    assert want in app.page.locator("#ytab tr.dev").inner_text()


def test_plan_page_has_no_sentence_about_buffer_and_reserve(app):
    open_view(app)
    text = app.page.locator("#view").inner_text()
    for phrase in ["you have left", "you’re short", "above the reserve", "below the reserve"]:
        assert phrase not in text


def test_tasks_are_ordered_by_urgency(app):
    order = app.js("""(() => { state.sync = {valid_until: addD(TODAY, 3)};
        if (!state.pending.length) state.pending.push({id:'p-test', d: TODAY, a: 10, n: 'Test'});
        rerender(); return tasks().map(t => t.attrs); })()""")
    assert "bankinfo" in order[0] and ("psafe" in order[1] or "verify" in order[1])
