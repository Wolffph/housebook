"""Every payment counts in the month of its payday. The balance at month end is the bank’s."""

from ledger import model, schema, tools


def _rent(**kw):
    return {"id": "v_m", "name": "Rent", "a": 820, "day": 30, "every": 1, "anchor": "2026-01", **kw}


def _power():
    return {"id": "v_s", "name": "Power", "a": 48, "day": 1, "every": 1, "anchor": "2026-01"}


def test_schema_5_shifts_previous_month_contracts():
    """prev is dropped: anchor, end and skip move one month earlier, the day stays; wasPrev tells the app."""
    old = {
        "schema": 4,
        "posten": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "vertraege": [_rent(prev=True, end="2027-03", skip=["2026-12", "2027-01"]), _power()],
            },
            {
                "id": "p_u",
                "g": "save",
                "name": "Holiday",
                "vertraege": [
                    {"id": "v_u", "name": "Holiday", "a": 200, "day": 1, "every": 3, "anchor": "2026-01", "prev": True}
                ],
            },
        ],
    }
    up = schema.upgrade(old)
    assert up["schema"] == schema.SCHEMA == 5
    rent, power = up["posten"][0]["vertraege"]
    assert rent == _rent(anchor="2025-12", end="2027-02", skip=["2026-11", "2026-12"], wasPrev=True)
    assert power == old["posten"][0]["vertraege"][1]  # without prev everything stays
    # previous-month contract early in the month: first to the 30th, then shifted
    assert up["posten"][1]["vertraege"][0] == {
        "id": "v_u",
        "name": "Holiday",
        "a": 200,
        "day": 30,
        "every": 3,
        "anchor": "2025-12",
        "wasPrev": True,
    }
    assert "prev" in old["posten"][0]["vertraege"][0]  # original unchanged


def test_schema_5_pots_and_stages():
    old = {
        "schema": 4,
        "posten": [
            {
                "id": "p_u",
                "g": "save",
                "name": "Holiday",
                "pot": "urlaub",
                "plan": {
                    "stages": [{"from": "2026-01", "a": 200}, {"from": "2027-01", "a": 250}],
                    "outliers": [{"m": "2026-12", "a": 0}],
                },
                "vertraege": [
                    {
                        "id": "v_u",
                        "name": "Holiday",
                        "a": 200,
                        "day": 30,
                        "every": 1,
                        "anchor": "2026-01",
                        "prev": True,
                    },
                    {"id": "v_x", "name": "Extra", "a": 50, "day": 5, "every": 12, "anchor": "2026-06", "occ": True},
                ],
            },
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [{"from": "2026-01", "a": 900}], "outliers": []},
                "vertraege": [_rent(prev=True), _power()],
            },
        ],
        "potTx": [
            {"id": "q1", "pot": "urlaub", "k": "template", "d": "2026-11-30", "a": 200, "for": "2026-12"},
            {"id": "q2", "pot": "urlaub", "k": "manuell", "d": "2026-11-30", "a": 50, "for": "2026-12"},
            {"id": "q3", "pot": "depot", "k": "template", "d": "2026-11-30", "a": 450, "for": "2026-12"},
        ],
    }
    up = schema.upgrade(old)
    holiday, housing = up["posten"]
    assert holiday["plan"] == {
        "stages": [{"from": "2025-12", "a": 200}, {"from": "2026-12", "a": 250}],
        "outliers": [{"m": "2026-11", "a": 0}],
    }
    assert housing["plan"] == old["posten"][1]["plan"]  # power has no prev: the stages stay
    assert up["potTx"] == old["potTx"]  # the app shifts transfers when loading (it knows the transactions)


def test_balance_at_month_end_is_the_banks():
    """Rent on 30 Nov is a November payment: at the end of October the bank balance counts, at the end of November it
    is already gone.
    """
    prof = {
        "cats": [],
        "plans": {},
        "loans": [],
        "potTx": [],
        "actual": {"2026-10": 5000},
        "items": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [], "outliers": []},
                "contracts": [_rent()],
            },
            {
                "id": "p_g",
                "g": "in",
                "name": "Salary",
                "plan": {"stages": [{"from": "2026-01", "a": 3000}], "outliers": []},
            },
        ],
    }
    balances = model.Balances(prof, [], current="2026-11")
    assert balances.end("2026-10") == 5000
    assert balances.end("2026-11") == 5000 + 3000 - 820
    assert not hasattr(model, "prepaid")


def test_rent_booked_on_the_first_after_a_weekend_counts_in_the_previous_month():
    prof = {
        "items": [
            {"id": "p_w", "g": "fix", "name": "Housing", "plan": {"stages": [], "outliers": []}, "contracts": [_rent()]}
        ]
    }
    t = {"id": "t", "d": "2026-12-01", "a": 820, "p": "p_w", "k": "fix"}
    assert model.transaction_month(prof, t) == "2026-11"
    assert model.actual_for_item(prof, [t], "p_w", "2026-11") == 820


def _instalments(*days):
    return [
        {"id": f"k{i}", "d": d, "a": 260, "c": "kredit", "k": "fix", "p": "kredit", "l": "l_a"}
        for i, d in enumerate(days)
    ]


def test_instalment_on_the_first_instead_of_month_end_counts_in_the_previous_month():
    prof = {"items": [], "actual": {"2026-08": 1, "2026-09": 1, "2026-10": 1, "2026-11": 1}}
    tx = _instalments("2026-08-31", "2026-09-30", "2026-11-02", "2026-11-30")
    assert model.actual_for_item(prof, tx, "kredit", "2026-10") == 260
    assert model.actual_for_item(prof, tx, "kredit", "2026-11") == 260
    assert model.follows_bank(prof, tx, "2026-10") is True
    # the previous month already has an instalment: stays in the booking month
    tx = _instalments("2026-09-30", "2026-10-30", "2026-11-02", "2026-11-30")
    assert model.actual_for_item(prof, tx, "kredit", "2026-11") == 520
    # instalments usually at the start of the month: no shift
    tx = _instalments("2026-08-01", "2026-09-01", "2026-11-02")
    assert model.actual_for_item(prof, tx, "kredit", "2026-11") == 260
    # too few other transactions
    tx = _instalments("2026-09-30", "2026-11-02")
    assert model.actual_for_item(prof, tx, "kredit", "2026-11") == 260
    # after the 5th it is no weekend case
    tx = _instalments("2026-08-31", "2026-09-30", "2026-11-06")
    assert model.actual_for_item(prof, tx, "kredit", "2026-11") == 260


def test_instalment_and_extra_repayment_at_the_start_of_the_month():
    """The instalment on 1 Dec counts for November; the extra repayment on 3 Dec stays in December, as November
    already has one.
    """
    prof = {"items": []}
    tx = _instalments("2026-09-30", "2026-10-30", "2026-12-01", "2026-12-03")
    matches = model.match_transactions(prof, tx)
    months = [model.transaction_month(prof, t, matches) for t in tx]
    assert months == ["2026-09", "2026-10", "2026-11", "2026-12"]


def _housing_profile(**kw):
    return {
        "cats": [],
        "plans": {},
        "loans": [],
        "potTx": [],
        "actual": {"2026-10": 4000, "2026-11": 5000},
        "items": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [], "outliers": []},
                "contracts": [_rent(**kw)],
            },
            {
                "id": "p_g",
                "g": "in",
                "name": "Salary",
                "plan": {"stages": [{"from": "2026-01", "a": 3000}], "outliers": []},
            },
        ],
    }


def test_late_payment_counts_in_the_balance_of_its_month():
    """November rent booked on 1 Dec only: actual[Nov] does not include it. The balance at the end of November
    subtracts it, December only its own rent.
    """
    prof = _housing_profile()
    tx = [{"id": "t1", "d": "2026-12-01", "a": 820, "c": "p_w", "k": "fix", "p": "p_w", "v": "v_m", "n": "Landlord"}]
    assert model.month_shift(prof, tx, "2026-11") == -820 and model.month_shift(prof, tx, "2026-10") == 0
    balances = model.Balances(prof, tx, current="2026-12")
    assert balances.end("2026-11") == 5000 - 820
    # cash flow: bank at the end of November, minus November rent on 1 Dec, minus December rent
    assert balances.end("2026-12") == 5000 - 820 + 3000 - 820


def test_late_salary_counts_with_the_whole_receipt_without_parts():
    prof = {
        "items": [
            {
                "id": "p_g",
                "g": "in",
                "name": "Salary",
                "plan": {"stages": [], "outliers": []},
                "contracts": [
                    {"id": "v_g", "name": "Salary", "day": 30, "every": 1, "anchor": "2026-01", "rest": "p_v"}
                ],
            },
            {"id": "p_v", "g": "in", "name": "Variable", "plan": {"stages": [], "outliers": []}},
        ]
    }
    tx = [
        {"id": "g", "d": "2026-12-01", "a": 3000, "ta": 3500, "p": "p_g", "v": "v_g", "k": "in"},
        {"id": "g-r", "d": "2026-12-01", "a": 500, "p": "p_v", "k": "in", "of": "g"},
        {"id": "k", "d": "2026-12-02", "a": 260, "p": "kredit", "l": "l_a", "k": "fix"},
        {"id": "k1", "d": "2026-10-30", "a": 260, "p": "kredit", "l": "l_a", "k": "fix"},
        {"id": "k2", "d": "2026-09-30", "a": 260, "p": "kredit", "l": "l_a", "k": "fix"},
    ]
    assert model.month_shift(prof, tx, "2026-11") == 3500 - 260


def test_early_payment_is_offset():
    """Power with payday on the 1st, debited on 30 Nov: counts in December; the bank balance at the end of November
    already includes it.
    """
    prof = _housing_profile()
    prof["items"][0]["contracts"].append(_power())
    tx = [{"id": "s1", "d": "2026-11-30", "a": 48, "p": "p_w", "v": "v_s", "k": "fix"}]
    assert model.transaction_month(prof, tx[0]) == "2026-12"
    assert model.month_shift(prof, tx, "2026-11") == 48
    assert model.Balances(prof, tx, current="2026-12").end("2026-11") == 5000 + 48


def test_open_suggestion_counts_in_the_balance():
    """November rent as a suggestion on 1 Dec, November closed: December counts only one rent."""
    prof = _housing_profile()
    pending = [{"id": "p1", "d": "2026-12-01", "a": 820, "p": "p_w", "k": "fix", "n": "Landlord"}]
    balances = model.Balances(prof, [], pending, current="2026-12")
    assert balances.end("2026-11") == 5000 - 820
    assert balances.end("2026-12") == 5000 - 820 + 3000 - 820
    out = tools.run("balances", {"start": "2026-11", "end": "2026-11"}, prof, [], pending)
    assert out["months"][0]["balance"] == 5000 - 820 and "weekend" in out["months"][0]["basis"]


def test_pending_loan_instalment_as_suggestion():
    prof = {"items": [], "actual": {"2026-11": 5000}, "loans": [], "potTx": []}
    tx = _instalments("2026-09-30", "2026-10-30")
    pending = [{"id": "pk", "d": "2026-12-01", "a": 260, "l": "l_a", "k": "kredit"}]
    assert model.month_shift(prof, tx, "2026-11", pending) == -260


def test_backend_shifts_fixed_months_until_the_app_has():
    """Until the app has shifted for (no fm), the backend shifts in memory; with fm, for applies as it is."""
    prof = _housing_profile(wasPrev=True)
    # old meaning: for December
    t = {"id": "t1", "d": "2026-11-30", "a": 820, "p": "p_w", "v": "v_m", "k": "fix", "for": "2026-12"}
    assert model.transaction_month(prof, t) == "2026-11"
    assert t["for"] == "2026-12"  # the original stays
    assert model.transaction_month(prof, {**t, "for": "2026-11", "fm": 5}) == "2026-11"
    assert model.transaction_month(_housing_profile(), t) == "2026-12"  # without wasPrev, for applies


def test_fixed_month_of_occasional_contract_and_out_of_reach():
    prof = _housing_profile(wasPrev=True, occ=True)
    t = {"id": "t1", "d": "2026-11-30", "a": 820, "p": "p_w", "v": "v_m", "k": "fix", "for": "2026-12"}
    assert model.transaction_month(prof, t) == "2026-11"  # occasional, but fixed on the contract: shifted
    far = {"id": "t2", "d": "2026-11-30", "a": 820, "p": "p_w", "v": "v_m", "k": "fix", "for": "2026-09"}
    # August would be too far away: for no longer applies
    assert model.fixed_month(far, prof["items"][0]["contracts"][0]) is None
    assert model.transaction_month(prof, far) == "2026-11"
