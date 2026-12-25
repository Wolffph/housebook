"""Push notifications: encryption (RFC 8291), VAPID, device management, notifications from the bank sync."""

import json
import struct

import jwt
import pytest
from conftest import SUB, event, load
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from ledger import push
from test_bank import entry

ENDPOINT = "https://web.push.apple.com/QDevice123"


def browser_keys():
    """Keys as a browser creates them in pushManager.subscribe()."""
    priv = ec.generate_private_key(ec.SECP256R1())
    pub = priv.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return priv, push.b64u(pub), push.b64u(b"0123456789abcdef")


def decrypt(body: bytes, priv, p256dh: str, auth: str) -> bytes:
    """What the browser does on receipt (RFC 8291), rebuilt independently of push.encrypt."""
    salt, rs, idlen = body[:16], struct.unpack(">I", body[16:20])[0], body[20]
    srv_pub, ct = body[21 : 21 + idlen], body[21 + idlen :]
    assert rs == 4096
    shared = priv.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), srv_pub))
    ua_pub = push.unb64u(p256dh)
    ikm = HKDF(hashes.SHA256(), 32, push.unb64u(auth), b"WebPush: info\x00" + ua_pub + srv_pub).derive(shared)
    cek = HKDF(hashes.SHA256(), 16, salt, b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt, b"Content-Encoding: nonce\x00").derive(ikm)
    plain = AESGCM(cek).decrypt(nonce, ct, None)
    assert plain.endswith(b"\x02")
    return plain[:-1]


def test_encryption_can_be_decrypted():
    priv, p256dh, auth = browser_keys()
    body = push.encrypt(b'{"title":"Hello"}', p256dh, auth)
    assert decrypt(body, priv, p256dh, auth) == b'{"title":"Hello"}'


def test_vapid_token_is_signed_for_the_push_service():
    pem, pub = push.new_keys()
    header = push.vapid(ENDPOINT, pem, pub)
    tok = header.split("t=")[1].split(",")[0]
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), push.unb64u(pub))
    claims = jwt.decode(tok, key, algorithms=["ES256"], audience="https://web.push.apple.com")
    assert claims["sub"] == "https://housebook.example.de" and header.endswith("k=" + pub)


def test_only_the_browsers_push_services():
    _, p256dh, auth = browser_keys()
    ok = push.clean_device({"endpoint": ENDPOINT, "keys": {"p256dh": p256dh, "auth": auth}})
    assert ok["endpoint"] == ENDPOINT
    for bad in ("https://evil.example.com/x", "http://web.push.apple.com/x", "https://push.apple.com.evil.de/x"):
        with pytest.raises(push.InvalidDevice):
            push.clean_device({"endpoint": bad, "keys": {"p256dh": p256dh, "auth": auth}})
    with pytest.raises(push.InvalidDevice):
        push.clean_device({"endpoint": ENDPOINT, "keys": {"p256dh": "short", "auth": auth}})


def test_register_and_unregister_through_the_api(aws, monkeypatch):
    h = load("app_api")
    _, p256dh, auth = browser_keys()
    r = h.handler(event("GET /push", method="GET"), None)
    key = json.loads(r["body"])["key"]
    assert len(push.unb64u(key)) == 65
    assert json.loads(h.handler(event("GET /push", method="GET"), None)["body"])["key"] == key  # stays the same
    r = h.handler(event("POST /push", {"endpoint": ENDPOINT, "keys": {"p256dh": p256dh, "auth": auth}}), None)
    assert json.loads(r["body"]) == {"devices": 1}
    r = h.handler(
        event("POST /push", {"endpoint": "https://evil.example.com/x", "keys": {"p256dh": p256dh, "auth": auth}}), None
    )
    assert r["statusCode"] == 400
    sent = []
    monkeypatch.setattr(push, "_post", lambda url, data, auth_h, ttl: sent.append(url) or 201)
    r = h.handler(event("POST /push/test"), None)
    assert json.loads(r["body"]) == {"devices": 1, "sent": 1} and sent == [ENDPOINT]
    # The export names devices but no keys
    exp = h.handler(event("GET /export", method="GET"), None)["body"]
    assert "p256dh" not in exp and "priv" not in exp and len(json.loads(exp)["push"]["devices"]) == 1
    r = h.handler(event("POST /push/off", {"endpoint": ENDPOINT}), None)
    assert json.loads(r["body"]) == {"devices": 0}


def test_unregistered_devices_are_removed(aws, monkeypatch):
    _, p256dh, auth = browser_keys()
    push.add_device(SUB, {"endpoint": ENDPOINT, "keys": {"p256dh": p256dh, "auth": auth}})
    push.add_device(
        SUB, {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": p256dh, "auth": auth}}
    )
    monkeypatch.setattr(push, "_post", lambda url, data, auth_h, ttl: 410 if "apple" in url else 201)
    assert push.send(SUB, "T", "x") == {"devices": 1, "sent": 1}
    assert [d["endpoint"] for d in push.load(SUB)["devices"]] == ["https://fcm.googleapis.com/fcm/send/abc"]


def test_notifications_about_the_bank_consent():
    assert push.bank_notice("2026-11-30", "2026-11-20") is None
    assert push.bank_notice("2026-11-30", "2026-11-23")[0] == "bank-7:2026-11-30"
    assert push.bank_notice("2026-11-30", "2026-11-26")[0] == "bank-7:2026-11-30"  # same key, comes only once
    assert push.bank_notice("2026-11-30", "2026-11-29")[1] == "Bank consent expires tomorrow"
    assert push.bank_notice("2026-11-30", "2026-12-02")[0] == "bank-0:2026-11-30"
    assert push.bank_notice("", "2026-11-20") is None


def test_bank_sync_notifies_new_transactions_and_expiry_once_each(aws, monkeypatch):

    h = load("bank_sync")
    _, p256dh, auth = browser_keys()
    push.add_device(SUB, {"endpoint": ENDPOINT, "keys": {"p256dh": p256dh, "auth": auth}})
    soon = (h.today() + h.timedelta(days=5)).isoformat()
    monkeypatch.setattr(h, "secret", lambda: {"accounts": [{"uid": "u1", "name": "Current"}], "valid_until": soon})
    monkeypatch.setattr(h, "token", lambda cfg: "tok")
    monkeypatch.setattr(h, "suggest_with_ai", lambda items, profile, history=None: 0)
    monkeypatch.setattr(h, "close_due", lambda profile, day: None)
    batch = [[entry("Shop One", 9, ref="n1"), entry("Shop Two", 12, ref="n2")]]
    monkeypatch.setattr(
        h,
        "get",
        lambda path, tok, params=None: {"balances": []} if path.endswith("/balances") else {"transactions": batch[0]},
    )
    sent = []
    monkeypatch.setattr(push, "_post", lambda url, data, auth_h, ttl: sent.append(data) or 201)
    out = h.handler({}, None)
    assert out["new"] == 2 and out["push"] == {"devices": 1, "sent": 1}
    assert len(sent) == 2  # bank consent and new transactions
    batch[0] = []
    h.handler({}, None)
    assert len(sent) == 2  # nothing new, expiry already reported


def test_without_a_device_no_push_and_no_error(aws, monkeypatch):
    h = load("bank_sync")
    calls = []
    monkeypatch.setattr(push, "_post", lambda *a: calls.append(a) or 201)
    assert h.notify(SUB, "T", "x", "./", "t", key="k1") is None and calls == []
    assert push.load(SUB) == {}
