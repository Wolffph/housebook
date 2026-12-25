"""Hides private values from the workflow logs: prints an `::add-mask::` command for each of them.

Reads TFVARS and BACKEND_HCL from the environment. Masked are every quoted value, every map key inside TFVARS and
the addresses of the app built from zone_name and app_subdomain.
"""

import os
import re

TOKEN = re.compile(
    r'(?P<skip>#[^\n]*|//[^\n]*|/\*.*?\*/)|"(?P<string>(?:[^"\\\n]|\\.)*)"|(?P<word>[A-Za-z0-9_.-]+)|(?P<char>\S)',
    re.DOTALL,
)
REGION = re.compile(r"[a-z]{2}(-gov)?-[a-z]+-\d")
NUMBER = re.compile(r"-?\d+(\.\d+)?")


def parse(hcl):
    """Returns (quoted values and map keys, string settings at the top level)"""
    tokens = [(m.lastgroup, m.group(m.lastgroup)) for m in TOKEN.finditer(hcl) if m.lastgroup != "skip"]
    found, settings, depth = [], {}, 0
    for i, (kind, text) in enumerate(tokens):
        if kind == "char":
            depth += {"{": 1, "}": -1}.get(text, 0)
            continue
        if kind == "string":
            text = re.sub(r'\\(["\\])', r"\1", text)
            found.append(text)
            if depth == 0 and i >= 2 and tokens[i - 1][1] == "=":
                settings[tokens[i - 2][1]] = text
        elif depth and i + 1 < len(tokens) and tokens[i + 1][1] in ("=", ":"):
            found.append(text)
    return found, settings


def private_values(tfvars, backend_hcl):
    found, settings = parse(tfvars)
    names = [v for v in found if re.fullmatch(r"[a-z][a-z0-9]{1,15}", v)]
    zone = settings.get("zone_name")
    if zone:
        app = f"{settings.get('app_subdomain', 'housebook')}.{zone}"
        hosts = [app, f"auth.{app}", f"api.{app}", f"mcp.{app}"] + [f"api-{n}.{app}" for n in names]
        found += hosts + [f"https://{h}" for h in hosts]
    found += parse(backend_hcl)[0]
    return [
        v
        for v in dict.fromkeys(found)
        if (len(v) >= 4 or v in names)
        and v not in ("true", "false")
        and not NUMBER.fullmatch(v)
        and not REGION.fullmatch(v)
    ]


def command(value):
    return "::add-mask::" + value.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


if __name__ == "__main__":
    for value in private_values(os.environ.get("TFVARS", ""), os.environ.get("BACKEND_HCL", "")):
        print(command(value), flush=True)
