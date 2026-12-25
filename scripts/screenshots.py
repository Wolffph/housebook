#!/usr/bin/env python3
"""Draws docs/screens-light.png and docs/screens-dark.png for the README from invented demo data on a fixed day.

Needs Playwright (tests/frontend/requirements.txt); run it with `make screenshots`.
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
TODAY = datetime(2026, 11, 12, 10, 30, tzinfo=ZoneInfo("Europe/Berlin"))
SCREENS = [("account", ""), ("account", "canAfford"), ("month", ""), ("wealth", "")]
PHONE = {"width": 390, "height": 844}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def take(browser, url, scheme):
    """One PNG per screen in the given colour scheme"""
    page = browser.new_context(
        viewport=PHONE, device_scale_factor=2, color_scheme=scheme, timezone_id="Europe/Berlin", reduced_motion="reduce"
    ).new_page()
    page.clock.set_fixed_time(TODAY)
    page.goto(f"{url}/?demo")
    page.click("#unlock")
    for route, sheet in SCREENS:
        page.evaluate(f"location.hash = '#{route}'")
        page.wait_for_timeout(700)
        if sheet:
            page.click(f"[data-act='{sheet}']")
            page.wait_for_timeout(700)
        yield page.screenshot()
        if sheet:
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)


def compose(browser, shots, scheme):
    """All screens next to each other as phones"""
    background, border = ("#f0f4fe", "#d5d8e8") if scheme == "light" else ("#0d1017", "#3b4060")
    images = "".join(f'<img src="data:image/png;base64,{base64.b64encode(s).decode()}">' for s in shots)
    page = browser.new_page(viewport={"width": 1480, "height": 760}, device_scale_factor=1.5)
    page.set_content(
        f"<style>body{{margin:0;height:760px;display:flex;gap:32px;align-items:center;justify-content:center;"
        f"background:{background}}}img{{width:318px;border-radius:40px;border:7px solid {border}}}</style>{images}"
    )
    return page.screenshot()


def main():
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as p:
        site = Path(folder) / "site"
        shutil.copytree(ROOT / "frontend", site, ignore=shutil.ignore_patterns("demo.json", "config.json"))
        demo = [
            sys.executable,
            ROOT / "scripts/demo_data.py",
            "--today",
            f"{TODAY:%Y-%m-%d}",
            "--out",
            site / "demo.json",
        ]
        subprocess.run(demo, check=True)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH"))
        for scheme in ("light", "dark"):
            shots = take(browser, f"http://127.0.0.1:{server.server_address[1]}", scheme)
            (ROOT / f"docs/screens-{scheme}.png").write_bytes(compose(browser, list(shots), scheme))
        browser.close()
        server.shutdown()


if __name__ == "__main__":
    main()
