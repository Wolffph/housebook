"""The MCP server: OAuth metadata, protocol and read tools."""

import json

from conftest import event, load


def rpc(h, method, params=None, req_id=1):
    msg = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if req_id is not None:
        msg["id"] = req_id
    return h.handler(event("POST /mcp", msg, raw_path="/mcp"), None)


def get(h, path):
    return h.handler({"rawPath": path, "requestContext": {"http": {"method": "GET"}}}, None)


def test_metadata_is_public():
    meta = json.loads(get(load("mcp_server"), "/.well-known/oauth-protected-resource")["body"])
    assert meta["resource"] == "https://mcp.example.de/mcp"
    assert meta["authorization_servers"] == ["https://mcp.example.de"]


def test_authorization_server_metadata():
    h = load("mcp_server")
    for path in ("/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/mcp"):
        r = get(h, path)
        assert r["statusCode"] == 200
        meta = json.loads(r["body"])
        # issuer must match authorization_servers, PKCE must be announced (MCP specification)
        assert meta["issuer"] == "https://mcp.example.de"
        assert meta["code_challenge_methods_supported"] == ["S256"]
        assert meta["authorization_endpoint"] == "https://auth.example.de/oauth2/authorize"
        assert meta["token_endpoint"] == "https://auth.example.de/oauth2/token"
        assert meta["scopes_supported"] == ["housebook/read"]


def test_initialize_and_list(aws):
    h = load("mcp_server")
    init = json.loads(rpc(h, "initialize", {"protocolVersion": "2025-06-18"})["body"])
    assert init["result"]["protocolVersion"] == "2025-06-18"
    assert rpc(h, "notifications/initialized", req_id=None)["statusCode"] == 202
    tools = json.loads(rpc(h, "tools/list")["body"])["result"]["tools"]
    assert {t["name"] for t in tools} == {"month_overview", "balances", "transactions", "plan", "loans", "pots"}
    assert all(t["annotations"]["readOnlyHint"] for t in tools)


def test_call_shows_merchant_but_not_notes(aws):
    params = {"name": "transactions", "arguments": {"month": "2026-11"}}
    r = json.loads(rpc(load("mcp_server"), "tools/call", params)["body"])
    text = r["result"]["content"][0]["text"]
    assert "Pizzeria" in text and "XY" not in text and "DrExample" not in text and "Penny" in text


def test_no_write_tools(aws):
    r = json.loads(rpc(load("mcp_server"), "tools/call", {"name": "put_tx", "arguments": {}})["body"])
    assert r["result"]["isError"] is True


def test_missing_token_gets_401_with_metadata_hint():
    h = load("mcp_server")
    r = h.handler({"rawPath": "/mcp", "body": "{}", "requestContext": {"http": {"method": "POST"}}}, None)
    assert r["statusCode"] == 401 and "resource_metadata" in r["headers"]["www-authenticate"]
