"""The scheduled bank sync: suggestions, AI help, balances, month close. All names and amounts are invented."""

from datetime import date

import boto3
from conftest import SUB, load
from ledger import bank, stored
from test_bank import PROFILE, entry


def _linked(monkeypatch, config):
    """The bank_sync handler with a linked bank and no network."""
    h = load("bank_sync")
    monkeypatch.setenv("OWNER_SUB", SUB)
    monkeypatch.setattr(h, "secret", lambda: config)
    monkeypatch.setattr(h, "token", lambda cfg: "tok")
    return h


def _pending(aws, pid, **fields):
    aws.table().put_item(Item={"pk": f"USER#{SUB}", "sk": f"PENDING#{pid}", "id": pid, **fields})


def test_backfill_and_ai_suggestions(aws, monkeypatch):
    aws.put_profile(SUB, stored.encode_profile(PROFILE), aws.get_profile(SUB)[1])
    for t in aws.query_tx(SUB):
        aws.delete_tx(SUB, t["d"], t["id"])
    monkeypatch.setenv("MODEL_ID", "test-model")
    h = _linked(monkeypatch, {"accounts": [{"uid": "u1", "name": "Current"}], "valid_until": "2027-05-11"})
    seen = {}

    def fake_get(path, tok, params=None):
        if path.endswith("/balances"):
            return {"balances": [{"balance_amount": {"amount": "1234.50"}}]}
        seen["since"] = params["date_from"]
        return {
            "transactions": [
                entry("Examplehomes", 800, ref="r1"),
                entry("New Shop", 9, ref="r2"),
                {**entry("Upcoming", 5, ref="r3"), "status": "PDNG"},
            ]
        }

    monkeypatch.setattr(h, "get", fake_get)
    monkeypatch.setattr(
        h,
        "suggest_with_ai",
        lambda items, profile, history=None: bank.apply_ai_answer(items, '[{"i": 0, "c": "rc"}]', profile),
    )
    monkeypatch.setattr(h, "close_due", lambda profile, day: None)
    since = (h.date.today() - h.timedelta(days=30)).isoformat()
    assert h.handler({"since": since}, None) == {"new": 2, "ai": 1, "since": since, "balance": 1234.5}
    assert seen["since"] == since
    pending = {p["n"]: p for p in aws.query_pending(SUB)}
    assert pending["Examplehomes"]["k"] == "fix"
    assert pending["New Shop"]["c"] == "rc" and pending["New Shop"]["src"] == "ki"
    assert "rem" not in pending["New Shop"] and aws.get_sync(SUB)["valid_until"] == "2027-05-11"
    assert h.handler({}, None)["new"] == 0  # already seen


def test_older_pending_get_suggestions(aws, monkeypatch):
    h = _linked(monkeypatch, {"accounts": [{"uid": "u1"}]})
    monkeypatch.setattr(
        h,
        "get",
        lambda path, tok, params=None: {"balances": []} if path.endswith("/balances") else {"transactions": []},
    )
    _pending(aws, "old", d="2026-11-02", a=12, n="Corner Snack", k="var", dir="out", src="offen")
    _pending(aws, "fix", d="2026-11-01", a=800, n="Landlord", k="fix", dir="out", src="vertrag")
    seen = []

    def fake_ai(items, profile, history=None):
        seen.extend(p["id"] for p in items)
        return bank.apply_ai_answer(items, '[{"i": 0, "c": "lm"}]', profile)

    monkeypatch.setattr(h, "suggest_with_ai", fake_ai)
    assert h.handler({}, None)["ai"] == 1 and seen == ["old"]
    old = next(p for p in aws.query_pending(SUB) if p["id"] == "old")
    assert (old["c"], old["src"]) == ("lm", "ki")


def test_month_closes_itself_when_nothing_is_open(aws, monkeypatch):
    h = _linked(monkeypatch, {"accounts": [{"uid": "u1", "name": "Current"}]})
    monkeypatch.setattr(h, "suggest_with_ai", lambda items, profile, history=None: 0)
    monkeypatch.setattr(h, "today", lambda: date(2027, 2, 4))
    asked = []

    def fake_get(path, tok, params=None):
        if path.endswith("/balances"):
            return {"balances": [{"balance_type": "ITBD", "balance_amount": {"amount": "2000"}}]}
        asked.append(params["date_from"])
        return {
            "transactions": [
                entry("Example Ltd", 3000, "Payslip", credit=True, d="2027-02-01", ref="c1"),
                entry("Examplehomes", 800, d="2027-01-30", ref="c2"),
            ]
        }

    monkeypatch.setattr(h, "get", fake_get)
    # A January transaction is still waiting: no close
    _pending(aws, "jan", d="2027-01-28", a=12, n="Snack", k="var", dir="out")
    r = h.handler({}, None)
    assert asked[0] <= "2027-02-01" and r["month_close"]["open"] >= 1
    prof, _ = aws.get_profile(SUB)
    assert "2027-01" not in (prof.get("actual") or {})
    # All confirmed: January closes with balance minus transactions since the 1st (2000 − 3000 = −1000)
    for p in aws.query_pending(SUB):
        aws.delete_pending(SUB, p["id"])
    r = h.handler({}, None)
    assert r["month_close"] == {"month": "2027-01", "balance": -1000.0}
    prof, _ = aws.get_profile(SUB)
    assert prof["actual"]["2027-01"] == -1000.0
    # Before the 3rd nothing happens
    monkeypatch.setattr(h, "today", lambda: date(2027, 3, 2))
    assert "month_close" not in h.handler({}, None)


def test_skips_without_a_linked_bank(aws):
    boto3.client("secretsmanager").create_secret(Name="haushaltsbuch-test/enablebanking")
    h = load("bank_sync")
    assert h.handler({}, None)["skipped"]
