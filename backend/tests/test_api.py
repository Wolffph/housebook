"""App API: state, profile versions, transactions, suggestions, export and reset."""

import json

from conftest import SUB, event, load
from ledger import schema


def call(route, body=None, path=None, **kw):
    return load("app_api").handler(event(route, body, path, **kw), None)


def put_tx(tx_id, body):
    return call("PUT /tx/{id}", body, {"id": tx_id}, method="PUT")


def confirm(pid, body):
    return call("POST /pending/{id}/confirm", body, {"id": pid})


def undo(pid, day, pending):
    return call("POST /pending/{id}/undo", {"d": day, "pending": pending}, {"id": pid})


def add_pending(aws, pid, **fields):
    aws.table().put_item(Item={"pk": f"USER#{SUB}", "sk": f"PENDING#{pid}", "id": pid, **fields})


def test_state_returns_profile_and_tx(aws):
    r = call("GET /state", method="GET")
    body = json.loads(r["body"])
    assert r["statusCode"] == 200
    assert body["version"] == 1 and len(body["tx"]) == 3


def test_profile_version_conflict(aws):
    write = {"profile": {"cats": [], "schema": 5}, "version": 1}
    ok = call("PUT /profile", write, method="PUT")
    assert ok["statusCode"] == 200 and json.loads(ok["body"])["version"] == 2
    assert call("PUT /profile", write, method="PUT")["statusCode"] == 409


# ---------- Profile schema ----------


def test_old_schema_write_is_rejected(aws):
    r = call("PUT /profile", {"profile": {"cats": []}, "version": 1}, method="PUT")
    assert r["statusCode"] == 426 and json.loads(r["body"])["schema"] == 5
    assert aws.get_profile(SUB)[1] == 1  # nothing written


def test_state_upgrades_profile_on_read(aws):
    body = json.loads(call("GET /state", method="GET")["body"])
    cats = {c["id"]: c for c in body["profile"]["cats"]}
    assert body["schema"] == 5 and body["profile"]["schema"] == 5 and "ausblick" not in body["profile"]
    assert cats["gk"]["sens"] is True and cats["lm"]["sens"] is False


def test_upgrade_keeps_explicit_flags_and_original():
    p = {"cats": [{"id": "gk"}, {"id": "x", "sens": True}]}
    up = schema.upgrade(p)
    assert schema.sensitive_categories(up) == {"gk", "x"} and "schema" not in p
    up["cats"][0]["sens"] = False  # Health deliberately taken out
    assert schema.sensitive_categories(schema.upgrade(up)) == {"x"}


# ---------- Transactions ----------


def test_tx_validation_and_date_move(aws):
    assert put_tx("n1", {"d": "9.11.", "a": 3, "c": "lm"})["statusCode"] == 400
    put_tx("n1", {"d": "2026-11-05", "a": 3, "c": "lm", "n": "Bakery"})
    put_tx("n1", {"d": "2026-11-06", "a": 3, "c": "lm", "n": "Bakery", "prev_d": "2026-11-05"})
    assert [t["d"] for t in aws.query_tx(SUB) if t["id"] == "n1"] == ["2026-11-06"]


def test_tx_keeps_the_migration_mark(aws):
    """fm: for is already converted to profile version 5; the backend stores it, only as 5."""
    body = {
        "d": "2026-11-30",
        "a": 820,
        "c": "p_w",
        "k": "fix",
        "p": "p_w",
        "v": "v_m",
        "for": "2026-11",
        "fm": 5,
        "n": "Landlord",
        "s": "bank",
    }
    put_tx("m1", body)
    t = next(t for t in aws.query_tx(SUB) if t["id"] == "m1")
    assert t["for"] == "2026-11" and int(t["fm"]) == 5
    assert put_tx("m1", {**body, "fm": "x"})["statusCode"] == 400


def test_split_parts_keep_link_to_booking(aws):
    put_tx("b1", {"d": "2026-11-05", "a": 60, "c": "bg", "n": "Cash Examplebank", "s": "bank", "ta": 100})
    part = {"d": "2026-11-05", "a": 40, "c": "rc", "n": "Snack", "s": "teil", "of": "b1", "trip": "r1"}
    assert put_tx("b1-t1", part)["statusCode"] == 200
    tx = {t["id"]: t for t in aws.query_tx(SUB)}
    assert tx["b1"]["ta"] == 100
    assert tx["b1-t1"]["of"] == "b1" and tx["b1-t1"]["s"] == "teil" and tx["b1-t1"]["trip"] == "r1"
    assert put_tx("b1-t2", {"d": "2026-11-05", "a": 1, "c": "rc", "of": "b1;x"})["statusCode"] == 400


def test_month_of_a_contract_payment_stays_on_the_transaction(aws):
    """“Already arrived” fixes the month (for), so that a late payment counts in the right month."""
    body = {
        "d": "2026-11-26",
        "a": 820,
        "c": "p_w",
        "n": "Landlord",
        "s": "bank",
        "k": "fix",
        "p": "p_w",
        "v": "v_m",
        "for": "2026-11",
    }
    assert put_tx("b9", body)["statusCode"] == 200
    assert {t["id"]: t for t in aws.query_tx(SUB)}["b9"]["for"] == "2026-11"
    for f in ("November", "2026-13", "2026-00", "2025-11"):
        assert put_tx("b9", {**body, "for": f})["statusCode"] == 400, f


# ---------- Suggestions ----------


def test_confirm_pending(aws):
    add_pending(aws, "p1", d="2026-11-09", a=23, c="lm", n="EDEKA")
    r = confirm("p1", {"id": "p1", "d": "2026-11-09", "a": 23.17, "c": "lm", "n": "EDEKA", "s": "bank"})
    assert r["statusCode"] == 200
    assert aws.query_pending(SUB) == []
    assert any(t["id"] == "p1" for t in aws.query_tx(SUB))


def test_undo_confirm_restores_pending(aws):
    add_pending(aws, "p2", d="2026-11-08", a=12, c="rc", n="Lieferando")
    confirm("p2", {"id": "p2", "d": "2026-11-08", "a": 12, "c": "lm", "n": "Lieferando", "s": "bank"})
    r = undo("p2", "2026-11-08", {"d": "2026-11-08", "a": 12, "c": "rc", "n": "Lieferando", "s": "bank"})
    assert r["statusCode"] == 200
    assert [p["id"] for p in aws.query_pending(SUB)] == ["p2"]
    assert not any(t["id"] == "p2" for t in aws.query_tx(SUB))


def test_confirm_keeps_contract_fields_and_rejects_unknown_kind(aws):
    add_pending(aws, "p3", d="2026-11-01", a=800, c="p_wohnen", n="Landlord")
    body = {
        "id": "p3",
        "d": "2026-11-01",
        "a": 800,
        "c": "p_wohnen",
        "n": "Landlord",
        "s": "bank",
        "k": "fix",
        "p": "p_wohnen",
        "v": "v_miete",
        "src": "vertrag",
    }
    tx = json.loads(confirm("p3", body)["body"])
    assert (tx["k"], tx["p"], tx["v"], tx["src"]) == ("fix", "p_wohnen", "v_miete", "vertrag")
    assert put_tx("p4", {**body, "id": "p4", "k": "hack"})["statusCode"] == 400


def test_undo_restores_pending_without_category(aws):
    add_pending(aws, "p5", d="2026-11-08", a=9, n="New Shop")
    confirm("p5", {"id": "p5", "d": "2026-11-08", "a": 9, "c": "lm", "n": "New Shop", "s": "bank"})
    r = undo(
        "p5",
        "2026-11-08",
        {"d": "2026-11-08", "a": 9, "c": "", "n": "New Shop", "s": "bank", "k": "var", "src": "offen"},
    )
    assert r["statusCode"] == 200 and json.loads(r["body"])["src"] == "offen"


def test_repeated_confirm_counts_as_done(aws):
    """The response got lost, the app sends again: nothing doubled, no error. If both are missing, it is a 404."""
    add_pending(aws, "p9", d="2026-11-09", a=23, c="lm", n="Shop")
    body = {"id": "p9", "d": "2026-11-09", "a": 23, "c": "lm", "n": "Shop", "s": "bank"}
    first = confirm("p9", body)
    again = confirm("p9", body)
    assert (first["statusCode"], again["statusCode"]) == (200, 200)
    assert json.loads(again["body"])["id"] == "p9"
    assert len([t for t in aws.query_tx(SUB) if t["id"] == "p9"]) == 1 and aws.query_pending(SUB) == []
    assert confirm("p8", {**body, "id": "p8"})["statusCode"] == 404
    assert not any(t["id"] == "p8" for t in aws.query_tx(SUB))


# ---------- Export and reset ----------


def test_export_contains_everything(aws):
    r = call("GET /export", method="GET")
    body = json.loads(r["body"])
    assert r["statusCode"] == 200 and len(body["tx"]) == 3 and body["profile"]["schema"] == 5
    assert set(body) >= {"exported", "profile", "tx", "pending", "bal", "sync"}


def test_reset_only_in_test_backend(aws, monkeypatch):
    assert call("POST /reset", {"confirm": "DELETE"})["statusCode"] == 404
    monkeypatch.setenv("ALLOW_RESET", "1")
    assert call("POST /reset", {})["statusCode"] == 400
    r = call("POST /reset", {"confirm": "DELETE"})
    assert r["statusCode"] == 200 and json.loads(r["body"])["deleted"] == 4
    assert aws.get_profile(SUB) == (None, 0) and aws.query_tx(SUB) == []
