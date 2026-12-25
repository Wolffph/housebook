"""The two figures of the month, calculation rules: open budget per category, the end of the running month (the same
number as the projection) and the comparison with the plan. Most important rule: the effects of all rows add up to the
difference, to the cent. Invented demo data on 12 November 2026."""

import sys

import pytest
from conftest import ROOT
from helpers import COMPARE_JS, reopen_on


@pytest.fixture
def w(app):
    app.js(COMPARE_JS)
    return app


def row(P, row_id):
    return next((r for r in P["rows"] if r["id"] == row_id), None)


def check_adds_up(P, allow_rest=False):
    assert P["dev"] == pytest.approx(P["end"] - P["expected"], abs=0.001)
    assert P["real"] == pytest.approx(P["end"]) and P["target"] == pytest.approx(P["expected"])
    assert P["sum"] == pytest.approx(P["dev"], abs=0.005)
    if not allow_rest:
        assert row(P, "rest") is None, row(P, "rest")


# ---------- open budget per category ----------


def test_overspent_category_does_not_cancel_open_budget(w):
    r = w.js("""(() => { clearMonth(); const p = planMonth(CUR); buy('x1', 'ak', p.ak + 90); const x = model(CUR);
        return {eff: x.varEff, open: x.open, plan: x.planVar, ak: p.ak, unconfirmed: x.openByCategory}; })()""")
    assert r["eff"] == pytest.approx(r["plan"] + 90)
    assert r["open"] == pytest.approx(r["plan"] - r["ak"]) and r["unconfirmed"]["ak"] == 0


def test_refund_is_no_new_budget(w):
    r = w.js("""(() => { clearMonth(); const p = planMonth(CUR); buy('x1', 'mo', 30); const a = model(CUR);
        buy('x2', 'mo', -25); const b = model(CUR);
        return {a: [a.varEff, a.open], b: [b.varEff, b.open], mo: p.mo, unconfirmed: b.openByCategory.mo}; })()""")
    assert r["b"][0] == pytest.approx(r["a"][0] - 25) and r["b"][1] == pytest.approx(r["a"][1])
    assert r["unconfirmed"] == pytest.approx(r["mo"] - 30)


def test_upcoming_uses_up_open_budget(w):
    r = w.js("""(() => { clearMonth(); const a = model(CUR);
        state.upcoming = [{id: 'v1', a: 40, d: '2026-11-20', c: 'mo', n: ''}]; const b = model(CUR);
        return [a.varEff, b.varEff, a.open - b.open]; })()""")
    assert r[0] == pytest.approx(r[1]) and r[2] == pytest.approx(40)


def test_closed_month_has_only_what_was_spent(w):
    assert w.js("(() => { const x = model('2026-10'); return x.varEff === x.spentVar && x.open === 0; })()")


def test_suggestions_lower_only_their_category(w):
    r = w.js("""(() => { clearMonth(); matchBank(); const p = planMonth(CUR),
        rest = () => { matchBank(); return projectMonthEnd().open; }, r0 = rest();
        const v = (id, a, c, o = {}) => state.pending.push(
          {id, d: '2026-11-11', a, c, n: 'New ' + id, s: 'bank', k: 'var', dir: 'out', ...o});
        v('p1', 30, 'mo'); const r1 = rest(); v('p2', 25, ''); const r2 = rest();
        v('p3', p.ak + 80, 'ak'); const r3 = rest(); v('p4', 20, 'mo', {d: '2026-10-31'}); const r4 = rest();
        return {d: [r0 - r1, r1 - r2, r2 - r3, r3 - r4], ak: p.ak}; })()""")
    # nothing without a category, at most the plan when overspent; last month's suggestion counts there
    assert r["d"] == pytest.approx([30, 0, r["ak"], 0])


# ---------- end of the running month ----------


def test_month_end_is_the_projection_and_next_month_starts_there(w):
    r = w.js("""(() => { const nx = addM(CUR, 1), x = model(nx);
        const december = () => endBalance(nx)
          - (x.income - x.fix - x.save - x.varEff + potTransfers(nx) - unassignedNet(nx));
        const withBank = [endBalance(CUR), projectMonthEnd().end, december()];
        setBalanceCache(new Map()); const cached = [endBalance(nx), endBalance(CUR)]; setBalanceCache(null);
        const uncached = [endBalance(nx), endBalance(CUR)]; state.sync = null;
        return {withBank, cached, uncached, without: [endBalance(CUR), forecast(CUR), december()]}; })()""")
    assert r["withBank"] == pytest.approx([r["withBank"][0]] * 3)
    assert r["cached"] == pytest.approx(r["uncached"])
    assert r["without"] == pytest.approx([r["without"][0]] * 3)
    assert abs(r["withBank"][0] - r["without"][0]) > 1  # the test tells the two numbers apart


# ---------- comparison with the plan ----------


def test_no_comparison_for_future_months_and_the_first_month(w):
    assert w.js("[planCompare(addM(CUR, 1)), planCompare(firstActual())]") == [None, None]


def test_running_month_of_the_demo(w):
    P = w.js("comparison(CUR)")
    check_adds_up(P, allow_rest=True)
    assert P["openSum"] == pytest.approx(w.js("projectMonthEnd().open"))
    assert [o["a"] for o in P["open"]] == sorted((o["a"] for o in P["open"]), reverse=True)


def test_running_month_explains_every_category(w):
    P = w.js("""(() => { clearMonth(); const p = planMonth(CUR);
        buy('x1', 'ak', p.ak + 90); buy('x2', 'mo', 60); buy('x3', 'mo', -45);
        buy('x4', 'fh', 3000); buy('x5', 'fh', -3400); matchBank(); return {...comparison(CUR), p}; })()""")
    check_adds_up(P)
    ak, mo, fh, p = row(P, "ak"), row(P, "mo"), row(P, "fh"), P["p"]
    assert ak["type"] == "cat" and ak["effect"] == pytest.approx(-90) and ak["actual"] == pytest.approx(p["ak"] + 90)
    assert mo["effect"] == pytest.approx(45) and [mo["out"], mo["back"], mo["actual"]] == pytest.approx([60, 45, 15])
    assert fh["effect"] == pytest.approx(p["fh"] + 400) and [fh["out"], fh["back"]] == pytest.approx([3000, 3400])
    # a category without spending is still open, so it is no difference
    assert row(P, "lm") is None and next(o for o in P["open"] if o["id"] == "lm")["a"] == pytest.approx(p["lm"])
    assert not any(o["id"] in ("ak", "fh") for o in P["open"])


def test_running_month_with_upcoming_and_suggestions(w):
    P = w.js("""(() => { clearMonth(); const p = planMonth(CUR);
        state.upcoming = [{id: 'v1', a: p.ak + 70, d: '2026-11-25', c: 'ak', n: ''}];
        const v = (id, a, c, o = {}) => state.pending.push(
          {id, d: '2026-11-11', a, c, n: 'New ' + id, s: 'bank', k: 'var', dir: 'out', ...o});
        v('p1', p.mo + 33, 'mo'); v('p2', 21, ''); v('p3', 80, 'fh', {k: 'gut', dir: 'in'});
        v('p4', 120.5, '', {k: 'erst', dir: 'in'});
        matchBank(); return {...comparison(CUR), p}; })()""")
    check_adds_up(P)
    assert row(P, "ak")["effect"] == pytest.approx(-70) and row(P, "mo")["effect"] == pytest.approx(-33)
    assert row(P, "fh")["effect"] == pytest.approx(80) and row(P, "fh")["back"] == pytest.approx(80)
    pending = row(P, "pend")
    assert pending["type"] == "pend" and pending["n"] == 2 and pending["effect"] == pytest.approx(120.5 - 21)


def test_running_month_items_booked_and_expected(w):
    """Electricity 48 -> 70 booked, mobile 22 suggested at 30, rent still expected, loan instalment higher."""
    P = w.js("""(() => { clearMonth(); buy('s', 'p_wohnen', 70, '2026-11-01', {k: 'fix', p: 'p_wohnen', v: 'v_strom'});
        buy('k', 'kredit', 300, '2026-11-12', {k: 'fix', p: 'kredit', l: 'l_auto'});
        state.pending = [{id: 'h', d: '2026-11-03', a: 30, c: 'p_abos', p: 'p_abos', v: 'v_handy', n: 'Mobilfunk',
          s: 'bank', k: 'fix', dir: 'out'}];
        matchBank();
        return {...comparison(CUR), housing: planFor('p_wohnen', CUR), loan: loanInstalments(CUR)}; })()""")
    check_adds_up(P)
    housing, loan, subscriptions = row(P, "p_wohnen"), row(P, "kredit"), row(P, "p_abos")
    assert housing["type"] == "items" and housing["effect"] == pytest.approx(-22)
    assert housing["actual"] == pytest.approx(P["housing"] + 22)
    assert housing["open"] == pytest.approx(P["housing"] - 48)
    assert loan["effect"] == pytest.approx(P["loan"] - 300) and loan["open"] == 0
    # mobile 8 € dearer; the occasional streaming is planned but not expected: 12.99 saved, together under 5 €
    assert subscriptions is None and row(P, "small")["effect"] == pytest.approx(12.99 - 8)


def test_early_and_late_payment_is_no_difference(w):
    """December's share already paid in November, October's only in November: neither counts for November."""
    r = w.js("""(() => { matchBank(); const a = comparison(CUR);
        buy('f', 'p_wohnen', 48, '2026-11-12', {k: 'fix', p: 'p_wohnen', v: 'v_strom', for: '2026-12'});
        buy('l', 'p_wohnen', 39.99, '2026-11-02', {k: 'fix', p: 'p_wohnen', v: 'v_net', for: '2026-10'}); matchBank();
        return [a, comparison(CUR), projectMonthEnd().early.length]; })()""")
    assert r[2] == 1
    check_adds_up(r[0]), check_adds_up(r[1])
    assert r[1]["dev"] == pytest.approx(r[0]["dev"])


def test_salary_with_remainder_as_suggestion(w):
    P = w.js("""(() => { const a = planFor('p_gehalt', CUR) + 210;
        state.pending.push({id: 'g', d: '2026-11-12', a, c: 'p_gehalt', p: 'p_gehalt', v: 'v_gehalt', for: CUR,
          n: 'Example AG Salary', s: 'bank', k: 'in', dir: 'in'});
        matchBank(); return {...comparison(CUR), split: !!salarySplit(state.pending.at(-1))}; })()""")
    assert P["split"]
    check_adds_up(P)
    assert row(P, "p_var")["actual"] == pytest.approx(210) and row(P, "p_gehalt") is None


def test_pot_withdrawal_in_comparison(w):
    """The withdrawal raises plan and balance alike; with a matching credit it counts as a refund."""
    r = w.js("""(() => { clearMonth(); matchBank(); const a = comparison(CUR);
        state.potTx.push({id: 'q1', pot: 'urlaub', d: '2026-11-09', a: -640, n: 'Transfer', k: 'transfer', giro: true});
        matchBank(); const b = comparison(CUR);
        buy('g', 'hd', -640, '2026-11-10'); matchBank(); return [a, b, comparison(CUR)]; })()""")
    for P in r:
        check_adds_up(P)
    assert r[1]["target"] == pytest.approx(r[0]["target"] + 640) and r[1]["dev"] == pytest.approx(r[0]["dev"])
    assert r[2]["dev"] == pytest.approx(r[0]["dev"] + 640) and row(r[2], "hd")["back"] == 640


def test_running_month_without_bank_balance(w):
    """Without a bank balance the forecast follows the plan: categories only, suggestions count once confirmed."""
    P = w.js("(() => { state.sync = null; buy('x', 'ak', 900); return comparison(CUR); })()")
    check_adds_up(P)
    assert {r["type"] for r in P["rows"]} <= {"cat", "small"}
    assert P["openSum"] == pytest.approx(w.js("model(CUR).open"))


def test_unexplained_amount_is_listed_as_rest(w):
    P = w.js("(() => { matchBank(); state.sync.balances.Giro -= 77; return comparison(CUR); })()")
    check_adds_up(P, allow_rest=True)
    assert row(P, "rest")["effect"] == pytest.approx(-77)


def test_closed_month(w):
    P = w.js("comparison('2026-08')")
    check_adds_up(P, allow_rest=True)
    assert P["open"] == [] and P["openSum"] == 0
    assert row(P, "p_vers")["effect"] == pytest.approx(-17) and row(P, "p_var")["effect"] == pytest.approx(150)
    x = w.js("(() => { const x = model('2026-08'); return {plan: x.plan, spent: x.spent}; })()")
    for r in (r for r in P["rows"] if r["type"] == "cat"):
        assert r["effect"] == pytest.approx(x["plan"][r["id"]] - x["spent"][r["id"]])


def test_yearly_budget_is_marked(w):
    P = w.js("""(() => { state.cats.find(c => c.id === 'ak').yearly = true; buy('x', 'ak', 900);
        return comparison(CUR); })()""")
    assert row(P, "ak")["yearly"] is True and not any(r.get("yearly") for r in P["rows"] if r["id"] != "ak")


def test_random_data_states(w):
    """100 random data states: effects add up to the difference; with a fitting bank balance nothing is unexplained."""
    r = w.js("""(() => {
      let z = 7; const rnd = () => (z = z * 16807 % 2147483647) / 2147483647,
        int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = L => L[int(0, L.length - 1)];
      const cent = (a, b) => int(a * 100, b * 100) / 100, day = () => `2026-11-${pad2(int(1, 12))}`;
      const FIELDS = ['tx', 'pending', 'upcoming', 'potTx', 'actual', 'sync', 'cats'];
      const base = structuredClone(Object.fromEntries(FIELDS.map(f => [f, state[f]]))), cats = active().map(c => c.id);
      const failures = [], n = {dev: 0, pend: 0, early: 0, refund: 0, without: 0, shut: 0};
      const fix = [['p_wohnen', 'v_strom', 48], ['p_wohnen', 'v_net', 39.99], ['p_wohnen', 'v_miete', 820],
        ['p_abos', 'v_handy', 22], ['p_hobby', 'v_gym', 24.99], ['p_vers', '', 165]];
      const kinds = [{k: 'var', dir: 'out'}, {k: 'var', dir: 'out'}, {k: 'gut', dir: 'in'}, {k: 'erst', dir: 'in'}];
      const amount = () => rnd() < 0.3 ? -cent(1, 500) : cent(1, 400);
      for (let i = 0; i < 100; i++){
        Object.assign(state, structuredClone(base)); clearMonth();
        for (let j = int(0, 14); j--;) buy('k' + j, pick(cats), amount(), day());
        for (let j = int(0, 5); j--;) buy('m' + j, pick(cats), amount(), '2026-10-' + pad2(int(1, 31)));
        fix.forEach(([p, v, a], j) => {
          const x = rnd(), b = Math.round(a * pick([1, 1, 0.9, 1.1, 1.14]) * 100) / 100;
          const m = rnd() < 0.15 ? {for: pick(['2026-10', '2026-12'])} : {};
          if (x < 0.4) buy('f' + j, p, b, day(), {k: 'fix', p, ...(v && rnd() < 0.7 ? {v, ...m} : {})});
          else if (x < 0.6) state.pending.push({id: 'pf' + j, d: day(), a: b, c: p, p, ...(v ? {v, ...m} : {}),
            n: 'Contract', s: 'bank', k: 'fix', dir: 'out'}); });
        if (rnd() < 0.4) buy('kr', 'kredit', pick([260, 300]), day(), {k: 'fix', p: 'kredit', l: 'l_auto'});
        else if (rnd() < 0.4) state.pending.push({id: 'pk', d: day(), a: 260, c: 'kredit', l: 'l_auto', n: 'Autobank',
          s: 'bank', k: 'kredit', dir: 'out'});
        for (let j = int(0, 5); j--;) state.pending.push({id: 'pv' + j, d: day(), a: cent(1, 300),
          c: pick([...cats, '', 'nosuchcat']), n: 'New' + j, s: 'bank', ...pick(kinds)});
        for (let j = int(0, 2); j--;) state.upcoming.push(
          {id: 'v' + j, a: cent(5, 400), d: '2026-11-' + int(12, 30), c: pick(cats), n: ''});
        if (rnd() < 0.3) state.potTx.push(
          {id: 'q', pot: 'urlaub', d: '2026-11-08', a: -cent(50, 700), n: 'U', k: 'transfer', giro: true});
        if (rnd() < 0.3) buy('al', 'al', -cent(5, 100), day(), {k: 'al'});
        if (rnd() < 0.2){ const dropped = pick(cats); state.cats.find(c => c.id === dropped).archived = true; }
        const bank = rnd() < 0.8; if (bank) matchBank(); else { state.sync = null; n.without++; }
        if (bank && rnd() < 0.15) state.actual[CUR] = state.sync.balances.Giro - 100, n.shut++;
        setBalanceCache(rnd() < 0.5 ? new Map() : null);
        ['2026-08', '2026-10', CUR].forEach(k => {
          const P = comparison(k), rest = P.rows.find(r => r.type === 'rest'), running = bank && !isClosed(k);
          const bad = Math.abs(P.sum - P.dev) >= 0.005 || Math.abs(P.dev - (endBalance(k) - planTarget(k))) >= 0.001
            || !P.rows.every(r => Number.isFinite(r.effect))
            || Math.abs(P.openSum - P.open.reduce((s, o) => s + o.a, 0)) >= 0.005
            || (k === CUR && (running || !bank) && rest)
            || P.rows.some(r => r.type !== 'small' && r.type !== 'rest' && Math.abs(r.effect) < DIFF_MIN);
          if (bad) failures.push({i, k, sum: P.sum, dev: P.dev, rest, rows: P.rows});
          if (k === CUR){
            n.dev += Math.abs(P.dev) > 1; n.pend += P.rows.some(r => r.type === 'pend');
            n.refund += P.rows.some(r => r.back > 0); const R = projectMonthEnd(); n.early += !!(R && R.early.length);
            } });
        if (bank && !isClosed(CUR) && Math.abs(endBalance(CUR) - projectMonthEnd().end) > 0.001)
          failures.push({i, end: endBalance(CUR)});
      }
      Object.assign(state, base); setBalanceCache(null);
      return {failures: failures.slice(0, 3), count: failures.length, n}; })()""")
    assert r["count"] == 0, r["failures"]
    assert r["n"]["dev"] > 80 and all(v >= 5 for v in r["n"].values()), r["n"]  # the cases really cover everything


# ---------- other days ----------


@pytest.mark.parametrize("day", ["2026-12-01", "2026-12-02"])
def test_previous_month_over_but_not_closed(w, day):
    reopen_on(w, day)
    r = w.js("""(() => { const x = model('2026-11'); return {plan: x.planVar, eff: x.varEff, spent: x.spentVar,
        open: x.open, unconfirmed: Object.values(x.openByCategory), P: planCompare(CUR), target: planTarget(CUR)};
        })()""")
    # November is over: no open budget left, even though it is not closed yet
    assert r["eff"] == pytest.approx(r["spent"]) and r["spent"] < r["plan"]
    assert r["open"] == 0 and not any(r["unconfirmed"])
    assert r["P"] is None and r["target"] is not None
    # the account balance still counts from the bank balance
    r = w.js("""(() => { state.pending = [];
        const b = v => { state.sync = {at: Date.now() / 1000, balances: {Giro: v}}; return accountEnd(); };
        const d = b(3000) - b(2000); state.actual['2026-11'] = 3000; return [d, !!planCompare(CUR)]; })()""")
    assert r == [pytest.approx(1000), True]


def test_open_previous_month_same_in_app_and_backend(w):
    sys.path.insert(0, str(ROOT / "backend" / "shared"))
    from ledger import model as M
    from ledger import stored

    reopen_on(w, "2026-12-02")
    w.js("state.sync = null")
    profile, tx, pending = w.js("[Store.profile(), state.tx, state.pending]")
    profile = stored.decode_profile(profile)
    for k in ("2026-11", "2026-12", "2027-01"):
        x = M.month_model(profile, tx, k, "2026-12")
        app_side = w.js("k => { const x = model(k); return [x.varEff, x.open, endBalance(k)]; }", k)
        backend = [x["effective_variable"], x["open"], M.Balances(profile, tx, pending, current="2026-12").end(k)]
        assert backend == pytest.approx(app_side, abs=0.01), k


SALARY = """extra => { clearMonth(); planOf('p_var').stages = [{from: '2025-09', a: 400}];
    state.pending = [{id: 'sal', d: '2026-11-27', a: planFor('p_gehalt', CUR) + extra, c: '', n: 'Example AG Salary',
      s: 'bank', k: 'in', dir: 'in', p: 'p_gehalt', v: 'v_gehalt'}]; matchBank(); }"""
SNAPSHOT = """({end: endBalance(CUR), account: accountEnd(), names: projectMonthEnd().expected.map(i => i.name),
    ...comparison(CUR)})"""


@pytest.mark.parametrize("extra", [400, 520, 0, -300])
def test_salary_with_remainder_is_not_expected_twice(w, extra):
    """Same end balance before and after confirming; only a part payment leaves the remainder item expected."""
    reopen_on(w, "2026-11-29")
    w.js(SALARY, extra)
    before = w.js(SNAPSHOT)
    name = w.js("itemOf('p_var').name")
    assert (name in before["names"]) == (extra <= 0)
    check_adds_up(before)
    w.js("confirmPending('sal')")
    assert w.js("state.tx.some(t => t.id === 'sal') && state.pending.length === 0")
    after = w.js(SNAPSHOT)
    check_adds_up(after)
    assert after["names"] == before["names"] and after["target"] == pytest.approx(before["target"])
    assert [after["end"], after["account"]] == pytest.approx([before["end"], before["account"]])
    # end balance from the bank balance: only what is really still to come is added
    assert after["dev"] == pytest.approx((0 if extra <= 0 else extra - 400) + min(extra, 0) + 12.99, abs=0.01)


def test_rest_item_counts_in_month_of_its_booking(w):
    """November's salary booked on 31 October covers both parts; December's, booked in November, leaves it open."""
    w.js("""window.paySalary = (id, d, m) => state.tx.push(
        {id, d, a: planFor('p_gehalt', CUR), ta: planFor('p_gehalt', CUR) + 400, c: 'p_gehalt', k: 'in',
          p: 'p_gehalt', v: 'v_gehalt', for: m, n: 'B', s: 'bank'},
        {id: id + '-r', of: id, d, a: 400, c: 'p_var', k: 'in', p: 'p_var', n: 'B', s: 'teil'});
        clearMonth(); planOf('p_var').stages = [{from: '2025-09', a: 400}]; 0""")
    name = w.js("itemOf('p_var').name")
    w.js("""state.tx = state.tx.filter(t => !(t.p === 'p_gehalt' && monthKey(t.d) === '2026-10'));
        paySalary('s1', '2026-10-31', CUR); matchBank()""")
    a = w.js(SNAPSHOT)
    assert name not in a["names"] and "Salary" not in a["names"]
    check_adds_up(a)
    w.js(
        "state.tx = state.tx.filter(t => !t.id.startsWith('s1')); paySalary('s2', '2026-11-12', '2026-12'); matchBank()"
    )
    b = w.js(SNAPSHOT)
    assert name in b["names"] and "Salary" in b["names"]
    check_adds_up(b)


def test_item_without_contract_is_paid_when_booked_or_suggested(w):
    """Insurance has no contract: booked or suggested in November means paid, in October it does not."""
    r = w.js("""(() => { clearMonth(); const n = itemOf('p_vers').name,
        expected = () => { matchBank(); return projectMonthEnd().expected.some(i => i.name === n); },
        out = [expected()];
        buy('o', 'p_vers', 165, '2026-10-30', {k: 'fix', p: 'p_vers'}); out.push(expected());
        buy('v', 'p_vers', 80, '2026-11-03', {k: 'fix', p: 'p_vers'}); out.push(expected()); state.tx.pop();
        state.pending = [{id: 'p', d: '2026-11-03', a: 165, c: 'p_vers', p: 'p_vers', n: 'V', s: 'bank', k: 'fix',
          dir: 'out'}]; out.push(expected()); return out; })()""")
    assert r == [True, True, False, False]


@pytest.mark.parametrize("withdrawals", [[500], [300, 200]])
@pytest.mark.parametrize("entry", [{"k": "gut", "c": "hd"}, {"k": "gut", "c": ""}, {"k": "erst", "c": ""}])
def test_pot_withdrawal_with_credit_suggestion_counts_once(w, withdrawals, entry):
    """Money from the pot is already there as a suggestion: counted once, before and after confirming."""
    w.js("clearMonth(); matchBank()")
    baseline = w.js(SNAPSHOT)
    w.js(
        """([amounts, entry]) => { amounts.forEach((a, i) => state.potTx.push(
            {id: 'e' + i, pot: 'urlaub', d: '2026-11-10', a: -a, k: 'transfer', giro: true, n: 'U'}));
        state.pending = [{id: 'g', d: '2026-11-11', a: 500, n: 'Own account', s: 'bank', dir: 'in', ...entry}];
        state.sync.balances.Giro += 500; }""",
        [withdrawals, entry],
    )
    before = w.js(SNAPSHOT)
    check_adds_up(before)
    assert before["target"] == pytest.approx(baseline["target"])
    assert before["end"] == pytest.approx(baseline["end"] + 500)
    w.js("confirmPending('g', {k: 'gut', c: 'hd'})")
    after = w.js(SNAPSHOT)
    check_adds_up(after)
    assert w.js("state.pending.length") == 0
    assert [after["target"], after["end"]] == pytest.approx([before["target"], before["end"]])


def test_pot_withdrawal_without_bank_balance_ignores_suggestions(w):
    r = w.js("""(() => { clearMonth(); state.sync = null; const a = planTarget(CUR);
        state.potTx.push({id: 'e', pot: 'urlaub', d: '2026-11-10', a: -500, k: 'transfer', giro: true, n: 'U'});
        const b = [planTarget(CUR), endBalance(CUR)];
        state.pending = [{id: 'g', d: '2026-11-11', a: 500, c: 'hd', n: 'K', s: 'bank', k: 'gut', dir: 'in'}];
        return [a, b, [planTarget(CUR), endBalance(CUR)]]; })()""")
    assert r[1][0] == pytest.approx(r[0] + 500) and r[2] == pytest.approx(r[1])


def test_bank_balance_counts_without_any_closed_month(w):
    r = w.js("""(() => { state.actual = {}; state.sync = {at: Date.now() / 1000, balances: {Giro: 3000}};
        const x = model('2026-12');
        return {bal: endBalance(CUR), end: projectMonthEnd().end, december: endBalance('2026-12'),
          buffer: x.buffer + potTransfers('2026-12') - unassignedNet('2026-12')}; })()""")
    assert r["bal"] == pytest.approx(r["end"]) and r["december"] == pytest.approx(r["end"] + r["buffer"])


EARLY = "buy('st', 'p_wohnen', 48, TODAY, {k: 'fix', p: 'p_wohnen', v: 'v_strom', for: '2026-12'})"


def test_close_month_states_the_account_balance(w):
    """With an early debit, forecast, projection and account balance differ; the account balance is shown."""
    w.js(f"{EARLY}; state.closeMan = CUR; location.hash = '#month'; rerender()")
    w.page.wait_for_timeout(300)
    account = w.js("e0(accountEnd())")
    assert account not in (w.js("e0(forecast(CUR))"), w.js("e0(endBalance(CUR))"))
    assert f"Expected in the account: {account}" in w.page.locator("#view").inner_text()
    w.page.fill("#closebal", w.js("nf2.format(accountEnd() + 100).replace(/,/g, '')"))
    w.page.click("[data-act='close-month']")
    w.page.wait_for_timeout(300)
    assert "+€100" in w.page.locator("#toast").inner_text()
    assert w.js("accountEnd() === state.actual[CUR]") and w.js("endBalance(CUR) - accountEnd()") == pytest.approx(48)


@pytest.mark.parametrize("day", ["2026-11-12", "2026-11-29", "2026-11-30"])
def test_timeline_without_bank_balance_ends_at_forecast(w, day):
    reopen_on(w, day)
    r = w.js("""(() => { state.sync = null;
        const snapshot = () => { const L = buildTimeline(); return [L.balanceAtMonthEnd(0), accountEnd()]; },
        a = snapshot();
        state.upcoming = [{id: 'v1', a: 90, d: TODAY, c: 'lm', n: ''},
          {id: 'v2', a: 700, d: '2026-11-08', c: 'ak', n: ''}, {id: 'v3', a: 60, d: '2026-12-04', c: 'ak', n: ''}];
        return [a, snapshot(), model(CUR).open]; })()""")
    assert r[2] > 1
    for line, figure in r[:2]:
        assert line == pytest.approx(figure)


# ---------- nothing is expected twice ----------

TWO_PARTS = """([own, extra]) => { clearMonth(); const v = contractOf(itemOf('p_gehalt'), 'v_gehalt');
    planOf('p_var').stages = [{from: '2025-09', a: 400}];
    itemOf('p_var').contracts = own
      ? [{id: 'vv', name: 'Variable', day: 28, every: 1, anchor: '2026-01', match: v.match, ...extra}] : [];
    matchBank(); }"""
ARRIVE = """L => { L.forEach(([id, a, p, v, d]) => state.pending.push(
    {id, d: d || '2026-11-27', a, c: p, n: 'Example AG Salary', s: 'bank', k: 'in', dir: 'in', p, v}));
    matchBank(); }"""
TARGETS = {
    "fixed": ("p_gehalt", "v_gehalt"),
    "rest-contract": ("p_var", "vv"),
    "rest-item": ("p_var", ""),
    "deleted": ("p_var", "vgone"),
}


def expected_income(S):
    """Salary parts the projection still expects"""
    return sorted(n for n in S["names"] if n in ("Salary", "Variable", "Variable pay"))


def assert_same_figures(a, b):
    assert [b["end"], b["account"], b["target"]] == pytest.approx([a["end"], a["account"], a["target"]])


# without an own contract on the remainder item, "rest-contract" would be the "deleted" case
@pytest.mark.parametrize(
    "target, own, extra",
    [
        (t, o, x)
        for o, x in [(False, {}), (True, {}), (True, {"a": 400}), (True, {"day": 12})]
        for t in TARGETS
        if o or t != "rest-contract"
    ],
)
def test_whole_salary_counts_once(w, target, own, extra):
    """€3,880 in one transfer, whichever contract or item the suggestion is attached to."""
    reopen_on(w, "2026-11-29")
    w.js(TWO_PARTS, [own, extra])
    before = w.js(SNAPSHOT)
    assert len(expected_income(before)) == 2
    w.js(ARRIVE, [["sal", 3880, *TARGETS[target]]])
    for step in ("suggested", "confirmed"):
        if step == "confirmed":
            w.js("confirmPending('sal')")
        S = w.js(SNAPSHOT)
        assert expected_income(S) == [], step
        assert_same_figures(before, S)
        check_adds_up(S)
        assert row(S, "p_gehalt") is None and row(S, "p_var") is None


@pytest.mark.parametrize("own", [False, True])
def test_fixed_pay_alone_leaves_variable_part_expected(w, own):
    reopen_on(w, "2026-11-29")
    w.js(TWO_PARTS, [own, {}])
    before = w.js(SNAPSHOT)
    w.js(ARRIVE, [["sal", 3480, "p_gehalt", "v_gehalt"]])
    for code in ("0", "confirmPending('sal')"):
        w.js(code)
        S = w.js(SNAPSHOT)
        assert expected_income(S) == ["Variable" if own else "Variable pay"]
        assert_same_figures(before, S)
        check_adds_up(S)


@pytest.mark.parametrize("target, own", [("fixed", False), ("fixed", True), ("rest-contract", True)])
@pytest.mark.parametrize("first", ["s1", "s2"])
def test_two_transfers_for_fixed_and_variable_pay(w, own, target, first):
    reopen_on(w, "2026-11-29")
    w.js(TWO_PARTS, [own, {}])
    before = w.js(SNAPSHOT)
    w.js(ARRIVE, [["s1", 3480, "p_gehalt", "v_gehalt"], ["s2", 400, *TARGETS[target], "2026-11-28"]])
    for code in ("0", f"confirmPending('{first}')", f"confirmPending('{'s2' if first == 's1' else 's1'}')"):
        w.js(code)
        S = w.js(SNAPSHOT)
        assert expected_income(S) == [], code
        assert_same_figures(before, S)
        check_adds_up(S)
        assert row(S, "p_gehalt") is None and row(S, "p_var") is None


# October is still open; the rent due on the 31st arrives on the 2nd
OPEN_RENT = """() => { clearMonth();
    state.tx = state.tx.filter(t => !(t.p === 'p_wohnen' && monthKey(t.d) >= '2026-10'));
    delete state.actual['2026-10'];
    contractOf(itemOf('p_wohnen'), 'v_miete').day = 31; contractOf(itemOf('p_wohnen'), 'v_net').day = 26;
    state.tx.push({id: 'kr', d: '2026-10-30', a: 260, c: 'kredit', k: 'fix', p: 'kredit', l: 'l_auto', n: 'Autobank',
      s: 'bank'});
    state.sync = {at: Date.now() / 1000, balances: {Giro: 5000}}; }"""
OCTOBER = "projectMonthEnd().expected.filter(i => monthKey(i.d) === '2026-10')"


def test_last_payment_of_open_previous_month_is_still_due(w):
    reopen_on(w, "2026-11-01")
    w.js(OPEN_RENT)
    due = w.js(OCTOBER)
    assert [(i["name"], i["d"], i["a"], i["late"]) for i in due] == [("Rent", "2026-10-31", -820, True)]  # not Internet
    before = w.js("[endBalance(CUR), accountEnd()]")
    assert w.js("projectMonthEnd().expected.filter(i => i.name === 'Rent').length") == 2  # November's rent comes too
    # timeline: leaves tomorrow, not only on the 31st
    line = w.js("""(() => { const L = buildTimeline();
        return [L.balances[L.monthEnds[0]], L.balances[L.today + 1] < L.balances[L.today] - 800]; })()""")
    assert line == [pytest.approx(before[1]), True]
    w.act("realinfo")
    entry = w.page.locator("#sheet .row", has_text="Rent").first
    assert "was due on 31\xa0Oct, not in yet" in entry.inner_text() and entry.get_attribute("data-act") is None
    w.act("close")
    # as a suggestion, confirmed and after closing: always the same end balance
    w.js("""state.pending.push({id: 'mi', d: '2026-11-01', a: 820, c: 'p_wohnen', p: 'p_wohnen', v: 'v_miete',
        n: 'Example Lettings', s: 'bank', k: 'fix', dir: 'out'}); state.sync.balances.Giro -= 820""")
    for code in ("0", "confirmPending('mi')", "state.actual['2026-10'] = 5000"):
        w.js(code)
        assert w.js(OCTOBER) == []
        assert w.js("[endBalance(CUR), accountEnd()]") == pytest.approx(before), code
    assert w.js("shift('2026-10')") == -820 and w.js("planCompare(CUR) !== null")


def test_open_previous_month_exceptions(w):
    reopen_on(w, "2026-11-01")
    w.js(OPEN_RENT)
    assert len(w.js(OCTOBER)) == 1
    # booked on time, skipped, occasional, ended or month closed: nothing to expect
    rent = "contractOf(itemOf('p_wohnen'), 'v_miete')"
    for apply, undo in (
        ("buy('m', 'p_wohnen', 820, '2026-10-31', {k: 'fix', p: 'p_wohnen', v: 'v_miete'})", "state.tx.pop()"),
        (f"{rent}.skip = ['2026-10']", f"delete {rent}.skip"),
        (f"{rent}.occ = true", f"delete {rent}.occ"),
        (f"{rent}.end = '2026-09'", f"delete {rent}.end"),
        ("state.actual['2026-10'] = 5000", "delete state.actual['2026-10']"),
    ):
        w.js(f"{apply}; 0")
        assert w.js(OCTOBER) == [], apply
        w.js(f"{undo}; 0")
        assert len(w.js(OCTOBER)) == 1, undo
    # without any closed month there is no data for the previous one
    earlier = """(() => { state.actual = {};
        return projectMonthEnd().expected.filter(i => monthKey(i.d) < CUR).length; })()"""
    assert w.js(earlier) == 0


def test_loan_instalment_from_month_end_is_still_due(w):
    """A loan usually debited at month end: an instalment on the 2nd counts for the previous month, so it is due."""
    reopen_on(w, "2026-11-02")
    w.js(OPEN_RENT)
    w.js("state.tx = state.tx.filter(t => t.id !== 'kr' && !(t.l && monthKey(t.d) >= '2026-10'))")
    assert sorted(i["name"] for i in w.js(OCTOBER)) == ["Loan instalment Car loan", "Rent"]
    before = w.js("[endBalance(CUR), accountEnd()]")
    w.js("""buy('kn', 'kredit', 260, '2026-11-02', {k: 'fix', p: 'kredit', l: 'l_auto'});
        state.sync.balances.Giro -= 260""")
    assert w.js("transactionMonth(state.tx.at(-1))") == "2026-10"
    assert w.js("[endBalance(CUR), accountEnd()]") == pytest.approx(before)


def test_rent_booked_on_the_30th_stays_paid(w):
    r = w.js("""(() => { clearMonth();
        state.tx = state.tx.filter(t => !(t.v === 'v_miete' && monthKey(t.d) === '2026-10'));
        contractOf(itemOf('p_wohnen'), 'v_miete').day = 1;
        buy('m', 'p_wohnen', 820, '2026-10-30', {k: 'fix', p: 'p_wohnen', v: 'v_miete'}); matchBank();
        return projectMonthEnd().expected.some(i => i.name === 'Rent'); })()""")
    assert r is False
    check_adds_up(w.js("comparison(CUR)"))
