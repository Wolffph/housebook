"""Assigning bank transactions. All names and amounts are invented."""

import json

from ledger import bank, stored


def entry(name, amount, rem="", credit=False, d="2026-11-03", ref=None):
    """A transaction as Enable Banking delivers it."""
    party = {"debtor" if credit else "creditor": {"name": name}}
    return {
        "credit_debit_indicator": "CRDT" if credit else "DBIT",
        "transaction_amount": {"amount": str(amount), "currency": "EUR"},
        "booking_date": d,
        "remittance_information": [rem] if rem else [],
        "entry_reference": ref or f"{name}{amount}{d}",
        **party,
    }


def _plan(amount):
    return {"stages": [{"from": "2026-01", "a": amount}], "outliers": []}


# Decoded profile, as the bank sync classifies against it
PROFILE = {
    "cats": [
        {"id": "lm", "name": "Groceries", "subs": [{"id": "markt", "name": "Supermarket", "match": "rewe|aldi"}]},
        {"id": "mo", "name": "Transport", "subs": [{"id": "tank", "name": "Fuel", "match": "tankstelle"}]},
        {"id": "rc", "name": "Restaurants"},
    ],
    "items": [
        {
            "id": "p_gehalt",
            "g": "in",
            "name": "Base salary",
            "plan": _plan(3000),
            "contracts": [{"id": "v_gehalt", "name": "Salary", "match": "example ltd payslip"}],
        },
        {
            "id": "p_var",
            "g": "in",
            "name": "Variable pay",
            "plan": _plan(300),
            "contracts": [{"id": "v_var", "name": "Variable", "match": "example ltd"}],
        },
        {
            "id": "p_wohnen",
            "g": "fix",
            "name": "Housing",
            "plan": _plan(900),
            "contracts": [
                {
                    "id": "v_miete",
                    "name": "Rent",
                    "a": 800,
                    "day": 1,
                    "every": 1,
                    "anchor": "2026-01",
                    "match": "examplehomes",
                },
                {
                    "id": "v_rf",
                    "name": "Broadcasting fee",
                    "a": 55.08,
                    "day": 15,
                    "every": 3,
                    "anchor": "2026-03",
                    "match": "rundfunk",
                },
                {
                    "id": "v_stream",
                    "name": "Streaming",
                    "a": 11,
                    "every": 1,
                    "anchor": "2026-01",
                    "occ": True,
                    "match": "streamflix|filmbox",
                },
            ],
        },
        {
            "id": "p_urlaub",
            "g": "save",
            "name": "Holiday reserve",
            "pot": "urlaub",
            "plan": _plan(350),
            "contracts": [{"id": "v_urlaub", "name": "Holiday standing order", "match": "holiday"}],
        },
    ],
    "loans": [{"id": "l_auto", "name": "Car loan", "rate": 260, "match": "examplebank car loan"}],
    "bank": {"own": ["alex example"], "refundMatch": "example ltd ex-", "ignore": ["spare change plus"]},
    "rules": {"pizzeria": "rc"},
}


def classify(t, tx=()):
    return bank.classify(bank.parse_transaction(t), PROFILE, bank.category_history(PROFILE, list(tx)))


def test_merchant_names_are_readable():
    assert bank.clean_merchant("VISA REWE MARKT 1234") == "Rewe Markt"
    assert bank.clean_merchant("VISA DM DROGERIE SAGT DANKE") == "DM Drogerie"
    paypal = "1234/. Muster Moebel GmbH, Ihr Einkauf bei Muster Moebel GmbH"
    assert bank.clean_merchant("PayPal Europe S.a.r.l. et Cie S.C.A", paypal) == "Muster Moebel"
    acquirer = "Eiscafe Muster/Hauptstr. 1/Musterstadt/DE 2026-11-01"
    assert bank.clean_merchant("First Data GmbH", acquirer) == "Eiscafe Muster"
    assert bank.clean_merchant("Musikschule e.V. Vorstand Muster") == "Musikschule"
    assert bank.clean_merchant("mobilfunk24 - eine Marke der Beispiel Telekom GmbH") == "mobilfunk24"


def test_takeaway_shows_as_lieferando():
    assert bank.clean_merchant("Takeaway.com Payments B.V.", "") == "Lieferando"


def test_contracts_and_loans():
    p = classify(entry("Examplehomes", 800))
    assert (p["k"], p["p"], p["v"]) == ("fix", "p_wohnen", "v_miete")
    assert classify(entry("EXAMPLEBANK FOR ALL", 260, "CAR LOAN 123"))["k"] == stored.LOAN
    assert classify(entry("Filmbox", 10.99))["v"] == "v_stream"
    # amount far from the contract: no contract, a normal expense
    assert classify(entry("Examplehomes", 2500))["k"] == "var"


def test_income_refund_own_transfer_and_ignore():
    assert classify(entry("Example Ltd", 3200, "Payslip 11.26", credit=True))["v"] == "v_gehalt"
    assert classify(entry("Example Ltd", 400, "Bonus", credit=True))["v"] == "v_var"
    assert classify(entry("Example Ltd", 120, "EX-1234", credit=True))["k"] == "erst"
    assert classify(entry("Example Ltd", 120, "EX-1234", credit=True))["c"] == ""  # you choose the category
    p = classify(entry("Alex Example", 350, "Holiday"))
    assert (p["k"], p["pot"]) == ("save", "urlaub")
    assert classify(entry("Alex Example", 190, "Vacuum cleaner", credit=True))["k"] == "pot"
    assert classify(entry("Spare Change Plus - Saving", 0.37)) is None


def _income_item(item_id, name, *contracts):
    return {"id": item_id, "g": "in", "name": name, "plan": _plan(3000), "contracts": list(contracts)}


def test_rest_option_wins_with_the_same_keyword():
    """Two income contracts with the same keyword: the one with “fixed pay as planned, rest as …” wins, in any order.
    A more specific keyword still wins. With the rest option the contract does not check the amount (the rest goes
    elsewhere).
    """
    base = {"id": "v_g", "name": "Salary", "a": 3000, "match": "example ltd", "rest": "p_var"}
    bonus = {"id": "v_v", "name": "Bonus", "match": "example ltd"}
    g = _income_item("p_gehalt", "Base salary", base)
    v = _income_item("p_var", "Variable pay", bonus)
    salary = bank.parse_transaction(entry("Example Ltd", 4500, "Payslip 11.26", credit=True))
    for items in ([g, v], [v, g]):
        p = bank.classify(salary, {**PROFILE, "items": items}, {})
        assert (p["k"], p["p"], p["v"]) == ("in", "p_gehalt", "v_g")
    # Without the rest option the amount check stays: 4,500 does not fit 3,000, so only the bonus matches
    g0 = _income_item("p_gehalt", "Base salary", {**base, "rest": None})
    assert bank.classify(salary, {**PROFILE, "items": [g0, v]}, {})["v"] == "v_v"
    # A more specific keyword on the second contract: that one still wins
    v2 = _income_item("p_var", "Variable pay", {**bonus, "match": "example ltd payslip"})
    assert bank.classify(salary, {**PROFILE, "items": [g, v2]}, {})["v"] == "v_v"


def test_rest_option_needs_a_valid_target_and_no_fitting_amount_contract():
    """A contract whose amount fits wins over the rest option (e.g. a fixed allowance). The rest option only applies if
    the target item exists, is an income and is not the item itself.
    """
    base = {"id": "v_g", "name": "Salary", "match": "example ltd", "rest": "p_var"}
    g = _income_item("p_gehalt", "Base salary", base)
    v = _income_item("p_var", "Variable pay", {"id": "v_z", "name": "Allowance", "a": 250, "match": "example ltd"})
    allowance = bank.parse_transaction(entry("Example Ltd", 250, "Allowance", credit=True))
    salary = bank.parse_transaction(entry("Example Ltd", 4500, "Payslip", credit=True))
    for items in ([g, v], [v, g]):
        prof = {**PROFILE, "items": items}
        assert bank.classify(allowance, prof, {})["v"] == "v_z"
        assert bank.classify(salary, prof, {})["v"] == "v_g"
    w = _income_item("p_var", "Variable pay", {"id": "v_w", "name": "Bonus", "match": "example ltd"})
    for rest in ("p_gone", "p_wohnen", "p_gehalt"):  # does not exist, not an income, the item itself
        g2 = _income_item("p_gehalt", "Base salary", {**base, "rest": rest})
        prof = {**PROFILE, "items": [w, g2, PROFILE["items"][2]]}
        assert bank.classify(salary, prof, {})["v"] == "v_w", rest  # the first hit stays, no preference


def test_history_rules_and_subcategories():
    booked = [{"id": "a", "d": "2026-10-01", "a": 10, "c": "lm", "n": "Rewe Markt"}]
    p = classify(entry("VISA REWE MARKT 1234", 23.5), tx=booked)
    assert (p["c"], p["sub"], p["src"]) == ("lm", "markt", "historie")
    assert classify(entry("Pizzeria", 40))["src"] == "regel"
    assert classify(entry("New Shop", 9))["src"] == "offen"


def test_keywords_in_merchant_name_set_category():
    care = {
        "id": "kp",
        "name": "Care",
        "subs": [
            {"id": "pflege", "name": "Personal care", "match": "kosmetik"},
            {"id": "friseur", "name": "Hairdresser", "match": "friseur|salon wellenschnitt"},
        ],
    }
    prof = {**PROFILE, "cats": [*PROFILE["cats"], care]}
    history = bank.category_history(prof, [])

    def on(history, *args):
        return bank.classify(bank.parse_transaction(entry(*args)), prof, history)

    p = on(history, "Friseur Musterschnitt", 32)
    assert (p["c"], p["sub"], p["src"]) == ("kp", "friseur", "regel")
    p = on(history, "Salon Wellenschnitt", 28)
    assert (p["c"], p["sub"]) == ("kp", "friseur")
    # keywords only at the start of a word in the merchant name, not anywhere in the payment reference
    assert on(history, "Reisebuero Muster", 50, "friseur gutschein")["src"] == "offen"
    # with history, the keyword wins within the category
    booked = {"id": "a", "d": "2026-10-01", "a": 30, "c": "kp", "sub": "pflege", "n": "Salon Wellenschnitt"}
    p = on(bank.category_history(prof, [booked]), "Salon Wellenschnitt", 28)
    assert (p["c"], p["sub"], p["src"]) == ("kp", "friseur", "historie")


def test_ai_answer_only_uses_known_categories():
    items = [classify(entry("Tankstelle Nord", 60)), classify(entry("New Shop", 9))]
    system, data = bank.build_ai_request(items, PROFILE)
    assert "Fuel" in system
    assert data[0] == {"i": 0, "merchant": "Tankstelle Nord", "amount": 60.0, "direction": "outgoing"}
    answer = json.dumps([{"i": 0, "c": "mo", "sub": "tank"}, {"i": 1, "c": "invented"}])
    assert bank.apply_ai_answer(items, answer, PROFILE) == 1
    assert (items[0]["c"], items[0]["sub"], items[0]["src"]) == ("mo", "tank", "ki") and items[1]["c"] == ""


def test_ai_sees_how_a_merchant_was_booked():
    booked = [{"id": "a", "d": "2026-10-01", "a": 10, "c": "lm", "n": "Rewe Markt"}]
    items = [classify(entry("REWE MARKT 9", 30), tx=booked)]
    system, data = bank.build_ai_request(items, PROFILE, bank.category_history(PROFILE, booked))
    assert data[0]["previous"] == "Groceries" and "rewe: Groceries" in system
