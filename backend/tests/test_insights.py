"""The monthly review written by the model with the read tools."""

import json

import pytest
from conftest import event, load


class FakeBedrock:
    """Asks for one tool call, then answers with a figure from its result."""

    def __init__(self):
        self.calls = 0

    def converse(self, **kw):
        self.calls += 1
        if self.calls == 1:
            use = {"toolUseId": "t1", "name": "month_overview", "input": {"month": "2026-11"}}
            return {
                "stopReason": "tool_use",
                "output": {"message": {"role": "assistant", "content": [{"toolUse": use}]}},
            }
        last = kw["messages"][-1]["content"][0]["toolResult"]["content"][0]["json"]["result"]
        return {
            "stopReason": "end_turn",
            "output": {"message": {"role": "assistant", "content": [{"text": f"Income €{last['income']}"}]}},
        }


@pytest.fixture
def insights(aws, monkeypatch):
    monkeypatch.setenv("MODEL_ID", "eu.test")
    h = load("insights")
    h._bedrock = FakeBedrock()
    return h


def test_no_free_questions(insights):
    r = insights.handler(event("POST /insights", {"question": "How much do I earn?"}), None)
    assert r["statusCode"] == 400


def test_review_uses_tools(insights):
    r = insights.handler(event("POST /insights", {"mode": "review", "month": "2026-10"}), None)
    body = json.loads(r["body"])
    assert r["statusCode"] == 200 and body["answer"] == "Income €3480"
    assert body["reads"] == ["month_overview 2026-11"]
    bad = insights.handler(event("POST /insights", {"mode": "review", "month": "October"}), None)
    assert bad["statusCode"] == 400
