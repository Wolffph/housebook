"""Linking a bank in the app: key, bank list, consent."""

import json
import time

import boto3
import pytest
from conftest import event, load
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

SECRET = "haushaltsbuch-test/enablebanking"
APP_ID = "aaaaaaaa-bbbb-cccc"


@pytest.fixture
def linking(aws, monkeypatch):
    boto3.client("secretsmanager").create_secret(Name=SECRET)
    h = load("bank_link")
    h._sm = None
    calls = []

    def fake_eb(method, path, cfg, body=None, params=None):
        calls.append((method, path, body))
        if path == "/application":
            return {"name": "test"}
        if path == "/aspsps":
            return {"aspsps": [{"name": "Testbank"}, {"name": "Other Bank"}, {"name": "Testbank"}]}
        if path == "/auth":
            return {"url": "https://bank.example/auth"}
        if path == "/sessions":
            return {
                "session_id": "s1",
                "accounts": [{"uid": "u1", "account_id": {"iban": "DE00123412341234"}}],
                "access": {"valid_until": "2027-05-01T00:00:00+00:00"},
            }
        raise AssertionError(path)

    monkeypatch.setattr(h, "eb", fake_eb)
    key = (
        rsa.generate_private_key(public_exponent=65537, key_size=2048)
        .private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        .decode()
    )
    return h, calls, key


def secret_value():
    return json.loads(boto3.client("secretsmanager").get_secret_value(SecretId=SECRET)["SecretString"])


def post(h, route, body, **kw):
    return h.handler(event(route, body, **kw), None)


def test_consent_flow_end_to_end(linking):
    h, calls, key = linking
    st = json.loads(h.handler(event("GET /bank", method="GET"), None)["body"])
    assert st["application"] is False and st["accounts"] == []
    # the application comes first
    assert h.handler(event("GET /bank/banks", method="GET"), None)["statusCode"] == 409

    r = post(h, "POST /bank/key", {"app_id": APP_ID, "private_key": key})
    assert r["statusCode"] == 200 and "private_key" not in r["body"]
    r = h.handler(event("GET /bank/banks", method="GET", query={"country": "DE"}), None)
    assert json.loads(r["body"])["banks"] == ["Other Bank", "Testbank"]

    r = post(h, "POST /bank/start", {"bank": "Testbank", "country": "DE"})
    assert json.loads(r["body"])["url"] == "https://bank.example/auth"
    state = next(b for m, p, b in calls if p == "/auth")["state"]
    assert calls[-1][2]["redirect_url"] == "https://haushalt.example.de/"
    assert secret_value()["pending"]["state"] != state  # the secret only holds the hash

    assert post(h, "POST /bank/finish", {"code": "c", "state": "wrong"})["statusCode"] == 409
    assert post(h, "POST /bank/finish", {"code": "c", "state": state}, sub="person-2")["statusCode"] == 403
    r = post(h, "POST /bank/finish", {"code": "c", "state": state})
    body = json.loads(r["body"])
    assert r["statusCode"] == 200 and body["accounts"] == ["…1234"] and body["valid_until"] == "2027-05-01"
    cfg = secret_value()
    assert "pending" not in cfg and cfg["accounts"][0]["uid"] == "u1" and cfg["private_key"].startswith("-----BEGIN")
    # the same state a second time: rejected
    assert post(h, "POST /bank/finish", {"code": "c", "state": state})["statusCode"] == 409


def test_state_expires(linking):
    h, calls, key = linking
    post(h, "POST /bank/key", {"app_id": APP_ID, "private_key": key})
    post(h, "POST /bank/start", {"bank": "Testbank"})
    state = next(b for m, p, b in calls if p == "/auth")["state"]
    cfg = secret_value()
    cfg["pending"]["exp"] = int(time.time()) - 1
    boto3.client("secretsmanager").put_secret_value(SecretId=SECRET, SecretString=json.dumps(cfg))
    assert post(h, "POST /bank/finish", {"code": "c", "state": state})["statusCode"] == 409


def test_key_validation(linking):
    h, _, _ = linking
    assert post(h, "POST /bank/key", {"app_id": "x", "private_key": "y"})["statusCode"] == 400
    broken = "-----BEGIN PRIVATE KEY-----\nbroken\n-----END PRIVATE KEY-----"
    assert post(h, "POST /bank/key", {"app_id": APP_ID, "private_key": broken})["statusCode"] == 400
