"""A later stage replacing a contract amount, the reserve without extra repayments, loans as annuities, payments on
their contract day, sheets on the phone and the reason for a minus. Invented figures on 12 November 2026."""

import sys

import pytest
from conftest import ROOT, open_app
from helpers import norm, sheet_after, text

sys.path.insert(0, str(ROOT / "backend" / "shared"))
from ledger import model as M
from ledger import stored

# Salary with a fixed contract amount from November 2026 and a planned stage from February 2028
RAISE = """() => { const x = itemOf('p_gehalt'), v = x.contracts[0]; delete v.rest; v.a = 3000; v.anchor = '2026-11';
  x.plan = {stages: [{from: '2025-09', a: 2800}, {from: '2028-02', a: 3400}], outliers: []}; rerender(); }"""


def profile_item(app, item_id):
    """The item as the backend sees it"""
    profile = stored.decode_profile(app.js("Store.profile()"))
    return profile, next(x for x in profile["items"] if x["id"] == item_id)


# ---------- A later stage ----------


def test_a_later_stage_replaces_the_contract_amount(app):
    app.js(RAISE)
    r = app.js("""(() => { const x = itemOf('p_gehalt'), v = x.contracts[0];
        return ['2028-01', '2028-02', '2029-01']
            .map(k => [planFor(x.id, k), stageFor(x.id, k), expectedAmount(x, v, k), contractSum(x, k)]); })()""")
    assert r == [[3000] * 4, [3400] * 4, [3400] * 4]
    # app and Claude calculate the same
    _, x = profile_item(app, "p_gehalt")
    assert [M.item_plan(x, k) for k in ("2028-01", "2028-02", "2029-01")] == [3000, 3400, 3400]


def test_nothing_changes_with_two_contracts_or_another_rhythm(app):
    app.js(RAISE)
    app.js("""itemOf('p_gehalt').contracts.push(
        {id: 'v2', name: 'Allowance', a: 100, day: 28, every: 1, anchor: '2026-11'})""")
    assert app.js("planFor('p_gehalt', '2028-03')") == 3100
    app.js("itemOf('p_gehalt').contracts.pop(); itemOf('p_gehalt').contracts[0].every = 3")
    assert app.js("planFor('p_gehalt', '2028-02')") == 3000


def test_a_stage_of_zero_replaces_no_contract(app):
    """Left over from before there were contracts: a single contract must not fall to 0"""
    app.js(RAISE)
    app.js("itemOf('p_gehalt').plan.stages = [{from: '2027-01', a: 0}]")
    assert app.js("planFor('p_gehalt', '2027-03')") == 3000
    _, x = profile_item(app, "p_gehalt")
    assert M.item_plan(x, "2027-03") == 3000


def test_ticking_off_and_the_daily_line_use_the_new_amount(app):
    app.js(RAISE)
    app.js("itemOf('p_gehalt').plan.stages[1].from = '2026-12'; state.sync = null; rerender()")
    jump = app.js("""(() => { const L = buildTimeline(), i = L.dayIndex.get('2026-12-28');
        return L.balances[i] - L.balances[i - 1]; })()""")
    assert 3300 < jump <= 3400  # the new salary on the 28th, less the budget of that day
    app.act("vmark", p="p_gehalt", v="v_gehalt", m="2026-12")
    assert app.js("state.tx.find(t => t.p === 'p_gehalt' && t.for === '2026-12').a") == 3400


def test_matching_expects_the_new_amount(app):
    app.js(RAISE)
    r = app.js("""(() => { const x = itemOf('p_gehalt'), v = x.contracts[0];
        /* €4,200 would be far off next to €3,000, but not next to the stage */
        x.plan.stages[1].a = 4200;
        x.contracts.push({id: 'v_bonus', name: 'Allowance', day: 28, every: 1, anchor: '2026-11'});
        const t = {id: 'fresh', d: '2028-02-28', a: 4200, c: x.id, k: 'in', p: x.id, n: 'Example AG', s: 'bank'};
        state.tx.push(t);
        const match = matchTransactions().get('fresh'), c = transactionContract({...t, a: 4200});
        return [match && match.m, c && c.id, matchContracts(x, [t]).get(t).m]; })()""")
    assert r == ["2028-02", "v_gehalt", "2028-02"]
    profile, x = profile_item(app, "p_gehalt")
    t = {"id": "new", "d": "2028-02-28", "a": 4200, "p": "p_gehalt"}
    assert [(v["id"], m) for _, v, m in M.match_contracts(profile, x, [t])] == [("v_gehalt", "2028-02")]


def test_plan_update_is_offered_only_when_the_bank_differs_from_the_stage(app):
    app.js(RAISE)
    app.js("""itemOf('p_gehalt').plan.stages[1].from = '2026-12';
        itemOf('p_gehalt').contracts[0].anchor = '2026-09';
        state.tx = state.tx.filter(t => t.p !== 'p_gehalt');
        state.tx.push({id: 'g1', d: '2026-10-28', a: 3000, c: 'p_gehalt', k: 'in', p: 'p_gehalt', v: 'v_gehalt',
            n: 'Example AG', s: 'bank'}); rerender()""")
    assert app.js("planChanges().size") == 0
    # the bank already shows more than both: adopting replaces stages that have begun, later ones stay
    app.js("""itemOf('p_gehalt').plan.stages[1].from = '2026-10';
        itemOf('p_gehalt').plan.stages.push({from: '2028-02', a: 3900});
        state.tx.find(t => t.id === 'g1').a = 3600; rerender()""")
    anomaly = app.js("(() => { const a = ANOM.get('g1'); return a && [a.actual, a.planned, a.later && a.later.a]; })()")
    assert anomaly == [3600, 3400, 3900]
    app.act("planadopt", id="g1")
    r = app.js("""[planOf('p_gehalt').stages.map(s => s.from), planFor('p_gehalt', CUR),
        planFor('p_gehalt', '2028-02')]""")
    assert r == [["2025-09", "2028-02"], 3600, 3900]


def test_contract_sheet_shows_sets_and_deletes_the_later_amount(app):
    app.js(RAISE)
    app.js("openPlan('p_gehalt')")
    assert "from February 2028: €3,400" in text(app, ".sheet")
    app.page.locator(".sheet [data-act='contract'][data-v='v_gehalt']").first.click()
    app.page.wait_for_timeout(300)
    sheet = app.page.locator(".sheet")
    assert "New amount from" in sheet.inner_text() and "from February 2028" in sheet.inner_text()
    app.page.click(".sheet [data-act='vstagedel'][data-k='2028-02']")
    app.page.select_option("#v-new-from", "2027-05")
    app.page.fill("#v-new-amount", "3,250")
    app.page.click(".sheet [data-act='vsave']")
    r = app.js("""[planOf('p_gehalt').stages.map(s => [s.from, s.a]), planFor('p_gehalt', '2027-05'),
        planFor('p_gehalt', '2028-02')]""")
    assert r == [[["2025-09", 2800], ["2027-05", 3250]], 3250, 3250]


def test_a_new_contract_amount_in_the_sheet_replaces_stages_that_have_begun(app):
    app.js(RAISE)
    app.js("""const x = itemOf('p_gehalt'); x.contracts[0].anchor = '2026-05';
        x.plan.stages.push({from: '2026-08', a: 3100}); openContract(x.id, 'v_gehalt')""")
    app.page.fill("#vname", "Pay")
    app.page.click(".sheet [data-act='vsave']")
    assert app.js("planFor('p_gehalt', CUR)") == 3100  # only renamed: the stage stays
    app.js("openContract('p_gehalt', 'v_gehalt')")
    app.page.fill("#va", "3,200")
    app.page.click(".sheet [data-act='vsave']")
    assert app.js("[planFor('p_gehalt', CUR), planOf('p_gehalt').stages.map(s => s.from)]") == [
        3200,
        ["2025-09", "2028-02"],
    ]


# ---------- Reserve without extra repayments ----------


def test_the_reserve_suggestion_ignores_extra_repayments(app):
    value = """(() => { const r = suggestReserve();
        return [r.total, r.fixed, r.peak.k, r.peak.v, r.basic, r.emergencyTarget]; })()"""
    before = app.js(value)
    app.js("loanOf('l_auto').extras.push({m: addM(CUR, 3), a: 1500})")
    assert app.js("loanInstalments(addM(CUR, 3))") == 260  # future ones are voluntary
    assert app.js(value) == pytest.approx(before)
    app.js("openReserve()")
    assert "Saving rates and extra repayments don’t count" in app.page.locator(".sheet").inner_text()


# ---------- Annuity ----------


def test_loan_annuity_is_the_same_in_app_and_claude(app):
    loan = {
        "id": "l_t",
        "name": "Test loan",
        "bal": 10000,
        "asOf": "2026-10",
        "rate": 300,
        "til": 250,
        "extras": [{"m": "2027-03", "a": 2000}],
    }
    js = app.js("l => ({sim: simulateLoan({...l, all: true}), interest: interestRate(l), po: payoffMonth(l)})", loan)
    py = M.simulate_loan(loan, current="2026-11", include_future_extras=True)
    js_without = app.js("l => simulateLoan(l)", loan)
    assert [r["extra"] for r in js_without] == [r["extra"] for r in M.simulate_loan(loan, current="2026-11")]
    assert not any(r["extra"] for r in js_without)
    assert js["interest"] == pytest.approx(6) and M.annual_interest_rate(loan) == pytest.approx(6)
    assert [r["k"] for r in js["sim"]] == [r["month"] for r in py] and js["po"] == M.payoff_month(loan)
    for a, b in zip(js["sim"], py, strict=True):
        assert [a[f] for f in ("rate", "til", "interest", "extra", "bal")] == pytest.approx(
            [b[f] for f in ("instalment", "repayment", "interest", "extra", "balance")]
        )
    app.js("l => { state.loans.push(l); openLoan('l_t'); }", loan)
    assert "6.0% interest a year" in text(app, ".sheet")


# ---------- Every payment on its day ----------


def test_due_payments_add_up_to_the_plan_every_month(app):
    app.js(RAISE)
    app.js("""loanOf('l_auto').extras.push({m: addM(CUR, 3), a: 1500});
        itemOf('p_wohnen').contracts[0].skip = [addM(CUR, 2)]""")
    r = app.js("""range(addM(CUR, -1), addM(CUR, 12)).map(k => {
        const L = budgetLines(k, true), s = a => a.reduce((q, x) => q + x.v, 0), F = fixedPayments(k);
        return [k, F.reduce((q, z) => q + z.a, 0), s(L.inc) - s(L.fix) - s(L.save),
            F.every((z, i) => monthKey(z.d) === k && (!i || F[i - 1].d <= z.d))]; })""")
    assert len(r) == 14
    for k, total, plan, ordered in r:
        assert total == pytest.approx(plan, abs=0.01) and ordered, k


def events_on(app, day):
    return app.js(
        """ds => { const L = buildTimeline();
        return L.paymentsOn(L.dayIndex.get(ds)).filter(z => z.v).map(z => [z.name,
        Math.round(Math.abs(z.a) * 100) / 100,
            z.entryType]); }""",
        day,
    )


def test_every_contract_comes_on_its_day(app):
    assert events_on(app, "2026-11-25") == [["Internet", 39.99, "fix"]]
    assert ["Broadcasting fee", 55.08, "fix"] in events_on(app, "2026-12-15")
    assert events_on(app, "2026-11-15") == []  # only every three months
    # occasional: counts in the plan but isn't expected in the current month
    assert events_on(app, "2026-12-05") == [["Streaming", 12.99, "fix"]]
    # due today and not there yet: the music subscription leaves tomorrow, the sports pass is already a suggestion
    assert events_on(app, "2026-11-12") == []
    assert [n for n, _, _ in events_on(app, "2026-11-13")] == ["Music subscription"]
    app.go("account")
    row = app.page.locator("#account-upcoming .row", has_text="Music subscription").first
    assert "due today" in norm(row.inner_text())


def test_the_loan_instalment_comes_on_its_usual_day(app):
    due = "d => fixedPayments(monthKey(d)).some(z => z.l === 'l_auto' && z.d === d)"
    assert app.js(due, "2026-12-31") and not app.js(due, "2026-12-01")  # debited at month end
    app.js("state.tx.filter(t => t.l).forEach(t => { t.d = t.d.slice(0, 8) + '05'; }); rerender()")
    assert app.js(due, "2026-12-05") and not app.js(due, "2026-12-31")
    app.js("state.tx = state.tx.filter(t => !t.l); rerender()")
    assert app.js(due, "2026-12-31")  # nothing booked yet


# ---------- Sheets on the phone ----------

OVERFLOW = """() => { const s = document.getElementById('sheet'), box = s.getBoundingClientRect();
  /* in horizontally scrolling strips (chips) the content may be wider */
  const scrolls = e => { for (let p = e.parentElement; p && p !== s; p = p.parentElement)
      if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(p).overflowX)) return true;
    return false; };
  /* pictures reach the edge, a dot may stick out there */
  const out = [...s.querySelectorAll('*')].filter(e => { if (e.ownerSVGElement) return false;
      const r = e.getBoundingClientRect();
      return r.width && (r.right > box.right + 0.5 || r.left < box.left - 0.5) && !scrolls(e); })
    .map(e => `${e.tagName}.${e.getAttribute('class')} ${(e.textContent || '').trim().slice(0, 30)}`);
  if (s.scrollWidth > s.clientWidth) out.push(`sheet scrolls sideways: ${s.scrollWidth} > ${s.clientWidth}`);
  return out; }"""
SHEETS = [
    "openLoan('l_auto')",
    "loanOf('l_auto').extras.push({m: addM(CUR, 3), a: 12000}); openLoan('l_auto')",
    "openReserve()",
    "openPlan('lm')",
    "openPlan('p_wohnen')",
    "openPlan('p_urlaub')",
    "openContract('p_wohnen', 'v_strom')",
    "openContract('p_gehalt', null)",
    "openCategory('lm')",
    "openCategory(null)",
    "openTransfer()",
    "openUpcoming(null)",
    "openAfford()",
    "openCheck()",
    "openFixedCosts()",
    "openBreakdown()",
    "openSavingsPotential()",
    "openSubscriptions()",
    "openSavingsRate()",
    "openDebt()",
    "openRealistic()",
    "openCompare(CUR)",
    "openMonthPlan(addM(CUR, 1))",
]


@pytest.mark.parametrize("width,height", [(360, 740), (375, 812), (402, 874)])
def test_no_sheet_sticks_out(browser, site, width, height):
    app = open_app(
        browser,
        site,
        viewport={"width": width, "height": height},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    )
    try:
        for code in SHEETS:
            sheet_after(app, code)
            assert app.js(OVERFLOW) == [], code
        app.js(RAISE)  # the contract sheet with “New amount from”
        sheet_after(app, "openContract('p_gehalt', 'v_gehalt')")
        assert app.js(OVERFLOW) == []
        assert app.errors == []
    finally:
        app.page.context.close()


# ---------- The reason for a minus ----------

# A one-off of €40,000 in February 2027, more than the account holds then; without a bank balance the plan counts
MINUS = """() => { state.sync = null; planOf('ak').outliers = [{m: '2027-02', a: 40000}]; rerender(); }"""
TIGHT = """(() => { const e = tightSpot(buildTimeline());
    return e && {k: e.k, v: e.v, minus: e.minus, shortfall: e.shortfall, reason: tightReason(e)}; })()"""


def test_the_tightest_spot_is_the_first_month_in_the_minus(app):
    app.js("() => { state.reserve = 0; rerender(); }")
    assert app.js(TIGHT) is None
    app.js(MINUS)
    app.js("state.reserve = 5000")
    e = app.js(TIGHT)
    assert [e["k"], e["minus"], e["v"] < 0] == ["2027-02", True, True]
    assert e["reason"] == {
        "name": "Purchases",
        "a": pytest.approx(40000),
        "entryType": "oneOff",
        "id": "ak",
        "k": "2027-02",
    }


def test_below_the_reserve_the_statement_stays(app):
    """It is the statement of the page; no extra warning row is needed without a single reason"""
    app.js("() => { state.sync = null; state.reserve = 30000; location.hash = '#account'; rerender(); }")
    app.page.wait_for_timeout(300)
    assert app.js(TIGHT)["minus"] is False
    assert "Shortfall" not in app.page.locator("#view").inner_text()
    assert app.page.locator("#free-at .info-card .t1").inner_text() == "Nothing is free right now"


def test_the_reason_is_the_largest_unusual_item(app):
    app.js("""() => { state.sync = null; location.hash = '#account';
        planOf('ak').outliers = [{m: '2027-01', a: 40000}]; rerender(); }""")
    app.page.wait_for_timeout(300)
    g = app.js(TIGHT)["reason"]
    assert [g["entryType"], g["id"], g["a"], g["k"]] == ["oneOff", "ak", 40000, "2027-01"]
    first = app.page.locator("#free-at .row").first
    assert first.inner_text().startswith("Purchases in January") and "40,000" in first.inner_text()
    first.click()
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet-title").inner_text() == "Plan Purchases"
    assert app.js("[draft.type, draft.c]") == ["plan", "ak"]
    # a contract that doesn't run monthly leads to its item
    app.js("""() => { closeSheet(); planOf('ak').outliers = [];
        itemOf('p_wohnen').contracts.push(
            {id: 'v_dach', name: 'Roof levy', a: 50000, day: 1, every: 12, anchor: '2027-03'}); rerender(); }""")
    app.page.wait_for_timeout(300)
    assert app.js(TIGHT)["reason"] == {
        "name": "Roof levy",
        "a": 50000,
        "entryType": "contract",
        "id": "p_wohnen",
        "k": "2027-03",
    }
    first = app.page.locator("#free-at .row").first
    assert "Roof levy in March" in first.inner_text() and "Due then" in first.inner_text()
    first.click()
    app.page.wait_for_timeout(300)
    assert app.js("[draft.type, draft.c]") == ["plan", "p_wohnen"]
