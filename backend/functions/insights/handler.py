"""AI features of the PWA via Amazon Bedrock.

POST /insights  write the monthly review (mode "review"), with the same read tools as the MCP server.
The app no longer answers free-form questions. Model: MODEL_ID, default Qwen3 in Frankfurt.
"""

import json
import os
import re

import boto3
from ledger import access, db, model, tools

MAX_ROUNDS = 5
MONTH = re.compile(r"^\d{4}-\d{2}$")
MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
]
_bedrock = None


def bedrock():
    global _bedrock
    if _bedrock is None:
        _bedrock = boto3.client("bedrock-runtime")
    return _bedrock


def resp(status, body):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body, ensure_ascii=False),
    }


BASE = (
    "You are analysing a private household budget. Today is {t}. Cash-flow method: income minus fixed costs "
    "minus savings minus variable spending gives the buffer. You only have read access via the tools and can "
    "change nothing. You see merchant names but no notes; sensitive categories are only available as totals. "
    "Get figures via the tools, do not guess anything. Answer in English. "
)


def review_prompt(month):
    name = f"{MONTHS[int(month[5:]) - 1]} {month[:4]}"
    return BASE.format(t=model.today()) + (
        f"Write a review of {name}, at most 130 words. First line: a statement saying whether the month "
        "was on plan, with the most important figure. Then 3 to 4 bullet points: variable spending against plan, "
        "the largest deviation of a category, notable transactions or merchants, and one concrete tip for next month. "
        "Compare with the previous month if it helps. Do not ask questions back."
    ), f"Review of {name} ({month})"


def run_tools(system, question, profile, tx, pending=()):
    tool_config = {
        "tools": [
            {"toolSpec": {"name": t["name"], "description": t["description"], "inputSchema": {"json": t["schema"]}}}
            for t in tools.TOOLS
        ]
    }
    messages = [{"role": "user", "content": [{"text": question}]}]
    reads = []
    for _ in range(MAX_ROUNDS):
        out = bedrock().converse(
            modelId=os.environ["MODEL_ID"],
            system=[{"text": system}],
            messages=messages,
            toolConfig=tool_config,
            inferenceConfig={"maxTokens": 700},
        )
        msg = out["output"]["message"]
        messages.append(msg)
        if out.get("stopReason") != "tool_use":
            return "\n".join(b["text"] for b in msg["content"] if "text" in b).strip(), reads
        results = []
        for block in msg["content"]:
            use = block.get("toolUse")
            if not use:
                continue
            month = use.get("input", {}).get("month")
            reads.append(use["name"] + (f" {month}" if month else ""))
            try:
                data = tools.run(use["name"], use.get("input") or {}, profile, tx, list(pending))
                results.append({"toolResult": {"toolUseId": use["toolUseId"], "content": [{"json": {"result": data}}]}})
            except tools.ToolError as e:
                results.append(
                    {"toolResult": {"toolUseId": use["toolUseId"], "content": [{"text": str(e)}], "status": "error"}}
                )
        messages.append({"role": "user", "content": results})
    return "The review needed too many steps. Please try again.", reads


def handler(event, context):
    try:
        sub = access.caller(event)
    except access.ForeignRequest as e:
        return resp(403, {"error": str(e)})
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return resp(400, {"error": "invalid JSON"})
    profile, tx = db.load_context(sub)

    if body.get("mode") != "review":
        return resp(400, {"error": "only mode review"})
    month = str(body.get("month", ""))
    if not MONTH.match(month):
        return resp(400, {"error": "month must be YYYY-MM"})
    system, question = review_prompt(month)
    answer, reads = run_tools(system, question, profile, tx, db.query_pending(sub))
    return resp(200, {"answer": answer, "reads": reads})
