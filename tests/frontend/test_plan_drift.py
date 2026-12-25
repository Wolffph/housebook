"""Understanding differences: plan comparison for closed months according to the bank and the potential “Update plan”.

The demo data has invented bank months June to August 2026 (all items booked). Insurance is €17 over plan every time
(182 instead of 165); August has a one-off variable pay of €150 on top.
"""

AUGUST = "addM(CUR, -3)"
ITEM_LABELS = ("Income,", "Fixed costs,", "Saving,")


def comparison_rows(app, month):
    """Rows of the plan comparison of a month on the month page, groups Worse and Better"""
    app.go("month")
    app.js("k => { state.month = k; rerender(); }", month)
    return app.js("""() => { const out = []; let group = '';
        document.querySelectorAll('#month-close > *').forEach(e => {
            if (e.tagName === 'H2') group = e.textContent;
            else if (e.classList.contains('row') && /^(Worse|Better)/.test(group)) out.push(e.innerText);
        });
        return out; }""")


def has_potential(app, key):
    return app.js("key => potentials().list.some(x => x.key === key)", key)


def test_comparison_in_a_bank_month(app):
    k = app.js(AUGUST)
    listed = comparison_rows(app, k)
    rows = [r for r in listed if " instead of " in r and any(x in r for x in ITEM_LABELS)]
    # only notable differences; salary and rent went as planned
    assert len(rows) == 2
    assert rows[0].startswith("Insurance") and "−€17" in rows[0]
    assert rows[1].startswith("Variable pay") and "+€150" in rows[1]
    # all rows add up to the difference of the closed month
    r = app.js(
        """k => { const A = planCompare(k), xp = model(k, true), actual = state.actual[k];
        const planBal = endBalance(addM(k, -1)) + xp.income - xp.fix - xp.save - xp.planVar + potTransfers(k)
          - unassignedNet(k);
        return {dev: actual - planBal, sum: A.rows.reduce((s, x) => s + x.effect, 0)}; }""",
        k,
    )
    assert abs(r["dev"] - r["sum"]) < 0.01


def test_no_item_rows_without_a_bank_month(app):
    # September: without item transactions income, fixed costs and saving stay on plan, only categories are compared
    t = " ".join(comparison_rows(app, app.js("addM(CUR, -2)")))
    assert " instead of " in t and not any(x in t for x in ITEM_LABELS)
    # May: first month without plan. November: still running, its comparison is in the sheet.
    for k in ["firstActual()", "CUR"]:
        assert comparison_rows(app, app.js(k)) == [], k


def test_potential_updates_the_plan(app):
    p = app.js("""(() => { const p = potentials().list.find(x => x.key === 'nachziehen:p_vers');
        return p && {a: p.opts[0].a, text: p.text, kind: p.kind}; })()""")
    assert p and abs(p["a"] - 182) < 0.01
    # a fixed item that got dearer: savings potential (check the contract), not leeway in the plan
    assert "Insurance" in p["text"] and p["kind"] == "savings"
    app.go("month")
    app.page.click("#view [data-act='savingTips']")
    app.page.wait_for_timeout(300)
    app.page.click("#sheet [data-act='potsel'][data-k='nachziehen:p_vers']")
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet-title").inner_text() == "Update plan"
    app.act("potgo", k="nachziehen:p_vers")
    r = app.js("""({cur: planFor('p_vers', CUR), next: planFor('p_vers', addM(CUR, 1)),
        gone: !potentials().list.some(x => x.key === 'nachziehen:p_vers')})""")
    assert r == {"cur": 165, "next": 182, "gone": True}
    app.page.click("#toast [data-act='undo']")
    app.page.wait_for_timeout(300)
    assert app.js("planFor('p_vers', addM(CUR, 1))") == 165


def test_update_keeps_later_stages(app):
    # salary: three bank months over plan, the raise planned for later stays
    r = app.js("""(() => { state.tx.filter(t => t.p === 'p_gehalt' && t.d < `${CUR}-01`).forEach(t => t.a = 3530);
        const p = potentials().list.find(x => x.key === 'nachziehen:p_gehalt'); if (!p) return null;
        const later = planOf('p_gehalt').stages.map(s => s.from).sort().pop();
        return {a: p.opts[0].a, later, laterA: planFor('p_gehalt', later)}; })()""")
    assert r and abs(r["a"] - 3530) < 0.01
    app.act("potgo", k="nachziehen:p_gehalt")
    assert app.js("planFor('p_gehalt', addM(CUR, 1))") == 3530
    assert app.js(f"planFor('p_gehalt', '{r['later']}')") == r["laterA"]


def test_no_potential_when_direction_changes(app):
    app.js("state.tx.find(t => t.p === 'p_vers' && monthKey(t.d) === addM(CUR, -4)).a = 150")
    assert has_potential(app, "nachziehen:p_vers") is False


def test_no_potential_when_amount_varies(app):
    app.js("itemOf('p_vers').var = true")
    assert has_potential(app, "nachziehen:p_vers") is False


def test_no_potential_when_another_stage_starts_next_month(app):
    # an own stage from next month is not replaced silently
    app.js("planOf('p_vers').stages.push({from: addM(CUR, 1), a: 170})")
    assert has_potential(app, "nachziehen:p_vers") is False


def test_update_replaces_one_off_in_next_month(app):
    app.js("planOf('p_vers').outliers.push({m: addM(CUR, 1), a: 200, note: 'Test'})")
    assert has_potential(app, "nachziehen:p_vers") is True
    app.act("potgo", k="nachziehen:p_vers")
    assert app.js("planFor('p_vers', addM(CUR, 1))") == 182
