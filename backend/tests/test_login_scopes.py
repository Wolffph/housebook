"""The login trigger: which backend may a token open?"""

import json

import pytest
from conftest import load

MCP_SCOPE = "https://mcp.example.de/mcp/read"
BASE_SCOPES = f"housebook/read housebook/write {MCP_SCOPE}"
USER2_API = "https://api-user2.housebook.example.de"
TEST_PERSON = {"name": "test", "api": "https://api-test.housebook.example.de"}


@pytest.fixture(autouse=True)
def tenants(monkeypatch):
    monkeypatch.setenv("TENANTS", json.dumps({"user2": USER2_API}))
    monkeypatch.setenv("BASE_SCOPES", BASE_SCOPES)
    monkeypatch.setenv("MAIN_GROUP", "haupt")


def request(groups, *scopes):
    return {"request": {"scopes": list(scopes), "groupConfiguration": {"groupsToOverride": groups}}, "response": {}}


def overrides(ev):
    return load("login_scopes").handler(ev, None)["response"].get("claimsAndScopeOverrideDetails")


def app_login(groups):
    return overrides(request(groups, "openid", "housebook/read", "housebook/write"))


def test_main_account_token_unchanged():
    assert app_login(["haupt"]) is None


def test_tenant_token_only_opens_own_backend():
    d = app_login(["t-user2"])["accessTokenGeneration"]
    assert d["scopesToAdd"] == ["housebook-t-user2/read", "housebook-t-user2/write"]
    assert "housebook/read" in d["scopesToSuppress"] and MCP_SCOPE in d["scopesToSuppress"]
    assert d["claimsToAddOrOverride"]["hb_api"] == USER2_API


@pytest.mark.parametrize("groups", [[], ["t-unknown"], ["haupt", "t-user2"], ["t-user2", "t-user3"]])
def test_unclear_groups_open_nothing(groups):
    d = app_login(groups)["accessTokenGeneration"]
    assert d["scopesToAdd"] == [] and "housebook/write" in d["scopesToSuppress"] and "claimsToAddOrOverride" not in d


def test_main_account_gets_test_person(monkeypatch):
    monkeypatch.setenv("TEST", json.dumps(TEST_PERSON))
    d = app_login(["haupt"])["accessTokenGeneration"]
    assert d["scopesToAdd"] == ["housebook-t-test/read", "housebook-t-test/write"] and "scopesToSuppress" not in d
    assert d["claimsToAddOrOverride"] == {"hb_test": "test", "hb_test_api": TEST_PERSON["api"]}


def test_test_person_off(monkeypatch):
    monkeypatch.setenv("TEST", "")
    assert app_login(["haupt"]) is None


def test_test_person_is_not_for_other_people(monkeypatch):
    monkeypatch.setenv("TEST", json.dumps(TEST_PERSON))
    d = app_login(["t-user2"])["accessTokenGeneration"]
    assert "housebook-t-test/read" not in d["scopesToAdd"] and "hb_test_api" not in d["claimsToAddOrOverride"]


def test_claude_token_stays_untouched(monkeypatch):
    """Sign-in of the Claude access: no extra for the test person, the token is as without the trigger."""
    monkeypatch.setenv("MCP_SCOPE", MCP_SCOPE)
    monkeypatch.setenv("TEST", json.dumps(TEST_PERSON))
    monkeypatch.setenv("TENANTS", "{}")
    assert overrides(request(["haupt"], "openid", MCP_SCOPE)) is None
    assert app_login(["haupt"])


@pytest.mark.parametrize("groups", [["haupt"], [], None])
def test_non_app_token_of_main_account_untouched(monkeypatch, groups):
    """Claude access: without app scopes the token stays unchanged, even if groups are missing."""
    monkeypatch.setenv("TEST", json.dumps(TEST_PERSON))
    assert overrides(request(groups, "openid", MCP_SCOPE)) is None


def test_person_without_app_scopes_still_locked():
    d = overrides(request(["t-user2"], MCP_SCOPE))["accessTokenGeneration"]
    assert MCP_SCOPE in d["scopesToSuppress"]
