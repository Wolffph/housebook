"""One backend per person: every function checks who is calling."""

import json

import pytest
from conftest import event, load


@pytest.mark.parametrize(
    "fn,route", [("app_api", "GET /state"), ("insights", "POST /insights"), ("bank_link", "GET /bank")]
)
def test_foreign_sub_gets_403(aws, fn, route):
    r = load(fn).handler(event(route, {}, sub="person-2"), None)
    assert r["statusCode"] == 403
    assert "tx" not in json.loads(r["body"])


def test_missing_owner_env_locks_everything(aws, monkeypatch):
    monkeypatch.delenv("OWNER_SUB")
    r = load("app_api").handler(event("GET /state", method="GET"), None)
    assert r["statusCode"] == 403


def test_mcp_rejects_foreign_person(aws):
    h = load("mcp_server")
    ping = event("POST /mcp", {"jsonrpc": "2.0", "id": 1, "method": "ping"}, sub="person-2")
    assert h.handler({**ping, "rawPath": "/mcp"}, None)["statusCode"] == 403
