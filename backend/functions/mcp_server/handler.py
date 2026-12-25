"""Remote MCP server (Streamable HTTP, stateless) for Claude and Claude Code. Read tools only.

API Gateway checks the Cognito token (read scope of the MCP resource server) before this function runs. The IAM role
of this function may only read DynamoDB.

OAuth metadata: Cognito only publishes /.well-known/openid-configuration, without code_challenge_methods_supported
and without custom scopes. MCP clients then abort. So this server names itself as authorization server and describes
Cognito’s endpoints there. Sign-in, passkey and tokens stay entirely with Cognito.
"""

import json
import os
from urllib.parse import urlsplit

from ledger import access, db, tools

SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26"]
INSTRUCTIONS = (
    "Private household budget, read access only. Cash-flow method: income minus fixed costs minus savings minus "
    "variable spending gives the buffer. Merchant names are visible, notes are not, sensitive "
    "categories are only available as monthly totals. Amounts in euros. "
    "Answer in English; category names are user data and may be German."
)


def http(status, body=None, headers=None):
    h = {"content-type": "application/json"}
    h.update(headers or {})
    return {
        "statusCode": status,
        "headers": h,
        "body": json.dumps(body, ensure_ascii=False) if body is not None else "",
    }


def origin():
    u = urlsplit(os.environ["RESOURCE_URL"])
    return f"{u.scheme}://{u.netloc}"


def scope_read():
    return os.environ.get("SCOPE_READ", "haushalt/read")


def protected_resource_metadata():
    return {
        "resource": os.environ["RESOURCE_URL"],
        "authorization_servers": [origin()],
        "scopes_supported": [scope_read()],
        "bearer_methods_supported": ["header"],
    }


def authorization_server_metadata():
    """RFC 8414, points to the endpoints of the Cognito domain."""
    auth = f"https://{os.environ['AUTH_DOMAIN']}"
    return {
        "issuer": origin(),
        "authorization_endpoint": f"{auth}/oauth2/authorize",
        "token_endpoint": f"{auth}/oauth2/token",
        "revocation_endpoint": f"{auth}/oauth2/revoke",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],
        "scopes_supported": [scope_read()],
    }


def rpc_result(req_id, result):
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def rpc_error(req_id, code, message):
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def handle(msg, sub, cache):
    method, req_id, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if req_id is None:  # Notification, e.g. notifications/initialized
        return None
    if method == "initialize":
        asked = params.get("protocolVersion")
        return rpc_result(
            req_id,
            {
                "protocolVersion": asked if asked in SUPPORTED else SUPPORTED[0],
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "haushaltsbuch", "version": "1.0.0"},
                "instructions": INSTRUCTIONS,
            },
        )
    if method == "ping":
        return rpc_result(req_id, {})
    if method == "tools/list":
        return rpc_result(
            req_id,
            {
                "tools": [
                    {
                        "name": t["name"],
                        "description": t["description"],
                        "inputSchema": t["schema"],
                        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
                    }
                    for t in tools.TOOLS
                ]
            },
        )
    if method == "tools/call":
        if "ctx" not in cache:
            cache["ctx"] = (*db.load_context(sub), db.query_pending(sub))
        profile, tx, pending = cache["ctx"]
        try:
            result = tools.run(params.get("name", ""), params.get("arguments") or {}, profile, tx, pending)
        except tools.ToolError as e:
            return rpc_result(req_id, {"content": [{"type": "text", "text": str(e)}], "isError": True})
        return rpc_result(
            req_id, {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}], "isError": False}
        )
    return rpc_error(req_id, -32601, f"Method not supported: {method}")


def handler(event, context):
    path = event.get("rawPath", "")
    method = event.get("requestContext", {}).get("http", {}).get("method", "")
    if path.startswith("/.well-known/oauth-protected-resource"):
        return http(200, protected_resource_metadata())
    if path.startswith("/.well-known/oauth-authorization-server"):
        return http(200, authorization_server_metadata())
    if method != "POST":
        return http(405, {"error": "POST only"}, {"allow": "POST"})
    try:
        sub = access.caller(event)
    except access.ForeignRequest as e:
        print(json.dumps({"level": "warn", "msg": "rejected", "reason": str(e)}))
        if str(e) == "wrong backend":  # signed in, but not the person of this household budget
            return http(403, {"error": "forbidden"})
        meta = os.environ["RESOURCE_URL"].rsplit("/", 1)[0] + "/.well-known/oauth-protected-resource"
        return http(401, {"error": "unauthorized"}, {"www-authenticate": f'Bearer resource_metadata="{meta}"'})
    try:
        payload = json.loads(event.get("body") or "")
    except json.JSONDecodeError:
        return http(400, rpc_error(None, -32700, "Parse error"))

    cache = {}
    if isinstance(payload, list):
        out = [r for r in (handle(m, sub, cache) for m in payload) if r is not None]
        return http(200, out) if out else http(202)
    out = handle(payload, sub, cache)
    return http(200, out) if out is not None else http(202)
