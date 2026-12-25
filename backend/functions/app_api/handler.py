"""App API for the PWA. Runs behind API Gateway with a Cognito JWT.

Everyone has their own backend; this function serves only OWNER_SUB (ledger.access).
"""

import json
import os
import re
import time

from ledger import access, db, push, schema, stored

MAX_PROFILE_BYTES = 350_000
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MONTH = re.compile(r"^\d{4}-\d{2}$")


def resp(status, body=None):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body, ensure_ascii=False) if body is not None else "",
    }


class BadRequest(Exception):
    pass


def clean_tx(body: dict, tx_id: str, pending: bool = False) -> dict:
    if not ID.match(tx_id):
        raise BadRequest("invalid id")
    d = str(body.get("d", ""))
    if not DATE.match(d):
        raise BadRequest("d must be YYYY-MM-DD")
    try:
        a = round(float(body["a"]), 2)
    except (KeyError, TypeError, ValueError):
        raise BadRequest("a must be a number") from None
    c = str(body.get("c", ""))
    if not ID.match(c) and not (pending and c == ""):
        raise BadRequest("invalid category")
    tx = {
        "id": tx_id,
        "d": d,
        "a": a,
        "c": c,
        "n": str(body.get("n", ""))[:200],
        "s": body.get("s") if body.get("s") in stored.SOURCES else stored.MANUAL,
    }
    if body.get("from"):
        if not ID.match(str(body["from"])):
            raise BadRequest("invalid pot")
        tx["from"] = str(body["from"])
    if body.get("ref"):
        tx["ref"] = str(body["ref"])[:128]
    # Origin and assignment from the bank sync (kind, item, contract, loan, pot, subcategory)
    if body.get("k"):
        if body["k"] not in stored.KINDS:
            raise BadRequest("invalid kind")
        tx["k"] = body["k"]
    if body.get("ta") is not None:  # Total amount of a split bank transaction
        try:
            tx["ta"] = round(float(body["ta"]), 2)
        except (TypeError, ValueError):
            raise BadRequest("ta must be a number") from None
    for f in ("p", "v", "l", "pot", "sub", "of", "trip"):
        if body.get(f):
            if not ID.match(str(body[f])):
                raise BadRequest(f"invalid field {f}")
            tx[f] = str(body[f])
    if body.get("for"):  # Month a contract payment counts for (“Already arrived” in the app)
        f, d = str(body["for"]), str(body.get("d") or "")
        if not MONTH.match(f) or not 1 <= int(f[5:]) <= 12:
            raise BadRequest("for must be YYYY-MM")
        if MONTH.match(d[:7]):  # at most two months away from the transaction date
            gap = (int(f[:4]) - int(d[:4])) * 12 + int(f[5:]) - int(d[5:7])
            if abs(gap) > 2:
                raise BadRequest("for is too far from the transaction date")
        tx["for"] = str(body["for"])
    if body.get("fm") is not None:  # for is already converted to profile version 5 (app, one-off)
        if body["fm"] != 5:
            raise BadRequest("fm must be 5")
        tx["fm"] = 5
    if body.get("dir") in ("in", "out"):
        tx["dir"] = body["dir"]
    if body.get("src") in stored.ORIGINS:
        tx["src"] = body["src"]
    return tx


def handler(event, context):
    try:
        sub = access.caller(event)
    except access.ForeignRequest as e:
        return resp(403, {"error": str(e)})
    route = event.get("routeKey", "")
    params = event.get("pathParameters") or {}
    query = event.get("queryStringParameters") or {}
    try:
        body = json.loads(event["body"]) if event.get("body") else {}
    except json.JSONDecodeError:
        return resp(400, {"error": "invalid JSON"})

    try:
        if route == "GET /state":
            profile, version = db.get_profile(sub)
            since = query.get("since")
            if since and not re.fullmatch(r"\d{4}-\d{2}", since):
                raise BadRequest("since must be YYYY-MM")
            return resp(
                200,
                {
                    "profile": profile,
                    "version": version,
                    "schema": schema.SCHEMA,
                    "tx": db.query_tx(sub, since),
                    "pending": db.query_pending(sub),
                    "sync": db.get_sync(sub),
                    "bal": db.query_bal(sub, since),
                },
            )

        if route == "PUT /profile":
            profile, version = body.get("profile"), body.get("version", 0)
            if not isinstance(profile, dict):
                raise BadRequest("profile missing")
            if stored.is_decoded(profile):
                raise BadRequest("profile is not in the stored format")
            if len(json.dumps(profile)) > MAX_PROFILE_BYTES:
                raise BadRequest("profile too large")
            # An older, still cached app must not overwrite new fields
            try:
                have = int(profile.get("schema") or 1)
            except (TypeError, ValueError):
                raise BadRequest("schema must be a number") from None
            if have < schema.SCHEMA:
                return resp(426, {"error": "App out of date, please reload", "schema": schema.SCHEMA})
            try:
                return resp(200, {"version": db.put_profile(sub, profile, int(version))})
            except db.VersionConflict:
                return resp(409, {"error": "Profile has been changed in the meantime"})

        if route == "GET /export":
            # All own data as one file (access and portability under GDPR Art. 15 and 20)
            profile, version = db.get_profile(sub)
            return resp(
                200,
                {
                    "exported": int(time.time()),
                    "schema": schema.SCHEMA,
                    "profile": profile,
                    "version": version,
                    "tx": db.query_tx(sub),
                    "pending": db.query_pending(sub),
                    "bal": db.query_bal(sub),
                    "sync": db.get_sync(sub),
                    "push": {"devices": [d.get("at") for d in push.load(sub).get("devices") or []]},
                },
            )

        if route == "POST /reset":
            # Only in the test person’s backend: delete everything to see the setup again
            if os.environ.get("ALLOW_RESET") != "1":
                return resp(404, {"error": "unknown route"})
            if body.get("confirm") != "DELETE":
                raise BadRequest("confirm missing")
            return resp(200, {"deleted": db.delete_all(sub)})

        if route == "PUT /tx/{id}":
            tx = clean_tx(body, params.get("id", ""))
            prev_d = body.get("prev_d")
            if prev_d and DATE.match(str(prev_d)) and prev_d != tx["d"]:
                db.delete_tx(sub, prev_d, tx["id"])
            db.put_tx(sub, tx)
            return resp(200, tx)

        if route == "DELETE /tx/{id}":
            d = query.get("d", "")
            if not DATE.match(d) or not ID.match(params.get("id", "")):
                raise BadRequest("d and id required")
            db.delete_tx(sub, d, params["id"])
            return resp(204)

        if route == "POST /pending/{id}/confirm":
            pid = params.get("id", "")
            if not ID.match(pid):
                raise BadRequest("invalid id")
            tx = clean_tx(body, str(body.get("id", "")))
            try:
                db.confirm_pending(sub, pid, tx)
            except db.PendingGone:
                # The app sends again because the response did not arrive: already confirmed counts as done
                have = db.get_tx(sub, tx["d"], tx["id"])
                if have:
                    return resp(200, have)
                return resp(404, {"error": "Suggestion no longer exists"})
            return resp(200, tx)

        if route == "POST /pending/{id}/undo":
            pid = params.get("id", "")
            d = str(body.get("d", ""))
            if not ID.match(pid) or not DATE.match(d):
                raise BadRequest("id and d required")
            pending = clean_tx(body.get("pending") or {}, pid, pending=True)
            db.unconfirm_pending(sub, pid, d, pending)
            return resp(200, pending)

        if route == "DELETE /pending/{id}":
            pid = params.get("id", "")
            if not ID.match(pid):
                raise BadRequest("invalid id")
            db.delete_pending(sub, pid)
            return resp(204)

        # Push notifications: public key, register and unregister a device, test
        if route == "GET /push":
            return resp(200, {"key": push.public_key(sub), "devices": len(push.load(sub).get("devices") or [])})

        if route == "POST /push":
            try:
                return resp(200, {"devices": push.add_device(sub, body)})
            except push.InvalidDevice as e:
                raise BadRequest(str(e)) from e

        if route == "POST /push/off":
            return resp(200, {"devices": push.remove_device(sub, str(body.get("endpoint") or ""))})

        if route == "POST /push/test":
            return resp(
                200,
                push.send(
                    sub,
                    "Notifications are on",
                    "This is what a notification from Haushaltsbuch looks like.",
                    tag="test",
                ),
            )

        return resp(404, {"error": "unknown route"})
    except BadRequest as e:
        return resp(400, {"error": str(e)})
