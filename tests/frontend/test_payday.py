"""Every payment counts in the month of its payday; the balance at month end is the bank’s.

Invented demo data on 12 November 2026: rent of 820 on the 30th, booked on 30 October (b1, an October payment).
Car loan of 260 at month end; the instalment for July only arrived on 1 August (weekend)."""

import json
import sys

import pytest
from conftest import ROOT
from helpers import norm

sys.path.insert(0, str(ROOT / "backend" / "shared"))
from ledger import schema

# Profiles in the tests are in the stored format (posten, vertraege).
NO_PLAN = {"stages": [], "outliers": []}


def contract(contract_id, name, amount, day, **more):
    return {"id": contract_id, "name": name, "a": amount, "day": day, "every": 1, "anchor": "2026-01", **more}


def previous_month_profile():
    """Schema 4 with contracts that are debited in the month before the one they count for (prev)"""
    rent = contract("v_m", "Rent", 820, 30, prev=True, end="2027-03", skip=["2026-12"])
    holiday = contract("v_u", "Holiday", 200, 1, anchor="2026-02", prev=True)
    return {
        "schema": 4,
        "cats": [],
        "plans": {},
        "posten": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": NO_PLAN,
                "vertraege": [rent, contract("v_s", "Electricity", 48, 1)],
            },
            {"id": "p_u", "g": "save", "name": "Holiday", "plan": NO_PLAN, "vertraege": [holiday]},
        ],
    }


def rent_tx(tx_id, date, month_for, **more):
    return {"id": tx_id, "d": date, "a": 820, "c": "p_w", "k": "fix", "p": "p_w", "for": month_for, "n": "L", **more}


def test_migration_matches_backend(app):
    old = previous_month_profile()
    migrated = app.js("p => migrateProfile(p)", json.loads(json.dumps(old)))
    assert migrated == schema.upgrade(old) and migrated["schema"] == 5
    rent, electricity = migrated["posten"][0]["vertraege"]
    assert "prev" not in rent
    assert (rent["anchor"], rent["end"], rent["skip"], rent["day"], rent["wasPrev"]) == (
        "2025-12",
        "2027-02",
        ["2026-11"],
        30,
        True,
    )
    assert "wasPrev" not in electricity
    holiday = migrated["posten"][1]["vertraege"][0]
    assert holiday["day"] == 30 and holiday["anchor"] == "2026-01"


@pytest.mark.parametrize("from_backend", [False, True])
def test_init_shifts_fixed_months(app, from_backend):
    """A month fixed by hand (for) on a previous-month contract moves one month earlier; it is saved once."""
    profile = schema.upgrade(previous_month_profile()) if from_backend else previous_month_profile()
    tx = [
        rent_tx("t1", "2026-10-30", "2026-11", v="v_m"),
        rent_tx("t2", "2026-09-29", "2026-10"),
        rent_tx("t3", "2026-11-02", "2026-11", v="v_s", a=48),
    ]
    r = app.js(
        """data => { const put = []; Store.putTx = t => put.push(t.id); init(data);
        return {for: state.tx.map(t => t.for), put, note: migrationNote,
          marked: state.items.flatMap(x => x.contracts || []).some(v => 'wasPrev' in v),
          months: state.tx.map(t => transactionMonth(t))}; }""",
        {"profile": profile, "tx": tx, "pending": [], "bal": []},
    )
    assert r["for"] == ["2026-10", "2026-09", "2026-11"]
    assert r["put"] == ["t1", "t2"]
    assert r["months"] == ["2026-10", "2026-09", "2026-11"]
    assert not r["marked"] and "month they go out" in r["note"]


def test_month_end_balance_is_the_banks(app):
    """End of October is the bank balance as is; the rent of 30 November is in November's plan and projection."""
    r = app.js("""(() => { const x = model(CUR);
        return {bal: endBalance('2026-10'), actual: state.actual['2026-10'], prepaid: typeof prepaid,
          prepaidItems: typeof prepaidItems, early: projectMonthEnd().early.length,
          rent: projectMonthEnd().expected.filter(i => i.name === 'Rent').map(i => i.d), forecast: forecast(CUR),
          plan: endBalance('2026-10') + x.income - x.fix - x.save - x.varEff + potTransfers(CUR) - unassignedNet(CUR)};
        })()""")
    assert r["bal"] == r["actual"]
    assert r["prepaid"] == "undefined" and r["prepaidItems"] == "undefined" and r["early"] == 0
    assert r["rent"] == ["2026-11-30"]
    assert r["forecast"] == pytest.approx(r["plan"])
    assert app.js("model(CUR).lines.fix.find(p => p.id === 'p_wohnen').v") >= 820
    assert app.js("transactionMonth(state.tx.find(t => t.id === 'b1'))") == "2026-10"


def neighbouring_month_row(app):
    """The row “Moved in neighbouring month” at the balance at end of October; empty if there is none"""
    app.go("month")
    app.act("mprev")
    assert "According to the bank" in app.page.locator("#bank-sum").inner_text()
    row = app.page.locator("#bank-sum .row", has_text="Moved in neighbouring month")
    return norm(row.inner_text()).split("\n") if row.count() else []


def test_closed_month_shows_bank_balance_without_note(app):
    assert neighbouring_month_row(app) == []


def test_contract_has_no_previous_month_switch(app):
    app.act("contract", p="p_wohnen", v="v_miete")
    assert app.page.locator(".sheet").count() == 1
    assert app.page.locator("#vprev").count() == 0
    assert "previous month" not in app.page.locator(".sheet").inner_text().lower()


# Replaces the demo's October rent by one booked on 1 November
RENT_ON_THE_FIRST = """state.tx = state.tx.filter(t => t.id !== 'b1');
    state.tx.push({id: 'tw', d: '2026-11-01', a: 820, c: 'p_wohnen', k: 'fix', p: 'p_wohnen', n: 'Example Lettings',
      s: 'bank'});"""


def test_rent_booked_on_the_first_after_a_weekend_counts_for_previous_month(app):
    app.js(f"{RENT_ON_THE_FIRST} rerender()")
    assert app.js("transactionMonth(state.tx.find(t => t.id === 'tw'))") == "2026-10"
    # November's rent still comes
    assert app.js("projectMonthEnd().expected.filter(i => i.name === 'Rent').length") == 1


def test_loan_instalment_on_the_first_counts_for_previous_month(app):
    """Demo: July's instalment booked on 1 August, the others at month end."""
    r = app.js("""(() => { const ks = [addM(CUR, -5), addM(CUR, -4), addM(CUR, -3)];
        return ks.map(k => actualForItem('kredit', k)); })()""")
    assert r == [260, 260, 260]
    assert app.js("followsBank(addM(CUR, -4))") is True
    # running month: an instalment on 2 November belongs to October, November's stays expected
    app.js("""state.pending = state.pending.filter(p => !p.l);
        state.tx.push({id: 'tk', d: '2026-11-02', a: 260, c: 'kredit', k: 'fix', p: 'kredit', l: 'l_auto',
          n: 'Autobank', s: 'bank'}); rerender()""")
    assert app.js("transactionMonth(state.tx.find(t => t.id === 'tk'))") == "2026-10"
    assert "Loan instalment Car loan" in app.js("projectMonthEnd().expected.map(i => i.name)")
    assert app.js("fixedStatus('2026-10').find(g => g.id === 'kredit').actual") == 260


def test_late_rent_counts_once_in_the_balance(app):
    """October's rent booked on 1 November, October closed: the bank balance at end of October doesn't contain it. The
    app deducts it there, November deducts only its own rent; together that is the cash flow."""
    app.js(f"{RENT_ON_THE_FIRST} setBalanceCache(null); rerender()")
    r = app.js("""(() => { const actual = state.actual['2026-10'], x = model(CUR);
        return {late: shift('2026-10'), bal: endBalance('2026-10'), actual, forecast: forecast(CUR),
          rent: x.lines.fix.find(p => p.id === 'p_wohnen').v,
          cashFlow: actual - 820 + x.income - x.fix - x.save - x.varEff + potTransfers(CUR) - unassignedNet(CUR),
          compared: planCompare('2026-10').real}; })()""")
    assert r["late"] == -820 and r["bal"] == pytest.approx(r["actual"] - 820)
    # cash flow: bank at end of October, minus October's rent on 1 November, then November as planned with one rent
    assert r["rent"] == pytest.approx(820 + 48 + 39.99)
    assert r["forecast"] == pytest.approx(r["cashFlow"])
    assert r["compared"] == pytest.approx(r["actual"] - 820)
    assert neighbouring_month_row(app)[1:] == ["With Rent, which only left on 1 November", "−€820"]


def test_second_init_shifts_fixed_month_only_once(app):
    profile = schema.upgrade(previous_month_profile())
    tx = [rent_tx("t1", "2026-10-30", "2026-11", v="v_m")]
    r = app.js(
        """([profile, tx]) => { const put = []; Store.putTx = t => put.push(t.id);
        init({profile: structuredClone(profile), tx, pending: [], bal: []}); const first = migrationNote;
        init({profile: structuredClone(profile), tx: state.tx, pending: [], bal: []});
        return {for: state.tx[0].for, fm: state.tx[0].fm, put, first}; }""",
        [profile, tx],
    )
    assert r["for"] == "2026-10" and r["fm"] == 5 and r["put"] == ["t1"] and r["first"]


def pot_profile():
    holiday_plan = {
        "stages": [{"from": "2026-01", "a": 200}, {"from": "2027-01", "a": 250}],
        "outliers": [{"m": "2026-12", "a": 0}],
    }

    def move(tx_id, pot, kind, amount):
        return {"id": tx_id, "pot": pot, "k": kind, "d": "2026-10-30", "a": amount, "for": "2026-11"}

    return {
        "schema": 4,
        "cats": [],
        "plans": {},
        "posten": [
            {
                "id": "p_urlaub",
                "g": "save",
                "name": "Holiday",
                "pot": "urlaub",
                "plan": holiday_plan,
                "vertraege": [
                    contract("v_u", "Holiday", 200, 30, prev=True),
                    contract("v_x", "Extra", 50, 5, every=12, anchor="2026-06", occ=True),
                ],
            },
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [{"from": "2026-01", "a": 900}], "outliers": []},
                "vertraege": [contract("v_m", "Rent", 820, 30, prev=True), contract("v_s", "Electricity", 48, 1)],
            },
        ],
        "potTx": [
            move("q1", "urlaub", "template", 200),
            move("q2", "urlaub", "manuell", 50),
            move("q3", "depot", "template", 450),
        ],
    }


def test_migration_of_pots_and_stages_matches_backend(app):
    old = pot_profile()
    migrated = app.js("p => migrateProfile(p)", json.loads(json.dumps(old)))
    assert migrated == schema.upgrade(old)
    holiday_plan = migrated["posten"][0]["plan"]
    assert holiday_plan["stages"][1]["from"] == "2026-12" and holiday_plan["outliers"][0]["m"] == "2026-11"
    assert migrated["posten"][1]["plan"] == old["posten"][1]["plan"]
    assert migrated["potTx"] == old["potTx"]  # only init shifts pot movements, it knows the transactions


def test_savings_of_30_october_do_not_count_for_november_after_migration(app):
    """The transfer of 30 October counted for November before; now it counts in October, November's is still due."""
    r = app.js(
        """p => { init({profile: p, tx: [], pending: [], bal: []});
        return state.potTx.some(
          t => t.k === 'template' && t.pot === 'urlaub' && (t.for || monthKey(t.d)) === CUR); }""",
        pot_profile(),
    )
    assert r is False


def test_structure_import_converts_previous_month_contracts(app):
    groceries = {"stages": [{"from": "2026-01", "a": 300}], "outliers": []}
    structure = {
        "cats": [{"id": "lm", "name": "Groceries"}],
        "plans": {"lm": groceries},
        "posten": pot_profile()["posten"],
        "bank": {},
    }
    r = app.js(
        """async json => { await readStructure(new File([json], 'structure.json')); applyStructure();
        return {v: contractOf(itemOf('p_w'), 'v_m'), stages: planOf('p_urlaub').stages.map(s => s.from)}; }""",
        json.dumps(structure),
    )
    assert "prev" not in r["v"] and "wasPrev" not in r["v"] and r["v"]["anchor"] == "2025-12"
    assert r["stages"] == ["2025-12", "2026-12"]


def test_loan_instalment_and_extra_repayment_at_month_start(app):
    r = app.js("""(() => { state.tx = state.tx.filter(t => !t.l);
        const mk = (id, d) => ({id, d, a: 260, c: 'kredit', k: 'fix', p: 'kredit', l: 'l_auto', n: 'Autobank',
          s: 'bank'});
        state.tx.push(mk('k1', '2026-08-31'), mk('k2', '2026-09-30'), mk('k3', '2026-11-02'), mk('k4', '2026-11-04'));
        return ['k1', 'k2', 'k3', 'k4'].map(id => transactionMonth(state.tx.find(t => t.id === id))); })()""")
    assert r == ["2026-08", "2026-09", "2026-10", "2026-11"]


def test_early_debit_counts_against_the_balance(app):
    """Electricity (payday on the 1st) debited on 30 October counts in November; October's bank balance has it."""
    app.js("""state.tx = state.tx.filter(t => t.id !== 'b2');
        state.tx.push({id: 'ts', d: '2026-10-30', a: 48, c: 'p_wohnen', k: 'fix', p: 'p_wohnen', v: 'v_strom',
          n: 'City utilities', s: 'bank'}); setBalanceCache(null); rerender()""")
    r = app.js("""({m: transactionMonth(state.tx.find(t => t.id === 'ts')), s: shift('2026-10'),
        bal: endBalance('2026-10'),
        actual: state.actual['2026-10']})""")
    assert r["m"] == "2026-11" and r["s"] == 48 and r["bal"] == pytest.approx(r["actual"] + 48)
    assert neighbouring_month_row(app)[1:] == [
        "Without Electricity, already debited on 30 October for November",
        "+€48",
    ]


def test_suggestion_in_next_month_counts_in_the_balance(app):
    """October's rent as an open suggestion on 1 November: end of October without it, November has one rent."""
    app.js("""state.tx = state.tx.filter(t => t.id !== 'b1');
        state.pending.push({id: 'pw', d: '2026-11-01', a: 820, c: 'p_wohnen', k: 'fix', p: 'p_wohnen',
          n: 'Example Lettings', s: 'bank', dir: 'out', src: 'vertrag'}); setBalanceCache(null); rerender()""")
    r = app.js("""(() => { const actual = state.actual['2026-10'], x = model(CUR);
        return {s: shift('2026-10'), forecast: forecast(CUR), expected: actual - 820 + x.income - x.fix - x.save
          - x.varEff + potTransfers(CUR) - unassignedNet(CUR)}; })()""")
    assert r["s"] == -820 and r["forecast"] == pytest.approx(r["expected"])


def two_items_one_pot():
    def item(key, pot, **more):
        v = {**contract(f"v_{key}", f"v_{key}", 100, 30), **more}
        return {"id": f"p_{key}", "g": "save", "name": key.upper(), "pot": pot, "plan": NO_PLAN, "vertraege": [v]}

    def move(tx_id, pot, kind="template", **more):
        return {"id": tx_id, "pot": pot, "k": kind, "d": "2026-10-30", "a": 100, "for": "2026-11", **more}

    return {
        "schema": 4,
        "cats": [],
        "plans": {},
        "posten": [item("a", "urlaub", prev=True), item("b", "urlaub"), item("c", "nk", prev=True)],
        "potTx": [
            move("qa", "urlaub", txId="ta"),
            move("qb", "urlaub", txId="tb"),
            move("qo", "urlaub"),
            move("qc", "nk"),
            move("qm", "nk", "manuell"),
        ],
    }


def test_init_shifts_only_pot_movements_of_previous_month_item(app):
    def savings_tx(tx_id, key):
        item, contract_id = f"p_{key}", f"v_{key}"
        base = {"id": tx_id, "d": "2026-10-30", "a": 100, "k": "umb", "pot": "urlaub", "n": key.upper()}
        return {**base, "c": item, "p": item, "v": contract_id}

    r = app.js(
        """([p, tx]) => { init({profile: p, tx, pending: [], bal: []});
        const first = Store.profile().potTx.map(q => q.for);
        const posten = structuredClone(Store.profile().posten).map(x => x.id === 'p_a'
          ? {...x, vertraege: x.vertraege.map(v => ({...v, wasPrev: true}))} : x);
        init({profile: {...Store.profile(), posten}, tx: state.tx, pending: [], bal: []});
        return {first, second: state.potTx.map(q => q.for), fm: state.potTx.map(q => q.fm || 0)}; }""",
        [two_items_one_pot(), [savings_tx("ta", "a"), savings_tx("tb", "b")]],
    )
    # qa: transaction of A (prev) -> earlier; qb: of B -> stays; qo: no txId, pot of two items -> stays;
    # qc: no txId, pot only of C (prev) -> earlier; qm: no template -> stays
    assert r["first"] == ["2026-10", "2026-11", "2026-11", "2026-10", "2026-11"]
    assert r["second"] == r["first"] and r["fm"] == [5, 0, 0, 5, 0]


def test_init_with_occasional_contract_and_fixed_month_out_of_reach(app):
    fees = contract("v_o", "Service charges", 300, 30, every=12, prev=True, occ=True)
    rent = contract("v_m", "Rent", 820, 30, prev=True)
    item = {"id": "p_w", "g": "fix", "name": "Housing", "plan": NO_PLAN, "vertraege": [fees, rent]}
    profile = {"schema": 4, "cats": [], "plans": {}, "posten": [item]}
    tx = [
        rent_tx("to", "2026-12-30", "2027-01", v="v_o", a=300),
        rent_tx("tf", "2026-11-30", "2026-09", v="v_m"),
    ]
    r = app.js(
        """([p, tx]) => { init({profile: p, tx, pending: [], bal: []});
        return state.tx.map(t => ({for: t.for || null, fm: t.fm || 0, m: transactionMonth(t)})); }""",
        [profile, tx],
    )
    assert r[0] == {"for": "2026-12", "fm": 5, "m": "2026-12"}
    assert r[1] == {"for": None, "fm": 5, "m": "2026-11"}


def test_early_debit_in_the_running_month(app):
    """Electricity already debited for December: the bank balance has it, the projection adds it back for November."""
    before = app.js("projectMonthEnd().end")
    app.js("""state.tx.push({id: 'tfr', d: TODAY, a: 48, c: 'p_wohnen', k: 'fix', p: 'p_wohnen', n: 'City utilities',
        s: 'bank'}); rerender()""")
    assert app.js("transactionMonth(state.tx.find(t => t.id === 'tfr'))") == app.js("addM(CUR, 1)")
    R = app.js("projectMonthEnd()")
    assert R["end"] - before == 48
    assert any("December" in i["name"] or i["a"] == 48 for i in R["early"])
