"""Bank sync via Enable Banking, twice a day (schedule) or by hand with {"since": "YYYY-MM-DD"} to backfill.

Fetches new transactions of the linked accounts, assigns them (ledger.bank) and stores them as PENDING#
suggestions. You confirm them in the PWA. For merchants without rule and history the AI makes a suggestion (merchant
name, amount, direction only). Balances go into the SYNC entry.

Push notifications (ledger.push), if a device is registered: new suggestions after the sync and the expiry of the
bank consent (from 7 days before, on the last day, afterwards), without amounts or merchants.

Month close: from the 3rd of a month the sync closes the previous month itself as soon as none of its transactions
is still waiting for confirmation. Balance at month end = today’s booked balance minus all booked transactions since
the 1st.

Secret (JSON) in Secrets Manager: {"app_id": "...", "private_key": "...", "accounts": [{"uid": "...", "name":
"..."}], "valid_until": "..."}
"""

import json
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import date, timedelta

import boto3
import jwt
from ledger import bank, db, push, stored
from ledger.model import add_months

API = "https://api.enablebanking.com"
DAYS_BACK = 7
MAX_DAYS_BACK = 89
CLOSE_DAY = 3


def today() -> date:
    return date.today()


def close_due(profile: dict, day: date):
    """Previous month that may be closed automatically today, otherwise None."""
    prev = add_months(day.isoformat()[:7], -1)
    if day.day < CLOSE_DAY or (profile.get("actual") or {}).get(prev) is not None:
        return None
    return prev


def secret():
    client = boto3.client("secretsmanager")
    try:
        raw = client.get_secret_value(SecretId=os.environ["SECRET_ARN"])["SecretString"]
    except client.exceptions.ResourceNotFoundException:  # bank not linked yet
        return {}
    return json.loads(raw)


def token(cfg):
    now = int(time.time())
    return jwt.encode(
        {"iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": now + 3600},
        cfg["private_key"],
        algorithm="RS256",
        headers={"kid": cfg["app_id"]},
    )


def get(path, tok, params=None):
    url = API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {tok}", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def transactions(uid, tok, since):
    params, out = {"date_from": since}, []
    while True:
        res = get(f"/accounts/{uid}/transactions", tok, params)
        out += res.get("transactions", [])
        if not res.get("continuation_key"):
            return out
        params = {"date_from": since, "continuation_key": res["continuation_key"]}


def since_from(event) -> str:
    earliest = (today() - timedelta(days=MAX_DAYS_BACK)).isoformat()
    s = str((event or {}).get("since") or "")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return max(s, earliest)
    return (today() - timedelta(days=DAYS_BACK)).isoformat()


# booked balances first; “expected” includes pending transactions, which we do not deduct
BALANCE_ORDER = ("ITBD", "CLBD", "ITAV", "CLAV", "XPCD")


def booked_balance(balances):
    if not balances:
        return None
    best = sorted(
        balances,
        key=lambda b: BALANCE_ORDER.index(b.get("balance_type")) if b.get("balance_type") in BALANCE_ORDER else 99,
    )[0]
    return float(best["balance_amount"]["amount"])


AI_BATCH = 25
AI_MAX = 150


def needs_ai(p) -> bool:
    """Every expense and credit without a contract goes through the AI; only your explicit rules take precedence."""
    kind = p.get("k") or (stored.CREDIT if p.get("dir") == "in" else stored.VARIABLE)
    return kind in (stored.VARIABLE, stored.CREDIT) and p.get("src") not in (stored.AI, stored.RULE)


def suggest_with_ai(items, profile, history=None):
    """Have the AI assign suggestions in batches. Errors do not matter: the previous suggestion then stays."""
    if not items or not os.environ.get("MODEL_ID"):
        return 0
    n = 0
    for start in range(0, min(len(items), AI_MAX), AI_BATCH):
        chunk = items[start : start + AI_BATCH]
        try:
            system, data = bank.build_ai_request(chunk, profile, history)
            out = boto3.client("bedrock-runtime").converse(
                modelId=os.environ["MODEL_ID"],
                system=[{"text": system}],
                messages=[{"role": "user", "content": [{"text": json.dumps(data, ensure_ascii=False)}]}],
                inferenceConfig={"maxTokens": 80 + 40 * len(chunk), "temperature": 0},
            )
            text = "".join(b.get("text", "") for b in out["output"]["message"]["content"])
            n += bank.apply_ai_answer(chunk, text, profile)
        except Exception as e:  # AI is only a suggestion
            print(json.dumps({"level": "warn", "msg": "ai failed", "error": str(e)[:300]}))
    return n


def notify(sub, title, text, url, tag, key=None):
    """Send a push; errors never slow down the sync. key: send only once (bank consent)."""
    try:
        if not push.load(sub).get("devices"):
            return None
        if key and not push.once(sub, key):
            return None
        return push.send(sub, title, text, url=url, tag=tag)
    except Exception as e:
        print(json.dumps({"level": "warn", "msg": "notify failed", "error": str(e)[:200]}))
        return None


def put_pending(table, pk: str, suggestion: dict):
    """Store a suggestion without its empty fields."""
    fields = {k: v for k, v in suggestion.items() if v not in ("", None)}
    table.put_item(Item=db.to_ddb({"pk": pk, "sk": f"PENDING#{suggestion['id']}", **fields}))


def handler(event, context):
    sub = os.environ["OWNER_SUB"]
    cfg = secret()
    if not cfg.get("accounts"):
        return {"new": 0, "skipped": "Bank not linked yet"}
    # before the sync: if the consent is expiring, the sync may already fail
    notice = push.bank_notice(str(cfg.get("valid_until") or ""), today().isoformat())
    if notice:
        notify(sub, notice[1], notice[2], "./#settings", "bank", key=notice[0])
    tok = token(cfg)
    profile, tx = db.load_context(sub)
    history = bank.category_history(profile, tx)
    since = since_from(event)
    day = today()
    month_start = day.replace(day=1).isoformat()
    closing = close_due(profile, day)
    if closing:  # for the close, fetch all transactions since the 1st
        since = min(since, month_start)
    table, pk = db.table(), db.pk(sub)
    new, balances, flow_month = [], {}, 0.0

    for acc in cfg.get("accounts", []):
        for tr in transactions(acc["uid"], tok, since):
            if tr.get("status") and tr["status"] != "BOOK":
                continue  # pending bank transactions arrive as booked at the next sync
            raw = bank.parse_transaction(tr)
            signed = raw["a"] if raw["dir"] == "in" else -raw["a"]
            if raw["d"] >= month_start:
                flow_month += signed
            try:  # SEEN# marker stops confirmed or discarded transactions from coming back
                table.put_item(
                    Item={"pk": pk, "sk": f"SEEN#{raw['ref']}"}, ConditionExpression="attribute_not_exists(sk)"
                )
            except table.meta.client.exceptions.ConditionalCheckFailedException:
                continue
            p = bank.classify(raw, profile, history)
            if not p:
                continue
            new.append(p)
        try:
            bal = booked_balance(get(f"/accounts/{acc['uid']}/balances", tok).get("balances", []))
            if bal is not None:
                balances[acc.get("name", acc["uid"])] = bal
        except Exception as e:  # balance is optional
            print(json.dumps({"level": "warn", "msg": "balance failed", "error": str(e)[:200]}))

    # classify new suggestions together with older ones that have no AI suggestion yet
    older = [p for p in db.query_pending(sub) if needs_ai(p)]
    open_items = [p for p in new if needs_ai(p)] + older
    suggested = suggest_with_ai(open_items, profile, history)
    for p in [p for p in older if p.get("src") == stored.AI] + new:
        put_pending(table, pk, p)
    now, today_s = int(time.time()), day.isoformat()
    table.put_item(
        Item=db.to_ddb(
            {
                "pk": pk,
                "sk": "SYNC",
                "at": now,
                "balances": balances,
                "new": len(new),
                "valid_until": cfg.get("valid_until", ""),
            }
        )
    )
    out = {"new": len(new), "ai": suggested, "since": since}
    if new:
        title, text = push.pending_text(len(new))
        sent = notify(sub, title, text, "./#account", "pending")
        if sent:
            out["push"] = sent
    if balances:  # Daily balance for comparison with the forecast; the last sync of the day counts
        total = round(sum(balances.values()), 2)
        table.put_item(Item=db.to_ddb({"pk": pk, "sk": f"BAL#{today_s}", "d": today_s, "at": now, "total": total}))
        out["balance"] = total
        if closing:
            month_end = (day.replace(day=1) - timedelta(days=1)).isoformat()
            waiting = [p for p in db.query_pending(sub) if str(p.get("d", "")) <= month_end]
            if waiting:
                out["month_close"] = {"month": closing, "open": len(waiting)}
            else:
                db.set_actual(sub, closing, round(total - flow_month, 2))
                out["month_close"] = {"month": closing, "balance": round(total - flow_month, 2)}
    return out
