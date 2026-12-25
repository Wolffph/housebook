#!/usr/bin/env python3
"""Draws the panels in docs/screens/ for the README: a headline and the app below it, in light and dark.

The data is invented and the day is fixed. Needs Playwright (tests/frontend/requirements.txt); run `make screenshots`.
"""

import base64
import functools
import http.server
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/screens"
TODAY = datetime(2026, 11, 12, 10, 30, tzinfo=ZoneInfo("Europe/Berlin"))
PHONE = {"width": 390, "height": 844}
PANEL = {"width": 400, "height": 594}
# File name, headline, colour of the panel, address in the app, button that opens a sheet
SCREENS = [
    ("afford", "Can I afford it,<br>and from when?", "blue", "account", "canAfford"),
    ("account", "Every day ahead,<br>not just today", "aqua", "account", ""),
    ("month", "What is left<br>this month", "butter", "month", ""),
    ("flow", "Where all the<br>money goes", "lilac", "month/flow", ""),
    ("wealth", "Savings and loans<br>in one line", "mint", "wealth", ""),
    ("contracts", "Every fixed cost<br>on its day", "peach", "month/flow", "fixedCosts"),
]
# What to type in a sheet
INPUT = {"canAfford": {"#afford-name": "Sofa", "#afford-amount": "3500"}}
FONT = base64.b64encode((ROOT / "frontend/fonts/geist.woff2").read_bytes()).decode()
STYLE = """
body { margin: 0; }
main { height: 100vh; overflow: hidden; border-radius: 28px; text-align: center; font-family: Geist; }
h1 { margin: 0; padding: 28px 0 22px; font-size: 34px; line-height: 1.1; font-weight: 600; letter-spacing: -0.04em; }
img { width: 316px; border: 8px solid; border-radius: 52px; }
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def draw(browser, url, scheme):
    """Photographs every screen in the given colour scheme and puts it on its panel"""
    app = browser.new_context(
        viewport=PHONE, device_scale_factor=2, color_scheme=scheme, timezone_id="Europe/Berlin", reduced_motion="reduce"
    ).new_page()
    app.context.new_cdp_session(app).send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": 20}})
    app.clock.set_fixed_time(TODAY)
    app.goto(f"{url}/?demo")
    app.click("#unlock")
    frame = "#1d2145" if scheme == "light" else "#05060f"
    panel = browser.new_page(viewport=PANEL, device_scale_factor=2)
    for name, headline, colour, address, sheet in SCREENS:
        app.evaluate(f"location.hash = '#{address}'")
        app.wait_for_timeout(700)
        if sheet:
            app.locator(f"[data-act='{sheet}']").first.click()
            for field, text in INPUT.get(sheet, {}).items():
                app.fill(field, text)
                app.locator(field).blur()
            app.wait_for_timeout(700)
        shot = base64.b64encode(app.screenshot()).decode()
        if sheet:
            app.keyboard.press("Escape")
            app.wait_for_timeout(400)
        background, ink = app.evaluate(
            "names => names.map(n => getComputedStyle(document.documentElement).getPropertyValue(n))",
            [f"--{colour}-1", "--ink"],
        )
        panel.set_content(
            f"<style>@font-face {{ font-family: Geist; src: url(data:font/woff2;base64,{FONT}); font-weight: 100 900 }}"
            f"{STYLE} main {{ background: {background}; color: {ink} }} img {{ border-color: {frame} }}</style>"
            f'<main><h1>{headline}</h1><img src="data:image/png;base64,{shot}"></main>'
        )
        panel.evaluate("document.fonts.ready")
        panel.screenshot(path=OUT / f"{name}-{scheme}.png", omit_background=True)


def main():
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as p:
        site = Path(folder) / "site"
        shutil.copytree(ROOT / "frontend", site, ignore=shutil.ignore_patterns("demo.json", "config.json"))
        demo = [ROOT / "scripts/demo_data.py", "--today", f"{TODAY:%Y-%m-%d}", "--out", site / "demo.json"]
        subprocess.run([sys.executable, *demo], check=True)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH"))
        for scheme in ("light", "dark"):
            draw(browser, f"http://127.0.0.1:{server.server_address[1]}", scheme)
        browser.close()
        server.shutdown()


if __name__ == "__main__":
    main()
