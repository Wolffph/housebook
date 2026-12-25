"""Link a bank in the app: store your own Enable Banking application, choose a bank, complete the consent.

A separate function, because only it may write the bank secret; the app API never sees it. The private key comes in
once and never leaves AWS again. Everyone has their own Enable Banking application (Restricted Mode: only their own
linked accounts) and their own secret in their own backend.

  GET  /bank             status: application, accounts (shortened), valid_until, bank
  POST /bank/key         {"app_id", "private_key"}  checks the key with Enable Banking and stores it
  GET  /bank/banks       banks of a country (?country=DE), names only
  POST /bank/start       {"bank", "country"}  returns the consent URL; state is bound to the person, 15 minutes
  POST /bank/finish      {"code", "state"}  exchanges the code for a session and starts a first sync
"""

import hashlib
import hmac
import json
import os
import re
import secrets as pysecrets
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime, timedelta

import boto3
import jwt
from ledger import access

API = "https://api.enablebanking.com"
STATE_TTL = 900
DAYS = 180
APP_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")
BANK = re.compile(r"^[\w .,&()'/+-]{1,80}$")
COUNTRY = re.compile(r"^[A-Z]{2}$")
_sm = None


def sm():
    global _sm
    if _sm is None:
        _sm = boto3.client("secretsmanager")
    return _sm


def resp(status, body=None):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body, ensure_ascii=False) if body is not None else "",
    }


class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


# ---------- Secret ----------


def load() -> dict:
    try:
        return json.loads(sm().get_secret_value(SecretId=os.environ["SECRET_ARN"])["SecretString"])
    except sm().exceptions.ResourceNotFoundException:  # never set yet
        return {}


def save(cfg: dict):
    sm().put_secret_value(SecretId=os.environ["SECRET_ARN"], SecretString=json.dumps(cfg))


# ---------- Enable Banking ----------


def app_token(cfg) -> str:
    now = int(time.time())
    return jwt.encode(
        {"iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": now + 3600},
        cfg["private_key"],
        algorithm="RS256",
        headers={"kid": cfg["app_id"]},
    )


def eb(method, path, cfg, body=None, params=None):
    url = API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(
        url,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={
            "Authorization": f"Bearer {app_token(cfg)}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        # Error text from Enable Banking goes to the log, the app only gets the status
        print(
            json.dumps(
                {
                    "level": "warn",
                    "msg": "enablebanking",
                    "path": path,
                    "status": e.code,
                    "body": e.read().decode(errors="replace")[:300],
                }
            )
        )
        raise ApiError(502, f"Enable Banking responds with {e.code}") from e


def masked(name: str) -> str:
    return "…" + name[-4:] if len(name) > 8 else name


def status(cfg: dict) -> dict:
    return {
        "application": bool(cfg.get("app_id") and cfg.get("private_key")),
        "accounts": [masked(a.get("name") or a["uid"]) for a in cfg.get("accounts", [])],
        "valid_until": (cfg.get("valid_until") or "")[:10],
        "bank": cfg.get("bank", ""),
    }


def _hash(state: str) -> str:
    return hashlib.sha256(state.encode()).hexdigest()


# ---------- Routes ----------


def put_key(cfg, body):
    app_id, key = str(body.get("app_id", "")).strip(), str(body.get("private_key", "")).strip()
    if not APP_ID.match(app_id):
        raise ApiError(400, "Application ID does not look right")
    if "PRIVATE KEY-----" not in key or len(key) > 8000:
        raise ApiError(400, "Expected the private key as PEM text")
    new = {"app_id": app_id, "private_key": key + "\n"}
    try:
        app_token(new)
    except Exception as e:  # any broken key
        raise ApiError(400, "The key cannot be read") from e
    eb("GET", "/application", new)  # checks whether Enable Banking knows the application and key
    if cfg.get("app_id") == app_id:  # same application, new key: accounts stay
        new = {**cfg, **new}
    save(new)
    return status(new)


def banks(cfg, query):
    country = str((query or {}).get("country", "DE")).upper()
    if not COUNTRY.match(country):
        raise ApiError(400, "country must be a country code, e.g. DE")
    res = eb("GET", "/aspsps", cfg, params={"country": country, "psu_type": "personal"})
    return {"banks": sorted({a["name"] for a in res.get("aspsps", []) if a.get("name")})}


def start(cfg, body, sub):
    bank, country = str(body.get("bank", "")).strip(), str(body.get("country", "DE")).upper()
    if not BANK.match(bank) or not COUNTRY.match(country):
        raise ApiError(400, "Bank and country required")
    state = pysecrets.token_urlsafe(24)
    until = (datetime.now(UTC) + timedelta(days=DAYS)).isoformat()
    auth = eb(
        "POST",
        "/auth",
        cfg,
        {
            "access": {"valid_until": until},
            "aspsp": {"name": bank, "country": country},
            "state": state,
            "redirect_url": os.environ["APP_URL"].rstrip("/") + "/",
            "psu_type": "personal",
        },
    )
    cfg["pending"] = {"state": _hash(state), "sub": sub, "exp": int(time.time()) + STATE_TTL, "bank": bank}
    save(cfg)
    return {"url": auth["url"]}


def finish(cfg, body, sub):
    code, state = str(body.get("code", "")).strip(), str(body.get("state", ""))
    pend = cfg.get("pending") or {}
    # state must come from your own recent start; otherwise no exchange
    if (
        not code
        or not pend
        or pend.get("sub") != sub
        or pend.get("exp", 0) < time.time()
        or not hmac.compare_digest(pend.get("state", ""), _hash(state))
    ):
        raise ApiError(409, "No open consent process. Start linking again in the app.")
    session = eb("POST", "/sessions", cfg, {"code": code})
    accounts = [
        {"uid": a["uid"], "name": (a.get("account_id") or {}).get("iban") or a["uid"]}
        for a in session.get("accounts", [])
    ]
    until = (session.get("access") or {}).get("valid_until") or (datetime.now(UTC) + timedelta(days=DAYS)).isoformat()
    cfg = {k: v for k, v in cfg.items() if k != "pending"}
    cfg.update(
        {
            "accounts": accounts,
            "valid_until": until,
            "bank": pend.get("bank", ""),
            "session_id": session.get("session_id", ""),
        }
    )
    save(cfg)
    if accounts and os.environ.get("BANK_SYNC_FN"):  # first sync in the background
        boto3.client("lambda").invoke(FunctionName=os.environ["BANK_SYNC_FN"], InvocationType="Event", Payload=b"{}")
    return status(cfg)


def handler(event, context):
    try:
        sub = access.caller(event)
    except access.ForeignRequest as e:
        return resp(403, {"error": str(e)})
    route = event.get("routeKey", "")
    try:
        body = json.loads(event["body"]) if event.get("body") else {}
    except json.JSONDecodeError:
        return resp(400, {"error": "invalid JSON"})
    try:
        cfg = load()
        if route == "GET /bank":
            return resp(200, status(cfg))
        if route == "POST /bank/key":
            return resp(200, put_key(cfg, body))
        if not (cfg.get("app_id") and cfg.get("private_key")):
            raise ApiError(409, "Store the Enable Banking application first")
        if route == "GET /bank/banks":
            return resp(200, banks(cfg, event.get("queryStringParameters")))
        if route == "POST /bank/start":
            return resp(200, start(cfg, body, sub))
        if route == "POST /bank/finish":
            return resp(200, finish(cfg, body, sub))
        return resp(404, {"error": "unknown route"})
    except ApiError as e:
        return resp(e.status, {"error": str(e)})
