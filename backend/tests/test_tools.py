"""Read tools: results, input validation and what an AI may see."""

import copy

import pytest
from conftest import DECODED, TX
from ledger import model, privacy, tools


def test_visible_merchant_has_no_note():
    assert privacy.visible_merchant("Penny") == "Penny"
    assert privacy.visible_merchant("Pizzeria Exampletown, pizza with Alex") == "Pizzeria"  # the note stays out
    assert privacy.visible_merchant("") == "unknown"


def test_health_leaves_only_as_a_total():
    out = tools.run("transactions", {"month": "2026-11"}, DECODED, TX)
    text = str(out)
    assert "Pharmacy" not in text and "DrExample" not in text
    assert out["total_only"] == {"Health": 20.25}
    assert all("n" not in row for row in out["transactions"])


def test_sensitive_flag_drives_the_tools():
    prof = copy.deepcopy(DECODED)
    prof["schema"] = 2
    prof["cats"] = [{**c, "sens": c["id"] == "lm"} for c in prof["cats"]]
    tx = [
        {"id": "a", "d": "2026-11-02", "a": 10, "c": "lm", "n": "Market"},
        {"id": "b", "d": "2026-11-03", "a": 5, "c": "gk", "n": "Pharmacy"},
    ]
    out = tools.run("transactions", {"month": "2026-11"}, prof, tx)
    assert [row["merchant"] for row in out["transactions"]] == ["Pharmacy"]
    assert out["total_only"] == {"Groceries": 10}


def test_bad_input_is_rejected():
    with pytest.raises(tools.ToolError):
        tools.run("transactions", {"month": "Nov"}, DECODED, TX)
    with pytest.raises(tools.ToolError):
        tools.run("delete", {}, DECODED, TX)


def test_pots_without_deleted_ones():
    profile = {
        "pots": [{"id": "urlaub", "name": "Holiday account"}, {"id": "old", "name": "Old pot", "archived": True}],
        "potTx": [{"pot": "urlaub", "a": 300}, {"pot": "old", "a": 50}, {"pot": "old", "a": -50}],
    }
    assert tools.pots(profile, []) == [{"pot": "Holiday account", "balance": 300}]


def test_balances_tool():
    out = tools.run("balances", {"start": "2026-11", "end": "2027-01"}, DECODED, TX)
    assert [m["month"] for m in out["months"]] == ["2026-11", "2026-12", "2027-01"]
    with pytest.raises(tools.ToolError):
        tools.run("balances", {"start": "2027-01", "end": "2026-01"}, DECODED, TX)
    assert "balance_month_end" in tools.run("month_overview", {"month": "2026-11"}, DECODED, TX)


def test_yearly_budget_in_month_overview_and_plan(monkeypatch):
    monkeypatch.setattr(model, "today", lambda: "2026-11-12")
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
    out = tools.run("month_overview", {"month": "2026-11"}, prof, tx)
    clothing = next(c for c in out["categories"] if c["category"] == "Clothing")
    assert clothing["plan"] == 100 and clothing["actual"] == 140  # the month: one twelfth
    assert clothing["yearly_budget"] == {"since": "2026-09", "budget": 450, "spent": 320, "left": 130}
    assert "yearly_budget" not in next(c for c in out["categories"] if c["category"] == "Groceries")
    rows = {row["category"]: row for row in tools.run("plan", {}, prof, tx) if "category" in row}
    assert rows["Clothing"]["yearly_budget"] is True and "yearly_budget" not in rows["Groceries"]


def test_overview_lists_advances_only_while_open():
    prof = {
        "cats": [{"id": "hd", "name": "Household"}],
        "plans": {},
        "loans": [],
        "items": [],
        "potTx": [],
        "actual": {"2026-11": 1000},
    }
    credit = {"id": "t1", "d": "2026-12-10", "a": -640, "c": "hd", "n": "Own account", "s": "bank"}
    advance = {"id": "a1", "d": "2026-12-03", "a": -80, "c": "al", "k": "al", "n": "Example Ltd"}
    assert "advances" not in tools.month_overview(prof, [credit], "2026-12")
    assert tools.month_overview(prof, [advance], "2026-12")["advances"]["refunded"] == 80
