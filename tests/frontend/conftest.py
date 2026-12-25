"""Browser tests: the real app with invented demo data, on a fixed day.

The app is made of ES modules without globals. For the tests, an init script puts every export on `window` as a live
read-only binding, so that `app.js("state.month")` can look inside. Assigning goes through the setters (`setDraft`).

Run them with `make test`, or a single file with `pytest tests/frontend/test_afford.py`.
"""

import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
TODAY = "2026-11-12"
NOW = datetime(2026, 11, 12, 10, 30, tzinfo=ZoneInfo("Europe/Berlin"))
PHONE = {"viewport": {"width": 402, "height": 874}, "device_scale_factor": 2, "is_mobile": True, "has_touch": True}
MODULES = [str(p.relative_to(ROOT / "frontend")) for p in sorted((ROOT / "frontend/js").rglob("*.js"))]
# Makes every export of the app a global, so that the tests can call it by name
EXPOSE_MODULES = f"""addEventListener('DOMContentLoaded', async () => {{
  for (const file of {json.dumps(MODULES)}) {{
    const module = await import(new URL(file, location.origin));
    for (const name of Object.keys(module))
      Object.defineProperty(window, name, {{configurable: true, get: () => module[name]}});
  }}
  window.modulesReady = true;
}});"""
PRESS = """([act, data]) => {
  const button = document.createElement('button');
  Object.assign(button.dataset, {act, ...data});
  document.body.append(button);
  button.click();
  button.remove();
}"""
SWIPE = """([dx, selector]) => {
  const target = document.querySelector(selector), box = target.getBoundingClientRect();
  const x = box.left + box.width / 2, clientY = box.top + Math.min(200, box.height / 2);
  const touch = clientX => new Touch({identifier: 1, target, clientX, clientY});
  const send = (type, touches, changed) =>
    target.dispatchEvent(new TouchEvent(type, {touches, changedTouches: [changed], bubbles: true}));
  send('touchstart', [touch(x)], touch(x));
  send('touchend', [], touch(x + dx));
}"""


@pytest.fixture(scope="session")
def site(tmp_path_factory):
    """A copy of frontend/ with demo data behind a local web server"""
    folder = tmp_path_factory.mktemp("site")
    private = shutil.ignore_patterns("demo.json", "config.json")
    shutil.copytree(ROOT / "frontend", folder, dirs_exist_ok=True, ignore=private)
    shutil.copy(ROOT / "CHANGELOG.md", folder / "changelog.md")  # as in the deployment
    demo = folder / "demo.json"
    command = [sys.executable, str(ROOT / "scripts/demo_data.py"), "--today", TODAY, "--out", str(demo)]
    subprocess.run(command, check=True, capture_output=True)

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(folder)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield {"url": f"http://127.0.0.1:{server.server_address[1]}", "demo": json.loads(demo.read_text())}
    server.shutdown()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH"))
        yield b
        b.close()


def new_page(browser, **context):
    """A page of its own context in which the tests see the app’s modules"""
    page = browser.new_context(locale="en-GB", timezone_id="Europe/Berlin", **(context or PHONE)).new_page()
    page.set_default_timeout(8000)
    page.add_init_script(EXPOSE_MODULES)
    page.clock.set_fixed_time(NOW)
    return page


class App:
    """An open app page with an error log and small helpers"""

    def __init__(self, page):
        self.page, self.errors = page, []
        page.on("pageerror", lambda e: self.errors.append(str(e)))
        page.on("console", self.log)

    def log(self, message):
        if message.type == "error" and "404" not in message.text:
            self.errors.append(message.text)

    def js(self, code, arg=None):
        return self.page.evaluate(code, arg)

    def go(self, route):
        self.js(f"location.hash = '#{route}'")
        self.page.wait_for_timeout(250)

    def act(self, act, **data):
        """Triggers a data-act action, like a tap on the matching button"""
        self.js(PRESS, [act, data])
        self.page.wait_for_timeout(300)

    def swipe(self, dx, selector="#view"):
        self.js(SWIPE, [dx, selector])
        self.page.wait_for_timeout(400)


def open_app(browser, site, **context):
    page = new_page(browser, **context)
    page.goto(site["url"] + "/?demo")
    page.wait_for_function("window.modulesReady")
    page.click("#unlock")
    page.wait_for_timeout(500)
    return App(page)


@pytest.fixture
def app(browser, site):
    a = open_app(browser, site)
    yield a
    assert a.errors == []
    a.page.context.close()
