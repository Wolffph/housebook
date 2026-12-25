"""An honest balance at month end: a pot withdrawal counts only once, and money debited early is missing from the
balance shown. Invented demo data on 12 November 2026; electricity of €48 is due on the 1st."""

import random
import sys

import pytest
from conftest import ROOT
from helpers import norm

sys.path.insert(0, str(ROOT / "backend" / "shared"))
from ledger import model, stored

WITHDRAWAL = """state.potTx.push(
    {id: 'tq', pot: 'urlaub', d: '2026-11-09', a: -640, n: 'Transfer', k: 'transfer', giro: true})"""
CREDIT = "state.tx.push({id: 'tg', d: '2026-11-10', a: -640, c: 'hd', n: 'Max Example', s: 'bank'})"
# The timeline by plan, without the bank balance: it ends at the forecast
TIMELINE = """(() => { const s = state.sync; state.sync = null;
    const L = buildTimeline(), r = [L.balances[L.monthEnds[0]], forecast(CUR)];
    state.sync = s; return r; })()"""


# ---------- pot withdrawal and credit ----------


def test_withdrawal_and_credit_count_once(app):
    target_before = app.js("planTarget(CUR)")
    app.js(WITHDRAWAL)
    with_withdrawal = app.js("potTransfers(CUR)")
    app.js(CREDIT)
    assert app.js("potTransfers(CUR)") == with_withdrawal - 640
    assert app.js("planTarget(CUR)") == pytest.approx(target_before)  # the plan doesn't rise by the transfer
    line, forecast = app.js(TIMELINE)
    assert line == pytest.approx(forecast)


def test_withdrawal_counts_the_same_in_app_and_backend(app):
    app.js(f"""{WITHDRAWAL}; {CREDIT}; state.potTx.push(
        {{id: 'tq2', pot: 'urlaub', d: '2026-11-12', a: -640, n: 'Second', k: 'transfer', giro: true}})""")
    profile, tx, pending = app.js("[Store.profile(), state.tx, state.pending]")
    profile = stored.decode_profile(profile)
    balances = model.Balances(profile, tx, pending, current="2026-11")
    assert app.js("potTransfers(CUR)") == 640 == model.pot_transfers(profile, tx, "2026-11")
    # the backend doesn't know the bank balance: compared is the forecast by plan
    by_plan = app.js("(() => { state.sync = null; return endBalance(CUR); })()")
    assert balances.end("2026-11") == pytest.approx(by_plan, abs=0.01)


def test_credit_from_two_pots(app):
    target_before = app.js("planTarget(CUR)")
    app.js("""[['urlaub', 400], ['depot', 240]].forEach(([pot, a], i) => state.potTx.push(
        {id: 'z' + i, pot, d: '2026-11-10', a: -a, n: 'Transfer', k: 'transfer', giro: true}))""")
    app.js(CREDIT)
    assert app.js("potTransfers(CUR)") == 0
    assert app.js("planTarget(CUR)") == pytest.approx(target_before)
    line, forecast = app.js(TIMELINE)
    assert line == pytest.approx(forecast)


def test_random_cases_match_between_app_and_backend(app):
    """App and backend must decide alike which withdrawals a credit cancels, also with several options."""
    rnd, groups = random.Random(7), 0

    def day():
        return f"2026-11-{rnd.randint(5, 14):02d}"

    cases = []
    for _ in range(300):
        moves = [
            {
                "id": f"q{i}",
                "pot": "urlaub",
                "d": day(),
                "a": -rnd.choice([100, 200, 300, 50.1, 50.2, 100.3]),
                "k": "transfer",
                "giro": True,
                "n": "U",
            }
            for i in range(rnd.randint(1, 10))
        ]
        credits = [
            {"id": f"t{i}", "d": day(), "a": -rnd.choice([100, 200, 300, 400, 500, 100.3, 150.1]), "c": "hd", "n": "G"}
            for i in range(rnd.randint(1, 4))
        ]
        cases.append([moves, credits])
    app.js("""window.twinsOf = L => L.map(([q, t]) => { state.potTx = q; state.tx = t;
        return [...potWithdrawalTwins()].map(x => x.id).sort(); }); 0""")
    found = app.page.evaluate("L => window.twinsOf(L)", cases)
    for (moves, credits), ids in zip(cases, found, strict=True):
        expected = sorted(moves[i]["id"] for i in model.pot_withdrawal_twins({"potTx": moves}, credits))
        assert ids == expected, (moves, credits)
        groups += len(expected) > len(credits)
    assert groups > 20  # the cases really contain groups


# ---------- split credit and early debit ----------


def test_fully_split_credit_still_counts_once(app):
    app.js(f"{WITHDRAWAL}; {CREDIT}; rerender()")
    before = app.js("[potTransfers(CUR), endBalance(CUR), accountEnd()]")
    app.js("openSplit('tg')")
    app.page.fill("[data-sp='a'][data-i='0']", "640")
    app.page.select_option("[data-sp='c'][data-i='0']", "mo")
    app.page.click("#spsave")
    app.page.wait_for_timeout(300)
    assert app.js("state.tx.find(t => t.id === 'tg').a") == 0
    assert app.js("[potTransfers(CUR), endBalance(CUR), accountEnd()]") == pytest.approx(before)


def test_early_debit_for_next_month_is_missing_from_balance(app):
    """December's electricity already leaves in November: missing from the balance at month end."""
    app.js("""state.tx.push({id: 'tearly', d: '2026-11-12', a: 48, c: 'p_wohnen', k: 'fix', p: 'p_wohnen',
        v: 'v_strom', for: '2026-12', n: 'City utilities', s: 'bank'}); location.hash = '#account'; rerender()""")
    app.page.wait_for_timeout(300)
    assert app.js("projectMonthEnd().early.length") == 1
    account = norm(app.js("e0(projectMonthEnd().end - 48)"))
    heading = app.page.locator("#account-upcoming h2 [data-act='realinfo']").inner_text()
    assert norm(heading) == f"End of November {account}"
    app.act("realinfo")
    assert f"End of November {account}" in norm(app.page.locator(".sheet").inner_text())
