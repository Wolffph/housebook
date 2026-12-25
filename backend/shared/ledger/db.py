"""DynamoDB access. Single table: pk = USER#<sub>, sk = PROFILE | TX#<date>#<id> | PENDING#<id> | SEEN#<ref> |
BAL#<date> | SYNC | PUSH.
"""

import json
import os
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

from . import schema, stored
from .stored import Profile, Tx

_table = None


def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
    return _table


def pk(sub: str) -> str:
    return f"USER#{sub}"


def to_ddb(obj: Any) -> Any:
    """Convert floats to Decimal, as DynamoDB requires."""
    return json.loads(json.dumps(obj), parse_float=Decimal)


def from_ddb(obj: Any) -> Any:
    if isinstance(obj, list):
        return [from_ddb(x) for x in obj]
    if isinstance(obj, dict):
        return {k: from_ddb(v) for k, v in obj.items()}
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    return obj


def _strip(item: dict) -> dict:
    return {k: v for k, v in from_ddb(item).items() if k not in ("pk", "sk")}


# ---------- Profile (categories, plans, items, loans, pots, rules, balances) ----------


def get_profile(sub: str) -> tuple[Profile | None, int]:
    """Profile in the stored format (as it is returned to the app and written back) and its version."""
    item = table().get_item(Key={"pk": pk(sub), "sk": "PROFILE"}).get("Item")
    if not item:
        return None, 0
    item = from_ddb(item)
    # Raise to the current schema version on read (expand); it is saved on the next write
    return schema.upgrade(item.get("data")), item.get("version", 0)


class VersionConflict(Exception):
    pass


def put_profile(sub: str, data: Profile, expected_version: int) -> int:
    """Write a profile in the stored format."""
    if stored.is_decoded(data):
        raise ValueError("a decoded profile must not be written")
    new_version = int(expected_version) + 1
    try:
        table().put_item(
            Item={"pk": pk(sub), "sk": "PROFILE", "data": to_ddb(data), "version": new_version},
            ConditionExpression="attribute_not_exists(pk) OR version = :v",
            ExpressionAttributeValues={":v": int(expected_version)},
        )
    except table().meta.client.exceptions.ConditionalCheckFailedException as e:
        raise VersionConflict() from e
    return new_version


# ---------- Transactions ----------


def tx_sk(d: str, tx_id: str) -> str:
    return f"TX#{d}#{tx_id}"


def query_prefix(sub: str, prefix: str, start: str | None = None) -> list[dict]:
    if start:
        cond = Key("pk").eq(pk(sub)) & Key("sk").between(f"{prefix}{start}", f"{prefix}￿")
    else:
        cond = Key("pk").eq(pk(sub)) & Key("sk").begins_with(prefix)
    items, kwargs = [], {"KeyConditionExpression": cond}
    while True:
        res = table().query(**kwargs)
        items += res.get("Items", [])
        if "LastEvaluatedKey" not in res:
            return [_strip(i) for i in items]
        kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]


def query_keys(sub: str, prefix: str) -> list[str]:
    """Sort keys only, e.g. for SEEN# markers without further fields."""
    out, kwargs = (
        [],
        {"KeyConditionExpression": Key("pk").eq(pk(sub)) & Key("sk").begins_with(prefix), "ProjectionExpression": "sk"},
    )
    while True:
        res = table().query(**kwargs)
        out += [i["sk"] for i in res.get("Items", [])]
        if "LastEvaluatedKey" not in res:
            return out
        kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]


def query_tx(sub: str, since_month: str | None = None) -> list[Tx]:
    return query_prefix(sub, "TX#", since_month)


def put_tx(sub: str, tx: Tx) -> None:
    table().put_item(Item=to_ddb({"pk": pk(sub), "sk": tx_sk(tx["d"], tx["id"]), **tx}))


def delete_tx(sub: str, d: str, tx_id: str) -> None:
    table().delete_item(Key={"pk": pk(sub), "sk": tx_sk(d, tx_id)})


# ---------- Suggestions from the bank sync ----------


def query_pending(sub: str) -> list[Tx]:
    return query_prefix(sub, "PENDING#")


def delete_pending(sub: str, pid: str) -> None:
    table().delete_item(Key={"pk": pk(sub), "sk": f"PENDING#{pid}"})


class PendingGone(Exception):
    pass


def get_tx(sub: str, d: str, tx_id: str) -> Tx | None:
    item = table().get_item(Key={"pk": pk(sub), "sk": tx_sk(d, tx_id)}).get("Item")
    return _strip(item) if item else None


def confirm_pending(sub: str, pid: str, tx: Tx) -> None:
    """Delete the suggestion and create the transaction, atomically."""
    client = table().meta.client
    try:
        client.transact_write_items(
            TransactItems=[
                {
                    "Delete": {
                        "TableName": table().name,
                        "Key": {"pk": pk(sub), "sk": f"PENDING#{pid}"},
                        "ConditionExpression": "attribute_exists(pk)",
                    }
                },
                {
                    "Put": {
                        "TableName": table().name,
                        "Item": to_ddb({"pk": pk(sub), "sk": tx_sk(tx["d"], tx["id"]), **tx}),
                    }
                },
            ]
        )
    except client.exceptions.TransactionCanceledException as e:
        # Only the condition means “suggestion no longer exists”; throttling or a conflict may be retried by the app
        reasons = e.response.get("CancellationReasons") or []
        if reasons and reasons[0].get("Code") == "ConditionalCheckFailed":
            raise PendingGone() from e
        raise


def unconfirm_pending(sub: str, pid: str, tx_d: str, pending: Tx) -> None:
    """Undo a confirmation: delete the transaction and restore the suggestion, atomically."""
    client = table().meta.client
    client.transact_write_items(
        TransactItems=[
            {"Delete": {"TableName": table().name, "Key": {"pk": pk(sub), "sk": tx_sk(tx_d, pid)}}},
            {"Put": {"TableName": table().name, "Item": to_ddb({"pk": pk(sub), "sk": f"PENDING#{pid}", **pending})}},
        ]
    )


def set_actual(sub: str, month: str, balance: float, tries: int = 3) -> int:
    """Write the close of a month into the profile, with a version check like the app."""
    for _ in range(tries):
        profile, version = get_profile(sub)
        profile = profile or {}
        profile.setdefault("actual", {})[month] = balance
        try:
            return put_profile(sub, profile, version)
        except VersionConflict:
            continue
    raise VersionConflict()


def query_bal(sub: str, since: str | None = None) -> list[dict]:
    """Daily balances from the bank sync (BAL#<date>)."""
    return query_prefix(sub, "BAL#", since)


def get_sync(sub: str) -> dict | None:
    item = table().get_item(Key={"pk": pk(sub), "sk": "SYNC"}).get("Item")
    return _strip(item) if item else None


def load_context(sub: str) -> tuple[Profile, list[Tx]]:
    """Everything a calculation needs: the decoded profile (never written back) and the transactions."""
    profile, _ = get_profile(sub)
    return stored.decode_profile(profile or {}), query_tx(sub)


def delete_all(sub: str) -> int:
    """Delete all entries of a person. Only for the test person (app API with ALLOW_RESET)."""
    keys, kwargs = [], {"KeyConditionExpression": Key("pk").eq(pk(sub)), "ProjectionExpression": "pk, sk"}
    while True:
        res = table().query(**kwargs)
        keys += res.get("Items", [])
        if "LastEvaluatedKey" not in res:
            break
        kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]
    # One by one instead of BatchWriteItem: the app API may only use DeleteItem (a test person has few entries)
    for k in keys:
        table().delete_item(Key={"pk": k["pk"], "sk": k["sk"]})
    return len(keys)
