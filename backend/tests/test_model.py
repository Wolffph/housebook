"""Plan, month figures, contract matching and yearly budgets (all amounts invented)."""

import copy

import pytest
from conftest import DECODED, TX
from ledger import bank, model


def test_plan_stages_and_one_offs():
    assert model.plan_for(DECODED["plans"]["lm"], "2026-10") == 320
    assert model.plan_for(DECODED["plans"]["lm"], "2026-11") == 160
    assert model.plan_for(DECODED["plans"]["lm"], "2027-05") == 320


def test_loan_payoff_and_instalments():
    loan = DECODED["loans"][0]
    assert model.payoff_month(loan) == "2027-05"
    assert model.loan_payments(DECODED, "2026-10") == 160
    # Extra repayments are voluntary: 2027-05 lies after the current month (2026-12), so it does not count yet
    assert model.loan_payments(DECODED, "2027-05", "2026-12") == 160
    # In its month it counts: annuity, until April a little more than €130 a month is repaid, so a little less
    # is left for the extra repayment
    assert model.loan_payments(DECODED, "2027-05", "2027-05") == pytest.approx(160 + 5076.24, abs=0.01)
    # without the future extra repayment the instalment goes on
    assert model.loan_payments(DECODED, "2027-06", "2026-12") == 160
    # from the month of the extra repayment the loan is paid off
    assert model.loan_payments(DECODED, "2027-06", "2027-06") == 0


def test_month_figures():
    x = model.month_model(DECODED, TX, "2026-11")
    assert x["income"] == 3480
    assert x["fixed_costs"] == 900 + 160
    assert round(x["spent_variable"], 2) == 130.75


def test_closed_month_counts_according_to_the_bank():
    """Closed months with item transactions take income, fixed costs and savings from the bank, like the app."""
    prof = {
        "cats": [],
        "plans": {},
        "potTx": [],
        "actual": {"2026-09": 4000, "2026-10": 5000},
        "loans": [{"id": "l_a", "name": "Car", "bal": 5000, "til": 200, "rate": 220, "asOf": "2026-12", "extras": []}],
        "items": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [], "outliers": []},
                "contracts": [{"id": "v_m", "name": "Rent", "a": 800, "day": 30, "every": 1, "anchor": "2026-01"}],
            },
            {
                "id": "p_g",
                "g": "in",
                "name": "Salary",
                "plan": {"stages": [{"from": "2026-01", "a": 3000}], "outliers": []},
            },
            {
                "id": "p_s",
                "g": "save",
                "name": "Savings",
                "pot": "depot",
                "plan": {"stages": [{"from": "2026-01", "a": 500}], "outliers": []},
            },
        ],
    }
    tx = [
        {"id": "t1", "d": "2026-09-30", "a": 800, "c": "p_w", "k": "fix", "p": "p_w", "v": "v_m"},  # rent for Sep
        {"id": "t2", "d": "2026-10-28", "a": 3100, "c": "p_g", "k": "in", "p": "p_g"},
        {"id": "t3", "d": "2026-10-02", "a": 450, "c": "p_s", "k": "umb", "pot": "depot", "p": "p_s"},
        {"id": "t4", "d": "2026-10-01", "a": 220, "c": "kredit", "k": "fix", "p": "kredit", "l": "l_a"},
        {"id": "t5", "d": "2026-10-30", "a": 800, "c": "p_w", "k": "fix", "p": "p_w", "v": "v_m"},  # rent for Oct
    ]
    x = model.month_model(prof, tx, "2026-10", "2026-11")
    assert (x["income"], x["fixed_costs"], x["savings"]) == (3100, 800 + 220, 450)
    # September is the opening month before the bank sync: plan, although the rent is booked there
    x = model.month_model(prof, tx, "2026-09", "2026-11")
    assert (x["income"], x["fixed_costs"], x["savings"]) == (3000, 800 + 220, 500)
    # current month: plan
    x = model.month_model(prof, tx, "2026-11", "2026-11")
    assert (x["income"], x["fixed_costs"], x["savings"]) == (3000, 800 + 220, 500)


def test_opening_month_stays_plan_and_the_only_contract_applies_without_v():
    prof = {
        "items": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [{"from": "2026-01", "a": 820}], "outliers": []},
                "contracts": [{"id": "v_m", "name": "Rent", "a": 820, "day": 30, "every": 1, "anchor": "2026-01"}],
            }
        ],
        "actual": {"2026-10": 5000, "2026-11": 5100},
    }
    t = {"d": "2026-12-01", "a": 820, "p": "p_w", "k": "fix"}  # no v: the only contract applies, weekend
    assert model.transaction_month(prof, t) == "2026-11"
    assert model.follows_bank(prof, [t], "2026-11") is True
    other = {"d": "2026-10-05", "a": 820, "p": "p_w", "k": "fix", "v": "x"}
    assert model.follows_bank(prof, [other], "2026-10") is False  # opening month


def test_contract_plan_and_advances():
    housing = {
        "id": "p_w",
        "g": "fix",
        "plan": {"stages": [{"from": "2026-01", "a": 900}], "outliers": []},
        "contracts": [
            {"id": "v_m", "a": 800, "day": 1, "every": 1, "anchor": "2026-01"},
            {"id": "v_rf", "a": 55.08, "day": 15, "every": 3, "anchor": "2026-03"},
            {"id": "v_s", "a": 11, "every": 1, "anchor": "2026-01", "occ": True},
        ],
    }
    assert model.item_plan(housing, "2026-11") == 811
    assert round(model.item_plan(housing, "2026-12"), 2) == 866.08
    tx = [
        {"d": "2026-09-09", "a": 492, "c": "al", "k": "al"},
        {"d": "2026-09-16", "a": -450, "c": "al", "k": "al"},
        {"d": "2026-09-10", "a": 20, "c": "lm"},
        {"d": "2026-09-01", "a": 800, "c": "p_wohnen", "k": "fix"},
    ]
    assert model.advances(tx, "2026-09") == {"advanced": 492, "refunded": 450, "net": -42}
    assert model.spent_by_category({"cats": DECODED["cats"]}, tx, "2026-09")["lm"] == 20


def test_contracts_fall_due_in_their_rhythm():
    assert model.is_due({"every": 3, "anchor": "2026-03"}, "2026-12")
    assert not model.is_due({"every": 3, "anchor": "2026-03"}, "2026-11")


# ---------- Contract matching ----------


def _profile_with_contracts(*contracts):
    return {
        "items": [
            {
                "id": "p_x",
                "g": "fix",
                "name": "Test",
                "plan": {"stages": [], "outliers": []},
                "contracts": list(contracts),
            }
        ]
    }


def _match(prof, t):
    return [(v["id"], m) for _, v, m in model.match_contracts(prof, prof["items"][0], [t])]


def test_suspended_contract_and_payment_without_v_like_the_app():
    """“Not this month” (skip) lowers the plan in that month only; a payment booked early without v and with a slightly
    different amount pays the closest open payment (±15 %), like vMatch in the app.
    """
    prof = {
        "items": [
            {
                "id": "p_w",
                "g": "fix",
                "name": "Housing",
                "plan": {"stages": [], "outliers": []},
                "contracts": [
                    {"id": "v_m", "name": "Rent", "a": 820, "day": 30, "every": 1, "anchor": "2026-01"},
                    {
                        "id": "v_n",
                        "name": "Internet",
                        "a": 40,
                        "day": 25,
                        "every": 1,
                        "anchor": "2026-01",
                        "skip": ["2026-11"],
                    },
                ],
            }
        ],
        "actual": {"2026-10": 5000},
    }
    item = prof["items"][0]
    assert model.item_plan(item, "2026-11") == 820
    assert model.item_plan(item, "2026-12") == 860
    # Suspended does not mean another month. If the payment comes anyway, it counts in November
    assert model.assign_month({"d": "2026-11-24", "a": 40}, item["contracts"][1]) == "2026-11"
    # Rent for November on 28 Nov, 830 instead of 820 and without v: pays the November rent
    t = {"id": "t", "d": "2026-11-28", "a": 830, "p": "p_w", "k": "fix"}
    assert [(x["id"], v["id"], m) for x, v, m in model.match_contracts(prof, item, [t])] == [("t", "v_m", "2026-11")]
    # A payment counts for one contract only: with the rent already fixed, the loose second one does not count again
    t2 = {"id": "t2", "d": "2026-11-29", "a": 820, "p": "p_w", "k": "fix", "v": "v_m"}
    assert [(x["id"], v["id"], m) for x, v, m in model.match_contracts(prof, item, [t, t2])] == [
        ("t2", "v_m", "2026-11")
    ]


def test_only_due_contracts_and_the_payday_breaks_a_tie():
    prof = _profile_with_contracts(
        {"id": "old", "a": 39.99, "day": 5, "every": 1, "anchor": "2026-01", "end": "2026-06"},
        {"id": "new", "a": 44.99, "day": 5, "every": 1, "anchor": "2026-07"},
    )
    assert _match(prof, {"id": "x1", "d": "2026-08-06", "a": 42, "p": "p_x"}) == [("new", "2026-08")]
    prof = _profile_with_contracts(
        {"id": "yearly", "a": 500, "day": 10, "every": 12, "anchor": "2026-03"},
        {"id": "monthly", "a": 450, "day": 10, "every": 1, "anchor": "2026-01"},
    )
    assert _match(prof, {"id": "x2", "d": "2026-08-10", "a": 480, "p": "p_x"}) == [("monthly", "2026-08")]
    prof = _profile_with_contracts(
        {"id": "a", "a": 40, "day": 5, "every": 1, "anchor": "2026-01"},
        {"id": "b", "a": 44, "day": 25, "every": 1, "anchor": "2026-01"},
    )
    assert _match(prof, {"id": "x3", "d": "2026-11-22", "a": 42, "p": "p_x"}) == [("b", "2026-11")]


def test_late_and_fixed_payments():
    prof = _profile_with_contracts(
        {"id": "s", "a": 48, "day": 1, "every": 1, "anchor": "2026-01"},
        {"id": "m", "a": 820, "day": 30, "every": 1, "anchor": "2026-01"},
    )
    late = {"id": "t1", "d": "2026-11-20", "a": 48, "p": "p_x", "k": "fix"}  # due on 1 Nov, comes on 20 Nov
    rent = {"id": "t2", "d": "2026-11-16", "a": 820, "p": "p_x", "k": "fix"}  # rent for November, early
    assert model.transaction_month(prof, late) == "2026-11"
    assert model.transaction_month(prof, rent) == "2026-11"
    # “Already arrived”: the month is stored on the transaction (for) and applies with v too
    fixed = {"id": "t3", "d": "2026-11-26", "a": 820, "p": "p_x", "k": "fix", "v": "m", "for": "2026-11"}
    assert model.assign_month(fixed, prof["items"][0]["contracts"][1]) == "2026-11"
    assert model.actual_for_item(prof, [fixed], "p_x", "2026-11") == 820
    # Actual uses the same assignment as the projection: loose rent of 830 on 1 Dec (weekend) counts in November
    weekend = {"id": "t4", "d": "2026-12-01", "a": 830, "p": "p_x", "k": "fix"}
    december = {"id": "t5", "d": "2026-12-30", "a": 820, "p": "p_x", "k": "fix"}
    assert model.actual_for_item(prof, [weekend, december], "p_x", "2026-11") == 830
    assert model.actual_for_item(prof, [weekend, december], "p_x", "2026-12") == 820


def test_special_payment_does_not_slip_into_the_next_month():
    prof = _profile_with_contracts({"id": "sal", "a": 3000, "day": 1, "every": 1, "anchor": "2026-01"})
    rows = [
        {"id": "g1", "d": "2026-11-01", "a": 3000, "p": "p_x"},
        {"id": "g2", "d": "2026-11-15", "a": 500, "p": "p_x"},
    ]
    assert [m for _, _, m in model.match_contracts(prof, prof["items"][0], rows)] == ["2026-11", "2026-11"]


def test_split_salary_part_counts_in_the_month_of_the_salary():
    """Splitting a salary: fixed pay on the base salary, the rest as a part (of) on the rest item. The part counts in
    the month of the salary transaction, even if that arrives in the following month because of a weekend. As in the
    app.
    """
    plan = {"stages": [{"from": "2026-01", "a": 3480}], "outliers": []}
    prof = {
        "cats": [],
        "plans": {},
        "potTx": [],
        "actual": {"2026-09": 4000, "2026-10": 5000, "2026-11": 6000},
        "items": [
            {
                "id": "p_g",
                "g": "in",
                "name": "Base salary",
                "plan": plan,
                "contracts": [
                    {"id": "v_g", "name": "Salary", "day": 30, "every": 1, "anchor": "2026-01", "rest": "p_v"}
                ],
            },
            {
                "id": "p_v",
                "g": "in",
                "name": "Variable pay",
                "plan": {"stages": [{"from": "2026-01", "a": 300}], "outliers": []},
                "contracts": [{"id": "v_v", "name": "Bonus", "day": 15, "every": 1, "anchor": "2026-01"}],
            },
        ],
    }
    # Salary for October, booked on 2 Nov because of the weekend
    main = {"id": "t1", "d": "2026-11-02", "a": 3480, "ta": 4000, "c": "p_g", "k": "in", "p": "p_g", "v": "v_g"}
    part = {"id": "t1-r", "d": "2026-11-02", "a": 520, "c": "p_v", "k": "in", "p": "p_v", "s": "teil", "of": "t1"}
    tx = [main, part]
    # without of the part would count in November through the bonus contract
    assert model.transaction_month(prof, part, model.match_transactions(prof, tx)) == "2026-10"
    assert model.actual_for_item(prof, tx, "p_v", "2026-10") == 520
    assert model.actual_for_item(prof, tx, "p_v", "2026-11") == 0
    x = model.month_model(prof, tx, "2026-10", "2026-12")
    assert x["income"] == 4000 and [line["amount"] for line in x["lines"]["income"]] == [3480, 520]


# ---------- A later stage replaces the contract amount ----------

SALARY = {
    "id": "p_g",
    "g": "in",
    "name": "Salary",
    "plan": {"stages": [{"from": "2026-01", "a": 2800}, {"from": "2028-02", "a": 3400}], "outliers": []},
    "contracts": [
        {"id": "v_g", "name": "Pay", "a": 3000, "day": 28, "every": 1, "anchor": "2026-11", "match": "example ltd"}
    ],
}


def test_later_stage_replaces_the_contract_amount():
    """A stage after the start of the only monthly contract applies instead of its amount; earlier stages do not."""
    months = ("2026-10", "2026-11", "2028-01", "2028-02")
    assert [model.item_plan(SALARY, k) for k in months] == [0, 3000, 3000, 3400]
    two = {**SALARY, "contracts": [*SALARY["contracts"], {"id": "v_z", "a": 100, "anchor": "2026-11"}]}
    quarterly = {**SALARY, "contracts": [{**SALARY["contracts"][0], "every": 3}]}
    assert model.item_plan(two, "2028-02") == 3100 and model.item_plan(quarterly, "2028-02") == 3000
    assert model.later_stage(SALARY, "2028-01") is None and model.later_stage(SALARY, "2028-03")["a"] == 3400


def test_bank_sync_recognises_the_new_amount():
    item = {**SALARY, "plan": {"stages": [{"from": "2028-02", "a": 4200}], "outliers": []}}
    raw = {"d": "2028-02-28", "a": 4200.0, "dir": "in", "party": "Example Ltd", "rem": "", "ref": "r1"}
    assert bank.classify(raw, {"items": [item]}, {}).get("v") == "v_g"
    assert bank.classify({**raw, "d": "2028-01-28"}, {"items": [item]}, {}).get("v") is None


# ---------- Budget per year ----------


def test_yearly_category_keeps_one_twelfth_per_month():
    """A category with a budget per year still uses one twelfth in the month, plus the position in the year (from
    January or the first transaction, to December), as in the app.
    """
    prof = copy.deepcopy(DECODED)
    prof["cats"].append({"id": "kl", "name": "Clothing", "icon": "tag", "archived": False, "yearly": True})
    prof["plans"]["kl"] = {
        "stages": [{"from": "2026-01", "a": 100}],
        "outliers": [{"m": "2026-12", "a": 150, "note": ""}],
    }
    tx = [
        {"id": "k1", "d": "2026-09-10", "a": 180.0, "c": "kl", "n": "Fashion", "s": "bank"},
        {"id": "k2", "d": "2026-11-05", "a": 140.0, "c": "kl", "n": "Shoes", "s": "bank"},
        *TX,
    ]
    # first transaction in September: September to December 100 + 100 + 100 + 150
    year = model.yearly_budget(prof, tx, "kl", "2026-11", "2026-11")
    assert year == {"since": "2026-09", "budget": 450, "spent": 320, "left": 130}
    assert model.month_model(prof, tx, "2026-11")["planned_variable"] == 160 + 35 + 100  # calculation unchanged


def test_yearly_budget_rounding_and_switch():
    """€1,000 a year is €83.33 a month; spending exactly €1,000 is not overspending. If the switch happened mid-year,
    the result says until when the monthly plan applied.
    """
    prof = {
        "cats": [{"id": "kl", "name": "Clothing", "yearly": True, "yearlyFrom": "2026-12"}],
        "plans": {"kl": {"stages": [{"from": "2026-01", "a": 83.33}], "outliers": []}},
    }
    tx = [
        {"id": "k1", "d": "2026-01-10", "a": 600.0, "c": "kl"},
        {"id": "k2", "d": "2026-12-03", "a": 400.0, "c": "kl"},
    ]
    year = model.yearly_budget(prof, tx, "kl", "2026-12", "2026-12")
    assert year["budget"] == 999.96 and year["left"] == 0
    assert year["monthly_plan_until"] == "2026-11"
    assert "monthly_plan_until" not in model.yearly_budget(prof, tx, "kl", "2027-03", "2027-03")
