import importlib.util
import json
import os
import sys
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "shared"))

from ledger import stored  # noqa: E402

SUB = "11111111-2222-3333-4444-555555555555"
TABLE = "haushaltsbuch-test"

os.environ.update(
    {
        "AWS_DEFAULT_REGION": "eu-central-1",
        "AWS_ACCESS_KEY_ID": "test",
        "AWS_SECRET_ACCESS_KEY": "test",
        "TABLE_NAME": TABLE,
        "PSEUDONYM_KEY": "test-key",
        "RESOURCE_URL": "https://mcp.example.de/mcp",
        "AUTH_DOMAIN": "auth.example.de",
        "SCOPE_READ": "haushalt/read",
        "OWNER_SUB": SUB,
        "SECRET_ARN": "haushaltsbuch-test/enablebanking",
        "APP_URL": "https://haushalt.example.de",
    }
)

# All names and amounts are invented. PROFILE is in the stored format, as it lies in the database.
PROFILE = {
    "cats": [
        {"id": "lm", "name": "Groceries", "icon": "lm", "archived": False},
        {"id": "gk", "name": "Health", "icon": "gk", "archived": False},
    ],
    "plans": {
        "lm": {"stages": [{"from": "2026-09", "a": 320}], "outliers": [{"m": "2026-11", "a": 160, "note": ""}]},
        "gk": {"stages": [{"from": "2026-09", "a": 35}], "outliers": []},
    },
    "posten": [
        {
            "id": "p_gehalt",
            "g": "in",
            "name": "Base salary",
            "plan": {"stages": [{"from": "2026-09", "a": 3480}], "outliers": []},
        },
        {
            "id": "p_wohnen",
            "g": "fix",
            "name": "Housing",
            "plan": {"stages": [{"from": "2026-09", "a": 900}], "outliers": [{"m": "2026-12", "a": 960, "note": ""}]},
        },
        {
            "id": "p_urlaub",
            "g": "save",
            "name": "Holiday reserve",
            "plan": {"stages": [{"from": "2026-09", "a": 250}], "outliers": []},
        },
    ],
    "loans": [
        {
            "id": "l_auto",
            "name": "Car loan",
            "bal": 6000,
            "asOf": "2026-10",
            "rate": 160,
            "til": 130,
            "extras": [{"m": "2027-05", "a": 5100}],
        }
    ],
    "pots": [{"id": "urlaub", "name": "Holiday account", "icon": "case"}],
    "potTx": [{"id": "q1", "pot": "urlaub", "d": "2026-10-28", "a": 200, "n": "Carried over", "k": "import"}],
    "rules": {},
    "actual": {"2026-10": 4000},
}
# The same profile as the calculation sees it
DECODED = stored.decode_profile(PROFILE)

TX = [
    {"id": "x1", "d": "2026-11-02", "a": 30.5, "c": "lm", "n": "Penny", "s": "bank"},
    {"id": "x2", "d": "2026-11-03", "a": 20.25, "c": "gk", "n": "Pharmacy DrExample", "s": "manuell"},
    {"id": "x3", "d": "2026-11-04", "a": 80.0, "c": "lm", "n": "Pizzeria XY", "s": "manuell"},
]


@pytest.fixture
def aws():
    with mock_aws():
        boto3.client("dynamodb").create_table(
            TableName=TABLE,
            BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
            AttributeDefinitions=[
                {"AttributeName": "pk", "AttributeType": "S"},
                {"AttributeName": "sk", "AttributeType": "S"},
            ],
        )
        from ledger import db

        db._table = None
        db.put_profile(SUB, PROFILE, 0)
        for t in TX:
            db.put_tx(SUB, t)
        yield db


def event(route, body=None, path=None, query=None, sub=SUB, raw_path="/", method="POST"):
    return {
        "routeKey": route,
        "rawPath": raw_path,
        "body": json.dumps(body) if body is not None else None,
        "pathParameters": path,
        "queryStringParameters": query,
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": {"sub": sub}}}},
    }


def load(name):
    """Loads functions/<name>/handler.py as its own module (all handlers are called handler.py)."""
    spec = importlib.util.spec_from_file_location(f"{name}_handler", ROOT / "functions" / name / "handler.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
