#!/usr/bin/env python3
"""Draws docs/architecture.svg. Adjust it after changes to the architecture and run `make diagram`."""

from pathlib import Path

WIDTH, HEIGHT = 1240, 880
BLUE, PEACH, MINT = ("#e1e9fe", "#6c89ef"), ("#fee9db", "#e39a63"), ("#d8f6e9", "#4fb592")
LILAC, ROSE, WHITE = ("#f0eafe", "#a78be0"), ("#fee7eb", "#e98da2"), ("#ffffff", "#8b90af")
STYLE = """
  .title{font-size:15px;font-weight:600;fill:#1d2145;text-anchor:middle}
  .sub{font-size:12.5px;fill:#61678a;text-anchor:middle}
  .note{font-size:12px;fill:#61678a;font-style:italic}
  .label{font-size:11px;font-weight:600;fill:#61678a;letter-spacing:1px}
  .region{font-size:14px;font-weight:700;fill:#4057c2}
  .arrow{stroke:#61678a;stroke-width:1.6;fill:none}"""

shapes = []


def box(x, y, w, h, title, lines=(), colors=WHITE):
    fill, stroke = colors
    shapes.append(
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>'
    )
    first = y + h / 2 - len(lines) * 8 + 5
    text(x + w / 2, first, "title", title)
    for i, line in enumerate(lines):
        text(x + w / 2, first + 18 + i * 16, "sub", line)


def frame(x, y, w, h, fill, stroke, dash=""):
    dashed = f' stroke-dasharray="{dash}"' if dash else ""
    look = f'fill="{fill}" stroke="{stroke}" stroke-width="1.4"{dashed}'
    shapes.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="18" {look}/>')


def arrow(x1, y1, x2, y2):
    shapes.append(f'<line x1="{x1:g}" y1="{y1:g}" x2="{x2:g}" y2="{y2:g}" class="arrow" marker-end="url(#head)"/>')


def text(x, y, kind, content, anchor=""):
    anchored = f' text-anchor="{anchor}"' if anchor else ""
    shapes.append(f'<text x="{x:g}" y="{y:g}" class="{kind}"{anchored}>{content}</text>')


def backend(x, title, note, functions, key_note, backup_note, dash=""):
    """One person’s backend: API, functions, table and backup below each other"""
    frame(x, 340, 413, 350, "#fafaff", "#b1bddf", dash)
    text(x + 206.5, 366, "title", title)
    text(x + 206.5, 384, "sub", note)
    box(x + 20, 398, 373, 56, "API Gateway", ["only tokens with this backend’s scope"], BLUE)
    width = (373 - (len(functions) - 1) * 10) / len(functions)
    for i, (name, task) in enumerate(functions):
        left = round(x + 20 + i * (width + 10))
        box(left, 472, round(width), 66, name, [task], PEACH)
        arrow(left + width / 2, 454, left + width / 2, 470)
    arrow(x + 206, 538, x + 206, 556)
    box(x + 20, 558, 373, 60, "DynamoDB + KMS", [key_note], MINT)
    box(x + 20, 630, 373, 48, "AWS Backup", [backup_note], LILAC)


box(50, 40, 380, 76, "iPhone · PWA", ["same address for everyone, Face ID", "last snapshot even offline"])
box(450, 40, 180, 76, "Claude", ["connector, reads only"])
box(946, 40, 264, 76, "GitHub", ["merge into main"])

frame(30, 146, 886, 684, "none", "#6c89ef", "7 5")
text(896, 172, "region", "AWS · eu-central-1", "end")

text(50, 200, "label", "SHARED")
box(50, 210, 230, 80, "CloudFront + S3", ["static app files", "strict CSP, HSTS"], BLUE)
box(300, 210, 230, 80, "Cognito", ["one user pool", "group decides the backend"], BLUE)
box(
    550,
    210,
    346,
    80,
    "Login trigger (Lambda)",
    ["token opens only the own backend", "test person only for the main account"],
    PEACH,
)
arrow(165, 116, 165, 208)
arrow(360, 116, 360, 208)
arrow(490, 116, 490, 208)
arrow(530, 250, 548, 250)

text(50, 330, "label", "ONE BACKEND PER PERSON")
api, insights, bank = ("App API", "reads, writes"), ("Insights", "AI, reads"), ("Bank", "sync, alerts")
backend(
    50,
    "Main account",
    "infra/prod",
    [api, insights, bank, ("MCP", "reads")],
    "own key, 35 days of recovery",
    "monthly, copy in Ireland",
)
backend(
    483,
    "Additional person",
    "infra/person, own Terraform state",
    [api, insights, bank],
    "only this backend can decrypt",
    "own key, copy in Ireland",
    "6 4",
)
arrow(380, 290, 256, 338)
arrow(450, 290, 689, 338)
text(700, 318, "note", "token with this backend’s scope")

text(50, 720, "label", "OPERATIONS")
box(50, 730, 200, 80, "Bedrock", ["AI models in Frankfurt", "no training on data"], ROSE)
box(270, 730, 200, 80, "Alerts", ["backup errors,", "budget from 80 %"], LILAC)
box(490, 730, 190, 80, "CloudWatch Logs", ["30 days"], LILAC)
box(700, 730, 196, 80, "Route 53 + ACM", ["domain, certificates"], LILAC)

box(946, 210, 264, 80, "GitHub Actions", ["test, plan, deploy, smoke test,", "then every person’s backend"])
arrow(1078, 116, 1078, 208)
arrow(946, 250, 918, 250)
text(1078, 312, "note", "OIDC, delete protection per stack", "middle")
box(946, 466, 264, 72, "Enable Banking", ["PSD2, read only", "own application per person"])
arrow(896, 502, 944, 502)
box(946, 558, 264, 72, "Web Push", ["Apple, Google", "no amounts, no merchants"])
arrow(896, 594, 944, 594)
text(1210, 856, "note", "Every part in AWS is created by Terraform.", "end")

svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" width="{WIDTH}" height="{HEIGHT}" \
font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif">
<title>Haushaltsbuch: shared sign-in and address, one backend per person</title>
<defs>
<marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">\
<path d="M0,0 L10,5 L0,10 z" fill="#61678a"/></marker>
<style>{STYLE}
</style>
</defs>
<rect width="{WIDTH}" height="{HEIGHT}" rx="18" fill="#ffffff"/>
{chr(10).join(shapes)}
</svg>
"""

(Path(__file__).resolve().parents[1] / "docs/architecture.svg").write_text(svg)
