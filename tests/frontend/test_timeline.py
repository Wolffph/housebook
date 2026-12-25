"""The balance timeline day by day: the line, the free money and “Can I?”. Invented demo data on 12 November 2026.

Demo: salary €3,480 on the 28th (€3,620 from April), rent €820 on the 30th, electricity €48 on the 1st, broadcasting
fee €55.08 every three months on the 15th, car loan €6,400 as of October, instalment €260 at month end, €245 of it
repayment. Reserve €5,000.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from conftest import App, new_page

THREE_LOANS = """state.loans = [
  {id: 'l_a', name: 'Loan A', bal: 6000, asOf: '2026-10', rate: 200, til: 160, extras: []},
  {id: 'l_b', name: 'Loan B', bal: 4000, asOf: '2026-10', rate: 150, til: 130, extras: []},
  {id: 'l_c', name: 'Loan C', bal: 3000, asOf: '2026-10', rate: 100, til: 100, extras: []}];"""


def js(app, code):
    return app.js("(() => { " + code + " })()")


# Per month up to {n} months ahead: [month, value of the line, value as everywhere else]
MONTH_ENDS = """range(CUR, addM(CUR, {n})).map((k, q) => [k, L.balances[L.monthEnds[q]],
    k === CUR ? accountEnd() : endBalance(k)])"""


def assert_month_ends_match(rows):
    for k, line, elsewhere in rows:
        assert line == pytest.approx(elsewhere, abs=0.01), k


# ---------- The line ----------


def test_line_starts_today_at_the_bank_balance(app):
    r = js(
        app,
        """const L = buildTimeline();
        return {atToday: L.balances[L.today], day: L.days[L.today], bank: bankNow().total};""",
    )
    assert r["day"] == "2026-11-12"
    assert r["atToday"] == r["bank"]


def test_past_is_the_balance_according_to_the_bank(app):
    r = js(
        app,
        """const L = buildTimeline(); state.bals = state.bals.filter(b => b.d !== '2026-11-08');
            const M = buildTimeline();
      return {first: L.days[L.historyStart],
      values: L.days.slice(L.historyStart, L.today).map((d, i) => [d, L.balances[L.historyStart + i]]),
        bals: state.bals, gap: M.balances[M.dayIndex.get('2026-11-08')],
        dayBefore: M.balances[M.dayIndex.get('2026-11-07')]};""",
    )
    assert r["first"] == "2026-11-01"  # there is no earlier balance from the bank
    known = {b["d"]: b["total"] for b in r["bals"]}
    assert all(v == known[d] for d, v in r["values"] if d in known)
    assert r["gap"] == r["dayBefore"]  # a day without a bank sync keeps the last balance


def test_month_ends_match_everywhere(app):
    assert_month_ends_match(js(app, f"const L = buildTimeline(); return {MONTH_ENDS.format(n=36)};"))


def test_month_ends_with_several_loans_and_extra_repayments(app):
    assert_month_ends_match(
        js(
            app,
            THREE_LOANS
            + f"""
      state.loans[0].extras = [{{m: '2027-03', a: 1500}}, {{m: '2026-12', a: 300}}];
      const L = buildTimeline(); return {MONTH_ENDS.format(n=36)};""",
        )
    )


def test_month_ends_without_a_bank_balance(app):
    assert_month_ends_match(js(app, f"state.sync = null; const L = buildTimeline(); return {MONTH_ENDS.format(n=24)};"))


def test_month_end_of_a_closed_month(app):
    r = js(
        app,
        """state.actual[CUR] = 7777; const L = buildTimeline();
      return [L.balances[L.today], L.balances[L.monthEnds[0]], L.balances[L.monthEnds[1]],
      endBalance(addM(CUR, 1))];""",
    )
    assert r[0] == r[1] == 7777
    assert r[2] == pytest.approx(r[3], abs=0.01)


def test_payments_are_on_their_day(app):
    r = js(
        app,
        """const L = buildTimeline(), on = d => L.paymentsOn(L.dayIndex.get(d)).map(e => [e.name,
            Math.round(e.a * 100) / 100]);
      return {salary: on('2026-11-28'), rent: on('2026-11-30'), broadcasting: on('2026-12-15'),
        instalment: on('2026-12-31'), electricity: on('2026-12-01'), april: on('2027-04-28')};""",
    )
    assert ["Salary", 3480] in r["salary"]
    assert ["Rent", -820] in r["rent"]
    assert ["Broadcasting fee", -55.08] in r["broadcasting"]
    assert ["Loan instalment Car loan", -260] in r["instalment"]
    assert ["Electricity", -48] in r["electricity"]
    assert ["Salary", 3620] in r["april"]


def test_booked_payments_are_no_longer_due(app):
    """The car instalment waits as a suggestion of 12 November, electricity was debited on 1 November."""
    r = js(
        app,
        """const L = buildTimeline(), names = [];
      for (let i = L.today + 1; i <= L.monthEnds[0]; i++) names.push(...L.paymentsOn(i).map(e => e.name));
      return names;""",
    )
    assert "Loan instalment Car loan" not in r and "Electricity" not in r
    assert "Rent" in r and "Salary" in r


def test_early_payment_does_not_count_twice(app):
    """December’s electricity already leaves on 12 November: the bank balance includes it, December does not."""
    r = js(
        app,
        """state.tx.push({id: 'e1', d: '2026-11-12', a: 48, c: 'p_wohnen', k: 'fix', p: 'p_wohnen',
        v: 'v_strom', for: '2026-12', n: 'City utilities', s: 'bank'});
      const L = buildTimeline(), names = d => L.paymentsOn(L.dayIndex.get(d)).map(e => e.name);
      return {early: projectMonthEnd().early.length, dec: names('2026-12-01'), jan: names('2027-01-01'),
        nov: [L.balances[L.monthEnds[0]], accountEnd()],
        after: [L.balances[L.monthEnds[1]], endBalance('2026-12')]};""",
    )
    assert r["early"] == 1
    assert "Electricity" not in r["dec"] and "Electricity" in r["jan"]
    assert r["nov"][0] == pytest.approx(r["nov"][1], abs=0.01)
    assert r["after"][0] == pytest.approx(r["after"][1], abs=0.01)


def test_one_off_is_a_single_payment_at_the_start_of_the_month(app):
    """Leisure €260 instead of €110 in December is €150 more, below the threshold. From €250 more it is a payment."""
    r = js(
        app,
        """const oneOffsOn = (L, day) => L.paymentsOn(L.dayIndex.get(day)).filter(e => e.entryType === 'onceOnly'),
        oneOffs = L => oneOffsOn(L, '2027-02-01').map(e => [e.name, e.a]);
      const previous = buildTimeline(), older = oneOffs(previous);
      planOf('fh').outliers.push({m: '2027-02', a: 1110, note: 'Ski holiday'});
      const L = buildTimeline();
      return {older, fresh: oneOffs(L), ending: [L.balances[L.monthEnds[3]], endBalance('2027-02')],
        small: oneOffsOn(previous, '2026-12-01').length};""",
    )
    assert r["older"] == [] and r["small"] == 0
    assert r["fresh"] == [["Ski holiday", -1000]]
    assert r["ending"][0] == pytest.approx(r["ending"][1], abs=0.01)


def test_upcoming_expense_leaves_on_its_day(app):
    r = js(
        app,
        """state.upcoming = [
        {id: 'v1', d: '2026-11-20', a: 300, c: 'ak', n: 'Lamp', x: upcomingCandidates().map(t => t.id)},
        {id: 'v2', d: '2027-01-10', a: 80, c: 'ak', n: 'Shelf', x: []}]; resetUpcomingCache();
      const L = buildTimeline(), names = d => L.paymentsOn(L.dayIndex.get(d)).map(e => e.name);
      return {nov: names('2026-11-20'), jan: names('2027-01-10'), ending: range(CUR, addM(CUR, 3))
        .map((k, q) => [L.balances[L.monthEnds[q]], k === CUR ? accountEnd() : endBalance(k)])};""",
    )
    assert "Lamp" in r["nov"] and "Shelf" in r["jan"]
    for line, elsewhere in r["ending"]:
        assert line == pytest.approx(elsewhere, abs=0.01)


def open_on(browser, site, *date):
    """The app on another day"""
    page = new_page(browser)
    page.clock.set_fixed_time(datetime(*date, 10, 30, tzinfo=ZoneInfo("Europe/Berlin")))
    app = App(page)
    page.goto(site["url"] + "/?demo")
    page.wait_for_function("window.modulesReady")
    page.click("#unlock")
    page.wait_for_timeout(400)
    return app


def test_on_the_last_day_of_the_month(browser, site):
    """Salary and rent are still outstanding on 30 November. Today the line shows the bank balance and only what is
    there is free; the outstanding payments follow tomorrow, and the later month ends are right."""
    a = open_on(browser, site, 2026, 11, 30)
    r = js(
        a,
        """const L = buildTimeline(),
        expected = L.paymentsOn(L.today + 1).filter(z => z.expectedDay).map(z => [z.name, z.expectedDay]);
      return {today: L.days[L.today], bank: bankNow().total, atToday: L.balances[L.today], freeAt: freeAt(L, L.today),
        nov: [L.balanceAtMonthEnd(0), accountEnd()],
        ending: [1, 2, 3].map(q => [L.balanceAtMonthEnd(q), endBalance(addM(CUR, q))]),
        expected, paydays: L.paydays.slice(0, 3).map(i => L.days[i]),
        plan: monthChange(L, 1) - (endBalance('2026-12') - accountEnd())};""",
    )
    a.page.context.close()
    assert a.errors == []
    assert r["today"] == "2026-11-30" and r["atToday"] == r["bank"]
    assert r["freeAt"] <= r["bank"] - 5000
    assert ["Salary", "2026-11-28"] in r["expected"] and ["Rent", "2026-11-30"] in r["expected"]
    assert r["nov"][0] == pytest.approx(r["nov"][1], abs=0.01)
    for line, elsewhere in r["ending"]:
        assert line == pytest.approx(elsewhere, abs=0.01)
    assert r["paydays"] == ["2026-11-30", "2026-12-28", "2027-01-28"]  # December’s payday stays the 28th
    assert r["plan"] == pytest.approx(0, abs=0.01)


def test_payment_due_today_says_so(app):
    """The music subscription is due today and not booked yet. The line counts it tomorrow, the row says when."""
    app.go("account")
    row = app.page.locator("#account-upcoming .row", has_text="Music subscription").first.inner_text()
    row = row.replace("\xa0", " ")
    assert "due today" in row and "13 November" not in row


# ---------- Hypothetical extra repayment and free money ----------


def test_extra_repayment_changes_line_remaining_debt_and_interest(app):
    r = js(
        app,
        """const A = buildTimeline(), B = buildTimeline({extras: {l_auto: [{m: '2027-01', a: 1000}]}}), q = 2;
      return {before: [A.balances[A.monthEnds[1]], B.balances[B.monthEnds[1]]],
      jan: A.balances[A.monthEnds[q]] - B.balances[B.monthEnds[q]],
        rest: A.remainingDebt.l_auto[q] - B.remainingDebt.l_auto[q],
        debtFreeMonth: [A.debtFreeMonth, B.debtFreeMonth], interest: [A.interest, B.interest],
        later: B.balances[B.monthEnds[30]] - A.balances[A.monthEnds[30]], untouched: state.loans[0].extras.length};""",
    )
    assert r["before"][0] == pytest.approx(r["before"][1])
    assert r["jan"] == pytest.approx(1000) and r["rest"] == pytest.approx(1000)
    assert r["debtFreeMonth"][1] < r["debtFreeMonth"][0]
    assert 0 < r["interest"][1] < r["interest"][0]
    # in the end exactly the saved interest remains
    assert r["later"] == pytest.approx(r["interest"][0] - r["interest"][1], abs=0.02)
    assert r["untouched"] == 0


def test_free_money_keeps_the_reserve_for_twelve_months(app):
    r = js(
        app,
        """state.reserve = 3000; const L = buildTimeline(), i = L.paydays[0], f = freeAt(L, i),
        spending = a => { const N = buildTimeline({payments: [{i, a: -a, name: 'Purchase'}]});
        return N.balances[lowestDay(N, i)]; };
      return {day: L.days[i], f, exact: spending(f), more: spending(f + 20)};""",
    )
    assert r["day"] == "2026-11-28"
    assert r["f"] > 0 and r["f"] % 10 == 0
    assert r["exact"] >= 3000
    assert r["more"] < 3000


def test_going_into_the_red_within_twelve_months(app):
    r = js(
        app,
        """const previous = tightSpot(buildTimeline()); state.loans[0].extras = [];
      planOf('ak').outliers.push({m: '2027-07', a: 30000, note: 'Kitchen'});
      const L = buildTimeline(), E = tightSpot(L);
      return {previous, day: L.days[E.i], v: E.v, minus: E.minus, k: E.k};""",
    )
    assert r["previous"] is None or not r["previous"]["minus"]
    assert r["minus"] is True and r["k"] == "2027-07" and r["v"] < 0


# ---------- Can I? ----------


def test_buying_works_as_early_as_possible(app):
    r = js(
        app,
        """state.reserve = 3000; const L = buildTimeline(), f = freeAt(L, L.paydays[0]),
        g = canAfford({entryType: 'buy', a: f}), h = canAfford({entryType: 'buy', a: 10});
      return {f, ok: g.ok, day: L.days[g.i], lowest: g.lowestBalance, tenOn: L.days[h.i],
        cost: g.before.balances[g.before.monthEnds[12]] - g.after.balances[g.after.monthEnds[12]]};""",
    )
    assert r["ok"] and r["day"] <= "2026-11-28"
    assert r["lowest"] >= 3000 - 1
    assert r["tenOn"] == "2026-11-12"
    assert r["cost"] == pytest.approx(r["f"])


def test_buying_too_early_names_the_first_day(app):
    r = js(
        app,
        """state.reserve = 3000; const L = buildTimeline(), later = L.paydays[8],
        a = Math.max(100, freeAt(L, later)), g = canAfford({entryType: 'buy', a, i: L.today});
      return {ok: g.ok, suits: g.earliestDay == null ? null : L.days[g.earliestDay], a, freeAt: freeAt(L, L.today)};""",
    )
    if r["a"] > r["freeAt"]:
        assert r["ok"] is False
        assert r["suits"] and r["suits"] > "2026-11-12"


def test_buying_too_much_names_the_maximum(app):
    r = js(
        app,
        """state.reserve = 3000; const g = canAfford({entryType: 'buy', a: 900000});
      return {ok: g.ok, suits: g.earliestDay, over: g.atMost, freeAt: freeAt(g.before, g.atMost.i)};""",
    )
    assert r["ok"] is False and r["suits"] is None
    assert r["over"]["a"] == r["freeAt"] > 0


def test_buying_from_a_pot(app):
    """From the service charge reserve (€600 or more) the current account only pays what the pot is short of."""
    r = js(
        app,
        """state.reserve = 3000; const inPot = potBal('nk'),
        buy = a => canAfford({entryType: 'buy', a, fromPot: 'nk', i: buildTimeline().today}), g = buy(inPot + 150),
        h = buy(100);
      return {inPot, fromPot: g.fromPot, giro: g.fromAccount, full: h.fromAccount,
      change: h.before.balances[h.before.monthEnds[3]] - h.after.balances[h.after.monthEnds[3]]};""",
    )
    assert r["fromPot"] == pytest.approx(r["inPot"]) and r["giro"] == pytest.approx(150)
    assert r["full"] == 0 and r["change"] == pytest.approx(0)


def test_pot_grows_until_the_purchase(app):
    """The holiday account gets €200 a month. November’s is still due and comes tomorrow, then each on the 1st."""
    r = js(
        app,
        """const L = buildTimeline();
      return [potBalanceOn('urlaub', L.today, L), potBalanceOn('urlaub', L.dayIndex.get('2027-02-28'), L)];""",
    )
    assert r[1] - r[0] == pytest.approx(800)


def test_monthly_cost_counts_every_month(app):
    r = js(
        app,
        """state.reserve = 1000; const g = canAfford({entryType: 'monthly', a: 20});
      return {day: g.before.days[g.i],
      dif: [1, 6].map(q => g.before.balances[g.before.monthEnds[q]] - g.after.balances[g.after.monthEnds[q]])};""",
    )
    assert r["day"] == "2026-12-01"
    assert r["dif"] == [pytest.approx(20), pytest.approx(20 * 6)]  # December to May


def test_repayment_goes_to_the_most_expensive_loan_first(app):
    r = js(
        app,
        THREE_LOANS
        + """state.reserve = 1000;
      const g = canAfford({entryType: 'repay', a: 6500, i: buildTimeline().paydays[1]});
      return {pieces: g.pieces.map(t => [t.l, t.m, Math.round(t.a)]), interestSaved: g.interestSaved};""",
    )
    assert r["pieces"][0][0] == "l_a" and r["pieces"][1][0] == "l_b"
    assert sum(t[2] for t in r["pieces"]) == pytest.approx(6500, abs=1)
    assert {t[1] for t in r["pieces"]} == {"2026-12"}
    assert r["interestSaved"] > 0


def test_calculation_is_fast_enough(app):
    """The slider recalculates on every move."""
    ms = js(
        app,
        THREE_LOANS
        + """const t = performance.now();
      for (let i = 0; i < 5; i++) canAfford({entryType: 'repay', a: 1000 + i});
      return (performance.now() - t) / 5;""",
    )
    assert ms < 120


# ---------- What causes it ----------


def reason(app, code):
    return app.js(
        "(() => { "
        + code
        + """; const e = tightSpot(buildTimeline()), g = e && tightReason(e);
        return e && {k: e.k, shortfall: e.shortfall,
          g: g && {name: g.name, a: g.a, entryType: g.entryType, k: g.k}}; })()"""
    )


def test_reason_is_this_months_extra_repayment(app):
    """The repayment leaves in November, the account only goes into the red later: the repayment is named"""
    found = reason(
        app,
        """state.loans[0].bal = 40000; state.loans[0].til = 200;
        state.loans[0].extras = [{m: CUR, a: 12000}]; state.sync.balances.Giro = 9000""",
    )
    assert found["g"] == {"name": "Extra repayments", "a": 12000, "entryType": "extraRepayment", "k": "2026-11"}


def test_no_reason_that_does_not_explain_the_gap(app):
    """A little too little every month: the small yearly contract is not to blame"""
    found = reason(
        app,
        """state.plans.ak.stages = [{from: '2025-09', a: 1400}]; state.sync.balances.Giro = 5600;
        state.plans.ak.outliers = []""",
    )
    assert found["shortfall"] > 2000 and found["g"] is None


# ---------- Extra repayment this month: only paid once more than the instalment has gone out ----------

MONTH_END = """(() => { const L = buildTimeline(); return {account: accountEnd(), line: L.balances[L.monthEnds[0]],
    extra: L.paymentsOn(L.paydays[0]).filter(e => e.entryType === 'extra').map(e => e.a)}; })()"""


def pay_loan(app, a, tx_id="kx"):
    """Payment towards the loan: the money is gone and the transaction is there"""
    app.js(
        """([id, a]) => { state.tx.push({id, d: TODAY, a, c: 'kredit', k: 'fix', p: 'kredit', l: 'l_auto',
            n: 'Autobank', s: 'bank'}); state.sync.balances.Giro -= a; }""",
        [tx_id, a],
    )


def test_planned_repayment_is_still_due_when_the_instalment_has_been_paid(app):
    assert app.js("baseTimeline().openLoans.size") == 0  # November’s instalment is booked
    before, dev = app.js(MONTH_END), app.js("planCompare(CUR).dev")
    app.js("state.loans[0].extras = [{m: CUR, a: 1000}]")
    planned = app.js(MONTH_END)
    assert planned["account"] == pytest.approx(before["account"] - 1000)
    assert planned["line"] == pytest.approx(planned["account"]) and planned["extra"] == [-1000]
    # Transferred: the same figure at month end, now it is part of the balance
    pay_loan(app, 1000)
    paid = app.js(MONTH_END)
    assert paid["account"] == pytest.approx(planned["account"]) and paid["line"] == pytest.approx(paid["account"])
    assert paid["extra"] == []
    # It is planned too: the difference to the plan does not change, neither before nor after
    assert app.js("planCompare(CUR).dev") == pytest.approx(dev)
    app.js("state.tx.pop(); state.sync.balances.Giro += 1000")
    assert app.js("planCompare(CUR).dev") == pytest.approx(dev)


def test_repayment_partly_paid(app):
    app.js("state.loans[0].extras = [{m: CUR, a: 1000}]")
    before = app.js(MONTH_END)
    pay_loan(app, 600)
    r = app.js(MONTH_END)
    assert r["account"] == pytest.approx(before["account"]) and r["extra"] == [pytest.approx(-400)]
    assert app.js("repaid(state.loans[0], baseTimeline())") == pytest.approx(600)


def test_instalment_and_repayment_in_one_transaction_or_the_repayment_first(app):
    app.js("""state.tx = state.tx.filter(t => !(t.l && monthKey(t.d) === CUR));
        state.pending = state.pending.filter(p => !p.l); state.loans[0].extras = [{m: CUR, a: 1000}]""")
    still_due = "(() => { const o = loanStillDue(state.loans[0], CUR); return [o.rate, o.extra]; })()"
    assert app.js(still_due) == [260, 1000]
    pay_loan(app, 1000, "repayment_only")
    assert app.js(still_due) == [260, 0]
    pay_loan(app, 260, "instalment")
    assert app.js(still_due) == [0, 0]
    app.js("state.tx = state.tx.filter(t => t.id !== 'instalment' && t.id !== 'repayment_only')")
    pay_loan(app, 1260, "both")
    assert app.js(still_due) == [0, 0]


# What must not happen in the chart: two labels on top of each other, one outside or a flagpole through a label
CHART_FAULTS = """(() => { const svg = document.querySelector('#view .chart svg'),
    w = +svg.getAttribute('width') || svg.viewBox.baseVal.width, out = [];
  const T = [...svg.querySelectorAll('text')].filter(t => !t.closest('#crosshair'))
    .map(t => [t.textContent, t.getBBox()]);
  T.forEach(([t, b], i) => {
    if (b.x < -0.5 || b.x + b.width > w + 0.5 || b.y < -0.5)
      out.push(`outside: ${t} ${b.x}+${b.width} of ${w}, y ${b.y}`);
    T.slice(i + 1).forEach(([u, c]) => {
      if (b.x < c.x + c.width - 1 && c.x < b.x + b.width - 1 && b.y < c.y + c.height - 3 && c.y < b.y + b.height - 3)
        out.push('overlap: ' + t + ' / ' + u); }); });
  svg.querySelectorAll('path.mast').forEach(p => {
    const [, x, top, bottom] = p.getAttribute('d').match(/M([\\d.-]+) ([\\d.-]+)V([\\d.-]+)/).map(Number);
    T.forEach(([t, b]) => {
      if (x > b.x && x < b.x + b.width && Math.max(top, bottom) > b.y + 3
          && Math.min(top, bottom) < b.y + b.height - 3 && !t.includes('€')) out.push('flagpole through ' + t); }); });
  if (!T.some(([t]) => t === 'today')) out.push('today is missing');
  return out; })()"""
SITUATIONS = {
    "demo": "",
    "no_reserve": "state.reserve = 0",
    "high_reserve": "state.reserve = 25000",
    "in_the_red": "state.sync.balances.Giro = -900",
    "purchases": """addToPlan('ak', addD(TODAY, 100), 1200, 'Sofa');
        addToPlan('ak', addD(TODAY, 12), 300, 'A very long name for one purchase')""",
    "large_balance": "state.sync.balances.Giro = 512345",
}


@pytest.mark.parametrize("width", [402, 360])
def test_chart_labels_never_collide(browser, site, width):
    """Today, payday and low point sit elsewhere on every day of the month: labels never overlap or leave the chart."""
    faults = []
    for day in (1, 12, 24, 27, 28, 30):
        a = open_on(browser, site, 2026, 11, day)
        a.page.set_viewport_size({"width": width, "height": 874})
        a.js("window.__saved = JSON.stringify([state.reserve, state.sync, state.plans])")
        for name, situation in SITUATIONS.items():
            a.js("""(() => { const [r, s, p] = JSON.parse(window.__saved);
                state.reserve = r; state.sync = s; state.plans = p; })()""")
            if situation:
                a.js(f"(() => {{ {situation}; }})()")
            for n in (1, 3, 12):
                a.js("n => { state.timeSpan = n; rerender(); }", n)
                found = a.js(CHART_FAULTS)
                if found:
                    faults.append((day, name, n, found))
        assert a.errors == []
        a.page.context.close()
    assert faults == []


def test_purchase_is_a_flag_and_today_stays(app):
    app.js("addToPlan('ak', addD(TODAY, 20), 1200, 'Sofa'); rerender()")
    for n in (1, 3, 12):
        app.js("n => { state.timeSpan = n; rerender(); }", n)
        t = app.js("[...document.querySelectorAll('#view .chart svg text')].map(t => t.textContent)")
        assert any("Sofa" in x and "1,200" in x for x in t) and "today" in t, n
