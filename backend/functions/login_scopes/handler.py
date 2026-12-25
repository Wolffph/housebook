"""Cognito trigger “Pre token generation” (V2): decides which backend a token may open.

Everyone signs in through the same login. The Cognito group decides:
- Group MAIN_GROUP (main account): the token stays as it is. It opens the backend in the main stack and the Claude
  access. If a test person is set up (TEST, can only be switched in the code of the main stack), their scopes are
  added along with the claim hb_test_api: this way the main account tests a second backend without a second email
  address. The test person belongs to the main account; real people are not affected.
- Tokens that request no app scopes (for example for the Claude access) stay unchanged for the main account, as
  before the trigger. Other people get no data scopes there either; their token does not open the Claude access, and
  its Lambda also checks the person.

Every decision is in the function’s log (without name or email), so that refusals can be traced.
- Group t-<name>: the general scopes and the Claude scope are removed; only the scopes of their own backend
  (haushalt-t-<name>/read, /write) are added. The claim hb_api tells the app which API to call.
- No group or several: all data scopes are removed. The token then opens nothing (better locked than open).

The API of each backend checks the scopes, the Lambda behind it also checks the person (ledger.access).

Group names (haupt, t-<name>) and scopes (haushalt…) keep their names because renaming would replace live resources.
"""

import json
import os
import re

NAME = re.compile(r"^[a-z][a-z0-9]{1,15}$")


def tenant_scopes(name: str) -> list[str]:
    return [f"haushalt-t-{name}/read", f"haushalt-t-{name}/write"]


def decide(groups: list[str], tenants: dict, main_group: str, base_scopes: list[str]):
    """Returns (scopes_add, scopes_suppress, claims); None means: token unchanged."""
    mine = [g[2:] for g in groups if g.startswith("t-")]
    if main_group in groups and not mine:
        return None
    if len(mine) == 1 and main_group not in groups and mine[0] in tenants and NAME.match(mine[0]):
        t = mine[0]
        return tenant_scopes(t), base_scopes, {"hb_api": tenants[t], "hb_tenant": t}
    return [], base_scopes, {}


def access_for_test_person(groups: list[str], main_group: str, test: dict, scopes=(), mcp_scope=""):
    """Extra for the main account in the app: scopes and claims of the test person, otherwise None."""
    name, api = (test or {}).get("name", ""), (test or {}).get("api", "")
    if mcp_scope and mcp_scope in (scopes or []):
        return None
    if main_group not in groups or any(g.startswith("t-") for g in groups) or not NAME.match(name) or not api:
        return None
    return tenant_scopes(name), {"hb_test": name, "hb_test_api": api}


def log(event, groups, scopes, action):
    print(
        json.dumps(
            {
                "msg": "login_scopes",
                "trigger": event.get("triggerSource"),
                "client": (event.get("callerContext") or {}).get("clientId"),
                "groups": groups,
                "scopes": scopes,
                "action": action,
            }
        )
    )


def handler(event, context):
    req = event.get("request") or {}
    groups = (req.get("groupConfiguration") or {}).get("groupsToOverride") or []
    scopes = req.get("scopes") or []
    tenants = json.loads(os.environ.get("TENANTS") or "{}")
    base = os.environ.get("BASE_SCOPES", "").split()
    main = os.environ.get("MAIN_GROUP", "haupt")
    app_scope = os.environ.get("APP_SCOPE", "haushalt/read")
    # No app token and no other person: leave unchanged (Claude access of the main account)
    if app_scope not in scopes and not any(g.startswith("t-") for g in groups):
        log(event, groups, scopes, "unchanged")
        return event
    out = decide(groups, tenants, main, base)
    log(event, groups, scopes, "main" if out is None else ("person" if out[0] else "locked"))
    if out is None:
        extra = access_for_test_person(
            groups, main, json.loads(os.environ.get("TEST") or "{}"), scopes, os.environ.get("MCP_SCOPE", "")
        )
        if extra:
            event.setdefault("response", {})["claimsAndScopeOverrideDetails"] = {
                "accessTokenGeneration": {"scopesToAdd": extra[0], "claimsToAddOrOverride": extra[1]}
            }
        return event
    add, suppress, claims = out
    access = {"scopesToAdd": add, "scopesToSuppress": suppress}
    if claims:
        access["claimsToAddOrOverride"] = claims
    details = {"accessTokenGeneration": access}
    if claims:
        details["idTokenGeneration"] = {"claimsToAddOrOverride": claims}
    event.setdefault("response", {})["claimsAndScopeOverrideDetails"] = details
    return event
