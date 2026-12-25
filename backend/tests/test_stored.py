"""The codec between the stored format and the English keys of the calculation."""

import copy
import json

import pytest
from conftest import DECODED, PROFILE, SUB, TX, event, load
from ledger import model, stored, tools

# Every translated key, plus user-made keys that happen to be called like stored or English keys
RICH = {
    **PROFILE,
    "posten": [
        *PROFILE["posten"],
        {
            "id": "p_x",
            "g": "fix",
            "name": "Flat",
            "plan": {"stages": [], "outliers": []},
            "vertraege": [{"id": "v_x", "name": "Rent", "a": 800, "day": 30, "every": 1, "anchor": "2026-01"}],
        },
    ],
    "plans": {
        "lm": {
            "stages": [{"from": "2026-09", "a": 320}],
            "outliers": [{"m": "2026-11", "a": 160, "kauf": [{"d": 3, "a": 40, "n": "Mixer"}]}],
        }
    },
    "loans": [{**PROFILE["loans"][0], "extras": [{"m": "2027-05", "a": 5100, "jetzt": 100}]}],
    "rules": {"kauf": "lm", "posten": "lm", "items": "gk", "jetzt": "lm"},
    "dismissed": {"vormerk": True, "setup": "2027-01"},
    "actual": {"2026-10": 4000},
    "reviews": {"2026-10": {"text": "Fine", "at": "2026-11-01"}},
    "aboFlags": {"erstattung": True, "purchases": True},
    "anomOk": {"einrichtung": True},
    "vormerk": [{"id": "u1", "a": 50}],
    "einrichtung": {"done": True},
    "bank": {"own": ["alex example"], "erstattung": "example ltd ex-"},
}


def test_decode_renames_profile_keys_but_no_user_made_keys():
    p = stored.decode_profile(RICH)
    assert {"items", "upcoming", "setup", "subscriptionFlags"} <= set(p)
    assert not {"posten", "vormerk", "einrichtung", "aboFlags"} & set(p)
    assert p["items"][-1]["contracts"][0]["id"] == "v_x"
    assert p["plans"]["lm"]["outliers"][0]["purchases"][0]["n"] == "Mixer"
    assert p["loans"][0]["extras"][0]["paidNow"] == 100
    assert p["bank"]["refundMatch"] == "example ltd ex-"
    assert p["rules"] == RICH["rules"] and p["dismissed"] == RICH["dismissed"] and p["anomOk"] == RICH["anomOk"]
    assert p["subscriptionFlags"] == RICH["aboFlags"]


def test_round_trip_and_original_unchanged():
    before = copy.deepcopy(RICH)
    decoded = stored.decode_profile(RICH)
    assert stored.encode_profile(decoded) == RICH == before
    decoded["items"][0]["name"] = "changed"
    assert before == RICH


def test_calculation_gives_the_same_results_after_a_round_trip():
    p = stored.decode_profile(RICH)
    again = stored.decode_profile(stored.encode_profile(p))
    assert model.month_model(again, TX, "2026-11") == model.month_model(p, TX, "2026-11")
    assert tools.plan(again, TX) == tools.plan(p, TX)
    assert model.Balances(again, TX).end("2027-06") == model.Balances(p, TX).end("2027-06")


def test_load_context_decodes_and_state_keeps_the_stored_format(aws):
    profile, _ = aws.load_context(SUB)
    assert profile["items"] == DECODED["items"] and "posten" not in profile
    h = load("app_api")
    for route in ("GET /state", "GET /export"):
        body = json.loads(h.handler(event(route, method="GET"), None)["body"])
        assert "posten" in body["profile"] and "items" not in body["profile"]


def test_closing_a_month_keeps_the_stored_format(aws):
    aws.set_actual(SUB, "2026-11", 1234.5)
    profile, _ = aws.get_profile(SUB)
    assert profile["posten"] == PROFILE["posten"] and "items" not in profile
    assert profile["actual"]["2026-11"] == 1234.5


def test_a_decoded_profile_is_never_written(aws):
    with pytest.raises(ValueError):
        aws.put_profile(SUB, {**DECODED, "schema": 5}, 1)
    r = load("app_api").handler(
        event("PUT /profile", {"profile": {**DECODED, "schema": 5}, "version": 1}, method="PUT"), None
    )
    assert r["statusCode"] == 400
    assert aws.get_profile(SUB)[1] == 1  # nothing written
