"""Push notifications to the phone (Web Push, RFC 8030/8291/8292), with no third-party library apart from cryptography
and PyJWT.

One PUSH entry per person: the VAPID key pair of this backend and the registered devices. The table is encrypted
with the person’s KMS key. The VAPID key only allows sending notifications to exactly these devices. Notifications
contain no amounts and no merchants, because they appear on the lock screen.
"""

import base64
import json
import os
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

import jwt
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from . import db

SK = "PUSH"
MAX_DEVICES = 10
# Only the browsers’ push services; this way nobody can make the function send to arbitrary addresses
HOSTS = ("push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com")


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def new_keys() -> tuple[str, str]:
    priv = ec.generate_private_key(ec.SECP256R1())
    pem = priv.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    pub = priv.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return pem, b64u(pub)


def load(sub: str) -> dict:
    item = db.table().get_item(Key={"pk": db.pk(sub), "sk": SK}).get("Item")
    return db.from_ddb(item) if item else {}


def public_key(sub: str) -> str:
    """Public VAPID key; the pair is generated on the first call."""
    item = load(sub)
    if item.get("pub"):
        return item["pub"]
    pem, pub = new_keys()
    t = db.table()
    try:
        t.put_item(
            Item={"pk": db.pk(sub), "sk": SK, "priv": pem, "pub": pub, "devices": []},
            ConditionExpression="attribute_not_exists(sk)",
        )
    except t.meta.client.exceptions.ConditionalCheckFailedException:
        return load(sub)["pub"]  # created at the same time: take the stored one
    return pub


class InvalidDevice(Exception):
    pass


def clean_device(body: dict) -> dict:
    endpoint, keys = str(body.get("endpoint") or ""), body.get("keys") or {}
    u = urllib.parse.urlparse(endpoint)
    if (
        u.scheme != "https"
        or not any(u.hostname == h or (u.hostname or "").endswith("." + h) for h in HOSTS)
        or len(endpoint) > 800
    ):
        raise InvalidDevice("unknown push service")
    try:
        p256dh, auth = unb64u(str(keys.get("p256dh", ""))), unb64u(str(keys.get("auth", "")))
    except (ValueError, TypeError):
        raise InvalidDevice("keys missing") from None
    if len(p256dh) != 65 or len(auth) != 16:
        raise InvalidDevice("keys missing")
    return {"endpoint": endpoint, "p256dh": keys["p256dh"], "auth": keys["auth"], "at": int(time.time())}


def _save_devices(sub: str, devices: list):
    db.table().update_item(
        Key={"pk": db.pk(sub), "sk": SK},
        UpdateExpression="SET devices = :d",
        ExpressionAttributeValues={":d": db.to_ddb(devices)},
    )


def add_device(sub: str, body: dict) -> int:
    dev = clean_device(body)
    public_key(sub)
    devices = [d for d in load(sub).get("devices") or [] if d["endpoint"] != dev["endpoint"]]
    devices = [*devices, dev][-MAX_DEVICES:]
    _save_devices(sub, devices)
    return len(devices)


def remove_device(sub: str, endpoint: str) -> int:
    item = load(sub)
    if not item:
        return 0
    devices = [d for d in item.get("devices") or [] if d["endpoint"] != endpoint]
    _save_devices(sub, devices)
    return len(devices)


# ---------- Encryption (RFC 8291, aes128gcm) and VAPID (RFC 8292) ----------


def encrypt(payload: bytes, p256dh: str, auth: str, salt: bytes | None = None, server_key=None) -> bytes:
    ua_pub = unb64u(p256dh)
    secret = unb64u(auth)
    srv = server_key or ec.generate_private_key(ec.SECP256R1())
    srv_pub = srv.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    shared = srv.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub))
    ikm = HKDF(hashes.SHA256(), 32, secret, b"WebPush: info\x00" + ua_pub + srv_pub).derive(shared)
    salt = salt or os.urandom(16)
    cek = HKDF(hashes.SHA256(), 16, salt, b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt, b"Content-Encoding: nonce\x00").derive(ikm)
    body = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)  # \x02: last (only) record
    return salt + struct.pack(">I", 4096) + bytes([len(srv_pub)]) + srv_pub + body


def vapid(endpoint: str, pem: str, pub: str) -> str:
    u = urllib.parse.urlparse(endpoint)
    claims = {
        "aud": f"{u.scheme}://{u.netloc}",
        "exp": int(time.time()) + 12 * 3600,
        "sub": os.environ.get("APP_URL") or "mailto:push@example.invalid",
    }
    return f"vapid t={jwt.encode(claims, pem, algorithm='ES256')}, k={pub}"


def _post(endpoint: str, data: bytes, auth: str, ttl: int) -> int:
    req = urllib.request.Request(
        endpoint,
        data=data,
        method="POST",
        headers={
            "Authorization": auth,
            "TTL": str(ttl),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "Urgency": "normal",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def send(sub: str, title: str, body: str, url: str = "./#account", tag: str = "hb", ttl: int = 12 * 3600) -> dict:
    """Send to all devices. Unregistered devices (404/410) are removed. Errors abort nothing."""
    item = load(sub)
    devices = item.get("devices") or []
    if not devices or not item.get("priv"):
        return {"devices": 0, "sent": 0}
    payload = json.dumps({"title": title, "body": body, "url": url, "tag": tag}, ensure_ascii=False).encode()
    keep, sent = [], 0
    for d in devices:
        try:
            status = _post(
                d["endpoint"],
                encrypt(payload, d["p256dh"], d["auth"]),
                vapid(d["endpoint"], item["priv"], item["pub"]),
                ttl,
            )
        except Exception as e:  # one device must not block the others
            print(json.dumps({"level": "warn", "msg": "push failed", "error": str(e)[:200]}))
            keep.append(d)
            continue
        if status in (404, 410):
            continue
        keep.append(d)
        if 200 <= status < 300:
            sent += 1
        else:
            print(json.dumps({"level": "warn", "msg": "push status", "status": status}))
    if len(keep) != len(devices):
        _save_devices(sub, keep)
    return {"devices": len(keep), "sent": sent}


def once(sub: str, key: str) -> bool:
    """True if this notification has not been sent yet, and remembers it (for the expiry of the bank consent)."""
    t = db.table()
    try:
        t.update_item(
            Key={"pk": db.pk(sub), "sk": SK},
            UpdateExpression="SET sent = list_append(if_not_exists(sent, :e), :k)",
            ConditionExpression="attribute_exists(sk) AND NOT contains(sent, :s)",
            ExpressionAttributeValues={":e": [], ":k": [key], ":s": key},
        )
        return True
    except t.meta.client.exceptions.ConditionalCheckFailedException:
        return False


def bank_notice(valid_until: str, today: str) -> tuple[str, str, str] | None:
    """Notification about the bank consent: from 7 days before, on the last day and after expiry, once each. Otherwise
    None.
    Returns: (dedup key, title, text).
    """
    if not valid_until:
        return None
    try:
        left = (date.fromisoformat(valid_until[:10]) - date.fromisoformat(today)).days
    except ValueError:
        return None
    end = valid_until[:10]
    if left <= 0:
        return (
            f"bank-0:{end}",
            "Bank consent expired",
            "No new transactions are coming in. Renew the consent in Settings under Bank.",
        )
    if left == 1:
        return (
            f"bank-1:{end}",
            "Bank consent expires tomorrow",
            "Renew it in Settings under Bank so the sync continues.",
        )
    if left <= 7:
        return (
            f"bank-7:{end}",
            f"Bank consent expires in {left} days",
            "Renew it in Settings under Bank so the sync continues.",
        )
    return None


def pending_text(n: int) -> tuple[str, str]:
    return ("New transaction to confirm" if n == 1 else f"{n} new transactions to confirm"), "Tap to review them."
