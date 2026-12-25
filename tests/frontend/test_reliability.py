"""Reliable on a bad or missing network: instant start, outbox queue, sign-in, service worker.

The app runs in live mode against a faked API and a faked token server, everything invented.
“Offline” here means: the faked servers don't answer (page.route aborts the request).
"""

import base64
import copy
import functools
import http.server
import json
import re
import shutil
import threading
from datetime import timedelta

import pytest
from conftest import EXPOSE_MODULES, MODULES, NOW, PHONE, ROOT
from playwright.sync_api import Error

API, AUTH = "https://api.haushalt.test", "https://auth.haushalt.test"
VERSION = re.search(r"const VERSION = '([^']+)'", (ROOT / "frontend/js/core/version.js").read_text()).group(1)
CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"}


def jwt(sub):
    payload = base64.urlsafe_b64encode(json.dumps({"sub": sub}).encode()).decode().rstrip("=")
    return f"x.{payload}.y"


class Server:
    """Faked app API including Cognito. Remembers every call."""

    def __init__(self, demo):
        self.profile = copy.deepcopy(demo["profile"])
        self.version = 3
        self.tx = {t["id"]: copy.deepcopy(t) for t in demo["tx"]}
        self.pending = {
            p["id"]: p
            for p in [
                {
                    "id": "sug1",
                    "d": "2026-11-10",
                    "a": 12.3,
                    "c": "lm",
                    "n": "Test Shop One",
                    "s": "bank",
                    "k": "var",
                    "src": "ki",
                },
                {
                    "id": "sug2",
                    "d": "2026-11-11",
                    "a": 45.6,
                    "c": "rc",
                    "n": "Test Diner Two",
                    "s": "bank",
                    "k": "var",
                    "src": "ki",
                },
            ]
        }
        self.sync, self.bal = copy.deepcopy(demo.get("sync")), copy.deepcopy(demo.get("bal", []))
        self.online, self.holding, self.held, self.held_tokens = True, False, [], []
        self.calls, self.token_status, self.token_calls, self.sub = [], 200, 0, "person-a"
        self.failures, self.lose, self.empty = {}, set(), False

    def state(self):
        empty = self.empty
        return {
            "profile": None if empty else self.profile,
            "version": 0 if empty else self.version,
            "schema": 5,
            "tx": [] if empty else list(self.tx.values()),
            "pending": [] if empty else list(self.pending.values()),
            "sync": self.sync,
            "bal": self.bal,
        }

    def reply(self, route, status, body=None):
        route.fulfill(
            status=status, headers=CORS, content_type="application/json", body="" if body is None else json.dumps(body)
        )

    def api(self, route):
        req = route.request
        if req.method == "OPTIONS":
            return self.reply(route, 204)
        if not self.online:
            return route.abort("internetdisconnected")
        if self.holding:
            return self.held.append(route)
        self.serve(route)

    def release(self):
        self.holding = False
        held, self.held = self.held, []
        for r in held:
            self.serve(r)

    def serve(self, route):
        req = route.request
        path = req.url[len(API) :].split("?")[0]
        body = json.loads(req.post_data) if req.post_data else None
        name = f"{req.method} {path}"
        self.calls.append((name, body))
        if self.failures.get(name):
            return self.reply(route, self.failures[name].pop(0), {"error": "no"})
        status, out = self.handle(req.method, path, body)
        if name in self.lose:  # it arrived, but the answer gets lost
            self.lose.discard(name)
            return route.abort("connectionreset")
        self.reply(route, status, out)

    def handle(self, method, path, body):
        parts = path.strip("/").split("/")
        if path == "/state":
            return 200, self.state()
        if path == "/profile":
            if body["version"] != self.version and not self.empty:
                return 409, {"error": "The profile has changed in the meantime"}
            self.profile, self.version, self.empty = body["profile"], body["version"] + 1, False
            return 200, {"version": self.version}
        if parts[0] == "tx" and method == "PUT":
            tx = {k: v for k, v in body.items() if k != "prev_d"}
            self.tx[parts[1]] = tx
            return 200, tx
        if parts[0] == "tx":
            self.tx.pop(parts[1], None)
            return 204, None
        if parts[0] == "pending" and parts[2] == "confirm":
            if parts[1] not in self.pending:
                if body["id"] in self.tx:
                    return 200, self.tx[body["id"]]
                return 404, {"error": "The suggestion no longer exists"}
            del self.pending[parts[1]]
            self.tx[body["id"]] = body
            return 200, body
        if parts[0] == "pending" and parts[2] == "undo":
            self.tx.pop(parts[1], None)
            self.pending[parts[1]] = {**body["pending"], "id": parts[1]}
            return 200, self.pending[parts[1]]
        if path == "/reset":
            self.empty, self.tx, self.pending = True, {}, {}
            return 200, {}
        return 404, {"error": "unknown"}

    def token(self, route):
        if route.request.method == "OPTIONS":
            return self.reply(route, 204)
        if not self.online:
            return route.abort("internetdisconnected")
        self.token_calls += 1
        if self.holding:
            return self.held_tokens.append(route)
        if self.token_status != 200:
            return self.reply(route, self.token_status, {"error": "invalid_grant"})
        self.reply(route, 200, {"access_token": jwt(self.sub), "refresh_token": "r2", "expires_in": 3600})

    def writes(self):
        return [n for n, _ in self.calls if not n.startswith("GET")]

    def loads(self):
        return sum(1 for n, _ in self.calls if n == "GET /state")


class Live:
    """The app in live mode in its own browser context"""

    def __init__(self, browser, site, server=None, url=None, sw="block", signed_in=True, locked=False):
        self.server = server or Server(site["demo"])
        self.url = url or site["url"]
        self.ctx = browser.new_context(locale="en-GB", timezone_id="Europe/Berlin", service_workers=sw, **PHONE)
        cfg = {"appUrl": self.url, "apiUrl": API, "authDomain": AUTH[8:], "clientId": "test", "scopes": "openid"}
        self.has_config = True
        self.ctx.route(
            "**/config.json",
            lambda r: (
                r.fulfill(content_type="application/json", body=json.dumps(cfg))
                if self.server.online and self.has_config
                else r.abort("internetdisconnected")
            ),
        )
        self.ctx.route(f"{API}/**", self.server.api)
        self.ctx.route(f"{AUTH}/**", self.server.token)
        start = ""
        if signed_in:
            start += (
                f"localStorage.setItem('hb.tokens', JSON.stringify({{access_token: '{jwt('person-a')}',"
                " refresh_token: 'r1', expires_at: Date.now() + 3600e3, email: 'test@example.org'}));"
            )
        if locked:
            start += "localStorage.setItem('hb.lock', JSON.stringify({id: 'YWJj', at: 1}));"
        # not on the sign-in domain: there are no app modules to import there
        self.ctx.add_init_script(f"if (location.origin !== '{AUTH}') {EXPOSE_MODULES}")
        self.ctx.add_init_script(
            "if (!localStorage.getItem('t.init')){ localStorage.setItem('t.init', '1'); "
            f"localStorage.setItem('hb.seen', '{VERSION}'); {start} }}"
            "if (navigator.credentials) navigator.credentials.get = () => "
            "new Promise(ok => { window.__unlock = () => ok({}); });"
        )
        self.page = self.ctx.new_page()
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.clock.install(time=NOW)

    def js(self, code, arg=None):
        return self.page.evaluate(code, arg)

    def open(self, suffix=""):
        self.page.goto(self.url + "/" + suffix)
        return self

    def reload(self):
        self.page.reload()
        return self

    def wait(self, code, timeout=5000):
        self.page.wait_for_function(code, timeout=timeout)
        return self

    def pause(self, ms=300):
        self.page.wait_for_timeout(ms)
        return self

    def until(self, arrived, ms=5000):
        """Waits until something has reached the server. A fixed pause isn't always enough on a busy machine."""
        for _ in range(ms // 50):
            if arrived():
                break
            self.page.wait_for_timeout(50)
        return self

    def ready(self):
        """The data is drawn and nothing is waiting any more"""
        self.wait("() => window.modulesReady && state && !document.querySelector('#lock:not(.gone)')")
        return self.pause(600)

    def start(self, suffix=""):
        return self.open(suffix).ready()

    def visibility(self, value):
        self.js(
            """how => { Object.defineProperty(document, 'visibilityState', {value: how, configurable: true});
            Object.defineProperty(document, 'hidden', {value: how === 'hidden', configurable: true});
            document.dispatchEvent(new Event('visibilitychange')); }""",
            value,
        )

    def come_back(self, seconds=30):
        self.visibility("hidden")
        self.page.clock.fast_forward(seconds * 1000)
        self.visibility("visible")
        return self.pause(500)

    def go_offline(self):
        self.server.online = False
        self.js("""Object.defineProperty(navigator, 'onLine', {value: false, configurable: true});
            dispatchEvent(new Event('offline'))""")

    def go_online(self):
        self.server.online = True
        self.js("""Object.defineProperty(navigator, 'onLine', {value: true, configurable: true});
            dispatchEvent(new Event('online'))""")
        return self.pause(600)

    def notice(self):
        el = self.page.locator("#network")
        return el.inner_text() if el.count() and el.is_visible() else ""

    def book(self, tx_id="new1", name="Test transaction"):
        self.js(
            """([id, n]) => { const t = {id, d: '2026-11-12', a: 7.5, c: 'lm', n, s: 'manuell'};
            state.tx.push(t); Store.putTx(t); rerender(); }""",
            [tx_id, name],
        )

    def set_reserve(self, value):
        self.js("v => { state.reserve = v; Store.saveProfile(); }", value)

    def expire_token(self):
        self.js("""const t = JSON.parse(localStorage.getItem('hb.tokens')); t.expires_at = 0;
            localStorage.setItem('hb.tokens', JSON.stringify(t))""")

    def close(self):
        assert self.errors == []
        self.ctx.close()


@pytest.fixture
def live(browser, site):
    opened = []

    def make(**kw):
        a = Live(browser, site, **kw)
        opened.append(a)
        return a

    yield make
    for a in opened:
        a.close()


SHOWN = """() => window.modulesReady && document.querySelector('#view').innerText.includes('€')
    && !document.querySelector('#lock:not(.gone)')"""
SIGN_IN_BUTTON = "() => document.querySelector('#lock:not(.gone) #unlock span')?.textContent === 'Sign in'"
RETRY_BUTTON = "() => document.querySelector('#unlock span')?.textContent === 'Try again'"
TOMORROW = NOW + timedelta(days=1)
NEW_DAY = "() => !window.__old && window.modulesReady && TODAY === '2026-11-13' && state"


# ---------- There at once ----------


def test_the_saved_snapshot_shows_without_a_network_answer(live):
    a = live().start()
    s = a.server
    s.holding = True
    a.reload().wait(SHOWN, 3000)
    assert a.until(lambda: s.held) and s.held, "the new data is fetched in the background"
    s.release()


def test_an_expired_token_does_not_delay_the_start(live):
    a = live().start()
    s = a.server
    a.expire_token()
    s.holding = True
    a.reload().wait(SHOWN, 3000)
    s.holding = False
    for r in s.held_tokens:
        s.token(r)


def test_unchanged_data_does_not_redraw(live):
    a = live().start("#month")
    s = a.server
    s.holding = True
    a.reload().ready()
    a.js("document.querySelector('#view').firstElementChild.dataset.tickMark = '1'")
    s.release()
    a.pause(800)
    assert a.js("document.querySelector('#view').firstElementChild.dataset.tickMark") == "1"


def test_new_data_keeps_the_view(live):
    a = live().start("#month")
    s = a.server
    s.holding = True
    a.reload().ready()
    a.js("state.month = '2026-10'; rerender(); document.scrollingElement.scrollTop = 200")
    y = a.js("document.scrollingElement.scrollTop")
    s.tx["bank9"] = {"id": "bank9", "d": "2026-10-31", "a": 9.9, "c": "lm", "n": "Fresh from the server", "s": "bank"}
    s.release()
    a.wait("() => state.tx.some(t => t.id === 'bank9')")
    assert a.js("[state.route, state.month]") == ["month", "2026-10"]
    assert "Fresh from the server" in a.page.locator("#view").inner_text()
    assert y > 0 and a.js("document.scrollingElement.scrollTop") == y


# ---------- Offline ----------


def test_offline_shows_the_snapshot_and_a_notice(live):
    a = live().start()
    assert a.notice() == "" and a.js("offlineNotice()") == ""
    a.server.online = False
    a.reload().ready()
    assert a.notice() == "Offline, snapshot from 10:30"
    a.js("location.hash = '#month/flow'")
    a.pause()
    assert a.notice() == "Offline, snapshot from 10:30"
    assert a.js("document.getElementById('network').getAttribute('role')") == "status"
    assert not a.js("document.getElementById('view').contains(document.getElementById('network'))")
    a.book()
    a.set_reserve(4100)
    a.pause()
    assert a.notice() == "Offline, snapshot from 10:30. 2 changes will be sent once you’re back online"
    a.go_online()
    a.wait("() => document.getElementById('network').hidden")


def test_offline_with_a_snapshot_from_another_day(live):
    a = live().start()
    a.server.online = False
    a.page.clock.set_system_time(TOMORROW)
    a.reload().ready()
    assert a.notice() == "Offline, snapshot from 12 Nov, 10:30"
    a.book()
    a.pause()
    assert "1 change will be sent once you’re back online" in a.notice()


def test_offline_without_a_snapshot(live):
    a = live()
    a.ctx.route(f"{API}/**", lambda r: r.abort("internetdisconnected"))
    a.open().wait(RETRY_BUTTON)
    text = a.page.locator("#lock").inner_text()
    assert "offline" in text and "config.json" not in text
    a.ctx.unroute(f"{API}/**")
    a.ctx.route(f"{API}/**", a.server.api)
    a.page.click("#unlock")
    a.ready()


def test_without_configuration_there_is_no_developer_text(browser, site):
    """Under the real address, on the first start without network: an understandable sentence, with ?demo too"""
    files = {p.relative_to(ROOT / "frontend").as_posix(): p for p in (ROOT / "frontend").rglob("*") if p.is_file()}
    c = browser.new_context(locale="en-GB", service_workers="block", **PHONE)

    def serve(route):
        name = route.request.url.split("haushalt.test/")[1].split("?")[0] or "index.html"
        if name not in files or name == "demo.json":
            return route.abort("internetdisconnected")
        kind = {"html": "text/html", "js": "text/javascript", "css": "text/css"}.get(
            name.rsplit(".", 1)[-1], "application/octet-stream"
        )
        route.fulfill(content_type=kind, body=files[name].read_bytes())

    c.route("https://app.haushalt.test/**", serve)
    p = c.new_page()
    for url in ("https://app.haushalt.test/", "https://app.haushalt.test/?demo"):
        p.goto(url)
        p.wait_for_function("() => !document.querySelector('#lock p').textContent.startsWith('Loading')", timeout=5000)
        assert "config.json" not in p.locator("#lock").inner_text()
        if "demo" not in url:
            assert p.locator("#unlock").inner_text() == "Try again"
    c.close()


def test_the_configuration_stays_on_the_device(live):
    a = live().start()
    a.has_config = False
    a.reload().ready()
    assert a.js("config.apiUrl") == API


# ---------- Fresh on opening ----------


def test_returning_to_the_app_reloads_at_most_every_20_s(live):
    a = live().start()
    s = a.server
    n = s.loads()
    s.tx["bank9"] = {"id": "bank9", "d": "2026-11-12", "a": 9.9, "c": "lm", "n": "Fresh", "s": "bank"}
    a.come_back(30)
    a.wait("() => state.tx.some(t => t.id === 'bank9')")
    assert s.loads() == n + 1
    a.come_back(5)
    assert s.loads() == n + 1
    a.page.clock.fast_forward(30000)
    a.js("dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
    a.pause(500).until(lambda: s.loads() > n + 1)
    assert s.loads() == n + 2
    a.page.clock.fast_forward(30000)
    a.js("dispatchEvent(new Event('online'))")
    a.pause(500).until(lambda: s.loads() > n + 2)
    assert s.loads() == n + 3


def test_a_new_day_is_noticed_on_return(live):
    a = live().start("#month/flow")
    a.js("window.__old = 1")
    a.page.clock.set_system_time(TOMORROW)
    a.visibility("visible")
    a.wait(NEW_DAY)
    assert a.js("location.hash") == "#month/flow"


def test_the_timer_for_a_new_day_waits_for_sheets_and_typing(live):
    a = live().start()
    a.js("window.__old = 1; openReserve()")
    a.page.clock.set_system_time(NOW.replace(hour=23, minute=59, second=50))
    a.page.clock.fast_forward(120000)
    a.pause(800)
    assert a.js("window.__old") == 1, "a sheet is open: don't reload"
    a.js("""closeSheet(); const i = document.createElement('input'); i.id = 'typing'; document.body.appendChild(i);
        i.focus()""")
    a.page.clock.fast_forward(60000)
    a.pause(800)
    assert a.js("window.__old") == 1, "someone is typing: don't reload"
    a.js("document.getElementById('typing').blur()")
    a.page.clock.fast_forward(2000)
    a.wait(NEW_DAY)


# ---------- Nothing gets lost ----------


def test_changes_survive_a_restart_offline(live):
    a = live().start()
    s = a.server
    a.go_offline()
    a.book()
    a.set_reserve(4100)
    a.js("confirmPending('sug1')")
    a.pause()
    a.reload().ready()
    assert a.js("""[state.tx.some(t => t.id === 'new1'), state.tx.some(t => t.id === 'sug1'), state.reserve,
        state.pending.map(p => p.id)]""") == [True, True, 4100, ["sug2"]]
    s.calls.clear()
    s.online = True
    a.reload().ready()
    a.pause(800).until(lambda: s.loads())
    assert s.writes() == ["PUT /tx/new1", "PUT /profile", "POST /pending/sug1/confirm"]
    assert [n for n, _ in s.calls].index("GET /state") > 2, "send first, then load"
    assert "new1" in s.tx and s.profile["reserve"] == 4100 and "sug1" not in s.pending


def test_fields_the_app_does_not_know_stay_in_the_profile(live):
    a = live().start()
    a.server.profile["future"] = {"qty": 2}
    a.reload().ready()
    a.set_reserve(4100)
    a.until(lambda: a.server.profile["reserve"] == 4100)
    assert a.server.profile["future"] == {"qty": 2}


def test_profile_changes_are_combined_and_keep_their_order(live):
    a = live().start()
    s = a.server
    s.calls.clear()
    a.go_offline()
    a.set_reserve(1)
    a.set_reserve(2)
    a.book("a1")
    a.set_reserve(3)
    a.set_reserve(4)
    a.go_online()
    a.pause(800).until(lambda: len(s.writes()) > 2)
    assert s.writes() == ["PUT /profile", "PUT /tx/a1", "PUT /profile"]
    assert [b["profile"]["reserve"] for n, b in s.calls if n == "PUT /profile"] == [2, 4]


def test_retries_with_a_growing_delay(live):
    a = live().start()
    s = a.server
    s.calls.clear()
    s.failures["PUT /tx/new1"] = [500, 503, 429]
    a.book()
    a.pause(500)

    def attempts():
        return s.writes().count("PUT /tx/new1")

    assert attempts() == 1
    for seconds, expected in ((6, 2), (16, 3), (61, 4)):
        a.page.clock.fast_forward(seconds * 1000)
        a.pause(500).until(lambda n=expected: attempts() >= n)
        assert attempts() == expected
    assert "new1" in s.tx


def test_undo_goes_into_the_queue_too(live):
    a = live().start()
    s = a.server
    s.calls.clear()
    a.go_offline()
    a.js("const snap = snapshot(); confirmPending('sug1'); offerUndo(snap)")
    a.page.click("#toast [data-act='undo']")
    a.go_online()
    a.pause(800).until(lambda: len(s.writes()) > 1)
    assert s.writes() == ["POST /pending/sug1/confirm", "POST /pending/sug1/undo"]
    assert sorted(s.pending) == ["sug1", "sug2"] and "sug1" not in s.tx


# ---------- The profile changed in the meantime ----------


def test_a_conflict_is_merged_silently(live):
    a = live().start()
    s = a.server
    s.profile = copy.deepcopy(s.profile)
    s.profile["dismissed"] = {"server": True}
    s.version += 1
    s.calls.clear()
    a.set_reserve(4200)
    a.wait("() => state.dismissed.server === true")
    assert s.profile["reserve"] == 4200 and s.profile["dismissed"] == {"server": True}
    assert s.writes() == ["PUT /profile", "PUT /profile"]
    assert "reload" not in a.page.locator("#toast").inner_text().lower()
    a.set_reserve(4300)
    a.pause(600)
    assert s.profile["reserve"] == 4300 and s.profile["dismissed"] == {"server": True}


@pytest.mark.parametrize(
    "base,mine,server,expected",
    [
        ({"a": 1, "b": 1}, {"a": 2, "b": 1}, {"a": 1, "b": 3}, {"a": 2, "b": 3}),
        ({"a": 1}, {"a": 2}, {"a": 3}, {"a": 2}),
        ({"r": {"x": 1, "y": 1}}, {"r": {"x": 1}}, {"r": {"x": 1, "y": 1, "z": 2}}, {"r": {"x": 1, "z": 2}}),
        (
            {"l": [{"id": "1", "n": "a"}]},
            {"l": [{"id": "1", "n": "a"}, {"id": "2"}]},
            {"l": [{"id": "1", "n": "b"}, {"id": "3"}]},
            {"l": [{"id": "1", "n": "b"}, {"id": "3"}, {"id": "2"}]},
        ),
        ({"l": [{"id": "1", "n": "a"}]}, {"l": []}, {"l": [{"id": "1", "n": "a"}, {"id": "3"}]}, {"l": [{"id": "3"}]}),
        ({"l": [{"id": "1", "n": "a"}]}, {"l": []}, {"l": [{"id": "1", "n": "b"}]}, {"l": [{"id": "1", "n": "b"}]}),
        ({"l": [{"id": "1", "n": "a"}]}, {"l": [{"id": "1", "n": "c"}]}, {"l": []}, {"l": [{"id": "1", "n": "c"}]}),
        (
            {"s": [{"from": "2026-01", "a": 1}]},
            {"s": [{"from": "2026-01", "a": 1}, {"from": "2026-12", "a": 3}]},
            {"s": [{"from": "2026-01", "a": 2}, {"from": "2026-06", "a": 5}]},
            {"s": [{"from": "2026-01", "a": 2}, {"from": "2026-06", "a": 5}, {"from": "2026-12", "a": 3}]},
        ),
        (
            {"x": []},
            {"x": [{"m": "2027-01", "a": 1}]},
            {"x": [{"m": "2026-12", "a": 2}]},
            {"x": [{"m": "2026-12", "a": 2}, {"m": "2027-01", "a": 1}]},
        ),
        (
            {"q": []},
            {"q": [{"id": "m", "txId": "t", "k": "template"}]},
            {"q": [{"id": "s", "txId": "t", "k": "template"}]},
            {"q": [{"id": "s", "txId": "t", "k": "template"}]},
        ),
    ],
)
def test_merging(app, base, mine, server, expected):
    assert app.js("([b, m, s]) => mergeProfiles(b, m, s)", [base, mine, server]) == expected


# ---------- Repeated sending, final rejection ----------


def test_a_lost_answer_doubles_nothing(live):
    a = live().start()
    s = a.server
    s.calls.clear()
    s.lose.add("POST /pending/sug1/confirm")
    a.js("confirmPending('sug1')")
    a.until(lambda: s.writes()).pause(500)
    a.page.clock.fast_forward(6000)
    a.pause(800).until(lambda: len(s.writes()) > 1)
    assert s.writes() == ["POST /pending/sug1/confirm"] * 2
    assert a.notice() == "" and a.js("state.tx.filter(t => t.id === 'sug1').length") == 1


def test_a_rejected_change_is_dropped(live):
    a = live().start()
    s = a.server
    s.calls.clear()
    s.failures["PUT /tx/new1"] = [400]
    a.book("new1")
    a.book("new2")
    a.wait("""() => !state.tx.some(t => t.id === 'new1')
        && document.querySelector('#toast').textContent.includes('didn’t accept')""")
    assert "new2" in s.tx and "new1" not in s.tx
    a.page.clock.fast_forward(70000)
    a.pause()
    assert s.writes().count("PUT /tx/new1") == 1


def test_a_426_reloads_and_keeps_the_queue(live):
    a = live().start()
    s = a.server
    s.calls.clear()
    s.failures["PUT /profile"] = [426]
    a.js("window.__old = 1")
    a.set_reserve(4400)
    a.pause(400)
    a.page.clock.fast_forward(3000)
    a.wait("() => !window.__old && window.modulesReady && state", 10000)
    a.pause(800).until(lambda: len(s.writes()) > 1)
    assert s.writes() == ["PUT /profile", "PUT /profile"] and s.profile["reserve"] == 4400


# ---------- The sign-in stays ----------


@pytest.mark.parametrize("outage", ["network", 500, 503])
def test_sign_in_survives_an_outage(live, outage):
    a = live().start()
    s = a.server
    if outage == "network":
        a.ctx.route(f"{AUTH}/**", lambda r: r.abort("internetdisconnected"))
    else:
        s.token_status = outage
    a.expire_token()
    a.reload().ready()
    a.pause(500)
    assert a.js("!!localStorage.getItem('hb.tokens')") and a.notice().startswith("Offline")
    assert "Sign in" not in a.page.locator("body").inner_text()


@pytest.mark.parametrize("status", [400, 401])
def test_a_rejected_token_signs_out(live, status):
    a = live().start()
    a.server.token_status = status
    a.expire_token()
    a.reload().wait(SIGN_IN_BUTTON)
    assert a.js("localStorage.getItem('hb.tokens')") is None


def test_one_refresh_for_all_and_timeouts(live):
    a = live().start()
    # listen only after loading: the test clock replaces AbortSignal.timeout
    a.js("""window.__timeouts = []; const t = AbortSignal.timeout.bind(AbortSignal);
        AbortSignal.timeout = ms => { __timeouts.push(ms); return t(ms); }""")
    a.js("Api.get('/state')")
    assert 20000 in a.js("__timeouts")
    a.expire_token()
    a.js("Auth.configure(config)")
    a.server.token_calls = 0
    a.js("Promise.all([Api.get('/state'), Api.get('/state'), Api.get('/state')])")
    assert a.server.token_calls == 1
    assert 10000 in a.js("__timeouts")
    a.set_reserve(1)
    a.pause(500)
    assert 15000 in a.js("__timeouts")


# ---------- Signing out, another person ----------

STORED_KEYS = """async () => { const db = await new Promise(ok => { const r = indexedDB.open('haushaltsbuch');
        r.onsuccess = () => ok(r.result); });
    if (!db.objectStoreNames.contains('kv')) return [];
    return new Promise(ok => { const r = db.transaction('kv').objectStore('kv').getAllKeys();
        r.onsuccess = () => { db.close(); ok(r.result); }; }); }"""


def test_signing_out_asks_and_deletes_everything(live):
    a = live().start("#settings")
    a.ctx.route(f"{AUTH}/logout**", lambda r: r.fulfill(content_type="text/html", body="<p>signed out</p>"))
    a.go_offline()
    a.set_reserve(1)
    a.book()
    questions = []
    a.page.once("dialog", lambda d: (questions.append(d.message), d.dismiss()))
    a.page.click("#view [data-act='logout']")
    a.pause()
    assert len(questions) == 1 and questions[0].startswith("2 changes haven’t been sent yet")
    assert a.js("!!localStorage.getItem('hb.tokens')")
    assert any(k.startswith("stand:") for k in a.js(STORED_KEYS))
    a.page.once("dialog", lambda d: d.accept())
    a.page.click("#view [data-act='logout']")
    a.page.wait_for_url(f"{AUTH}/logout**")
    a.page.goto(a.url + "/manifest.webmanifest")
    assert a.js(STORED_KEYS) == []
    assert a.js("Object.keys(localStorage).filter(k => k === 'hb.tokens' || k.startsWith('hb.visit'))") == []


def test_keys_of_versions_before_4_are_removed_at_start(live):
    a = live().start()
    old = ["hb.besuch", "hb.besuch.test", "hb.neu"]
    a.js("keys => keys.forEach(k => localStorage.setItem(k, '1'))", old)
    a.reload().wait(SHOWN)
    assert a.js("keys => keys.filter(k => localStorage.getItem(k) !== null)", old) == []


def test_resetting_the_test_person_discards_waiting_changes(live):
    """Otherwise the app would send old changes afterwards and recreate the deleted data"""
    a = live().start()
    s = a.server
    a.js("(() => { const api = Auth.api(); Auth.usingTest = () => true; Auth.api = () => api; })()")
    a.go_offline()
    a.set_reserve(1)
    a.book()
    a.pause()
    s.online = True
    s.failures = {"PUT /profile": [500] * 9, "PUT /tx/new1": [500] * 9}
    a.js("resetTestPerson(); resetTestPerson()")
    a.wait("() => document.querySelector('.wz')", 8000)
    assert ("POST /reset", {"confirm": "DELETE"}) in s.calls
    s.failures = {}
    a.pause(1500)
    after = [n for n, _ in s.calls[[n for n, _ in s.calls].index("POST /reset") :]]
    assert not [n for n in after if n.startswith("PUT")], after


def test_another_person_sees_nothing(live):
    a = live().start()
    s = a.server
    a.go_offline()
    a.book("secret", "Only Person A")
    a.pause()
    s.online, s.token_status = True, 400
    a.expire_token()
    a.reload().wait(SIGN_IN_BUTTON)
    assert any("person-a" in k for k in a.js(STORED_KEYS)), "everything stays until another person comes"
    s.token_status, s.sub = 200, "person-b"
    s.tx = {}
    s.holding, s.held = False, []
    a.ctx.route(f"{API}/**", lambda r: r.abort("internetdisconnected"))
    a.js("sessionStorage.setItem('hb.pkce', JSON.stringify({verifier: 'v', state: 'z'}))")
    a.open("?code=c&state=z").wait(RETRY_BUTTON)
    assert "Only Person A" not in a.page.locator("body").inner_text()
    assert not any("person-a" in k for k in a.js(STORED_KEYS))


# ---------- Face ID lock ----------

COVERED = """() => !!document.elementFromPoint(200, 300)?.closest('#applock')
    && !!document.elementFromPoint(200, 700)?.closest('#applock')"""


def test_the_lock_stays_in_front(live):
    a = live(locked=True).start()
    a.server.holding = True
    a.reload().ready()
    assert a.js(COVERED)
    a.server.release()
    a.pause()
    a.js("__unlock()")
    a.wait("() => !document.getElementById('applock')")
    a.js("window.__old = 1")
    a.page.clock.set_system_time(TOMORROW)
    a.visibility("visible")
    a.wait("() => !window.__old && window.modulesReady && state")
    assert a.js(COVERED)


# ---------- Tidying up only with fresh data ----------


def add_saving_instalment(s):
    """A saving instalment with a planned amount: the app books it itself (autoSavings)"""
    x = next(x for x in s.profile["posten"] if x["g"] == "save" and x.get("pot"))
    plan = sorted((st for st in x["plan"]["stages"] if st["from"] <= "2026-11"), key=lambda st: st["from"])[-1]["a"]
    amount = next((o["a"] for o in x["plan"]["outliers"] if o["m"] == "2026-11"), plan)
    for v in x.get("vertraege", []):
        v.pop("a", None)
    s.profile["potTx"] = [q for q in s.profile.get("potTx", []) if not q.get("d", "").startswith("2026-11")]
    s.pending = {
        "saving": {
            "id": "saving",
            "d": "2026-11-02",
            "a": amount,
            "c": x["id"],
            "p": x["id"],
            "n": "Saving",
            "s": "bank",
            "k": "save",
            "src": "regel",
        }
    }


REPLACE_SNAPSHOT = """older => new Promise(ok => { const r = indexedDB.open('haushaltsbuch'); r.onsuccess = () => {
    const t = r.result.transaction('kv', 'readwrite'), s = t.objectStore('kv');
    const k = s.getAllKeys();
    k.onsuccess = () => s.put({data: older, at: Date.now()}, k.result.find(x => x.startsWith('stand:')));
    t.oncomplete = () => ok(); }; })"""


def test_tidying_up_happens_only_with_fresh_data(live, site):
    s = Server(site["demo"])
    add_saving_instalment(s)
    a = live(server=s)
    s.failures["POST /pending/saving/confirm"] = [500] * 20
    a.start().until(lambda: s.writes())
    assert s.writes().count("POST /pending/saving/confirm") >= 1, "with fresh data the app books by itself"
    # now the device holds a snapshot in which a new saving instalment is waiting, without a fresh answer
    b = live(server=Server(site["demo"]))
    add_saving_instalment(b.server)
    older = copy.deepcopy(b.server.state())
    b.start()
    b.pause(500)
    b.server.pending = {p["id"]: p for p in copy.deepcopy(older["pending"])}
    b.server.profile = copy.deepcopy(older["profile"])
    b.server.tx = {t["id"]: t for t in copy.deepcopy(older["tx"])}
    b.server.online = False
    b.js(REPLACE_SNAPSHOT, older)
    b.server.calls.clear()
    b.reload().ready()
    b.pause(800)
    assert b.js("state.pending.map(p => p.id)") == ["saving"] and b.notice() == "Offline, snapshot from 10:30"
    b.go_online()
    b.wait("() => state.pending.length === 0")
    b.pause()
    assert "POST /pending/saving/confirm" in b.server.writes()


def test_a_new_person_gets_the_setup(live):
    a = live()
    a.server.empty = True
    a.open().wait("() => document.body.classList.contains('wizard')")


def test_the_return_from_the_bank(live):
    a = live()
    a.server.failures["POST /bank/finish"] = [409]
    a.open("?code=abc&state=xyz").wait(
        "() => document.querySelector('#lock p').textContent.includes('No consent is waiting in the app')"
    )


# ---------- Service worker ----------


class AppCopy:
    """An own copy of the app whose files the test can change"""

    def __init__(self, target):
        shutil.copytree(
            ROOT / "frontend", target, dirs_exist_ok=True, ignore=shutil.ignore_patterns("demo.json", "config.json")
        )
        self.dir, self.broken = target, set()
        app_copy = self

        class Quiet(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path.split("?")[0].lstrip("/") in app_copy.broken:
                    return self.send_error(500)
                super().do_GET()

            def end_headers(self):
                self.send_header("Cache-Control", "no-cache")
                super().end_headers()

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(target)))
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def change(self, name, old, new):
        p = self.dir / name
        text = p.read_text()
        assert old in text
        p.write_text(text.replace(old, new, 1))

    def change_css(self):
        self.change("app.css", ":root", "/* second release */\n:root")


@pytest.fixture
def app_copy(tmp_path):
    s = AppCopy(tmp_path / "app")
    yield s
    s.srv.shutdown()


CACHED = """async name => { for (const k of (await caches.keys()).sort().reverse()){
    const c = await caches.open(k), r = await c.match(name);
    if (r) return r.text(); } return null; }"""
CHECK_FOR_UPDATE = "navigator.serviceWorker.controller.postMessage({type: 'verify'})"


def with_service_worker(live, app_copy):
    a = live(url=app_copy.url, sw="allow")
    a.start()
    a.wait("() => !!navigator.serviceWorker.controller", 10000)
    return a.pause(800)


def wait_in_cache(a, text):
    """wait_for_function doesn't wait reliably for a promise, so look ourselves.
    While the app is loading the new release, the query is aborted: then look again."""
    for _ in range(50):
        try:
            if text in a.js(CACHED, "app.css"):
                return
        except Error as e:
            if "context was destroyed" not in str(e):
                raise
        a.page.wait_for_timeout(200)
    raise AssertionError(f"not in the cache: {text}")


def test_the_cache_list_names_all_files():
    """A file missing in SHELL keeps the app from starting offline; one too many and no new release ever applies"""
    front = ROOT / "frontend"
    listing = re.search(r"const SHELL = \[(.*?)\];", (front / "sw.js").read_text(), re.S).group(1)
    shell = set(re.findall(r"'([^']+)'", listing)) - {"./"}
    html = (front / "index.html").read_text()
    assert set(re.findall(r'<script[^>]* src="([^"]+)"', html)) <= shell
    assert set(MODULES) <= shell
    assert {p.relative_to(front).as_posix() for p in (front / "fonts").glob("*.woff2")} <= shell
    assert [d for d in shell if not (front / d).exists()] == []


def test_starts_from_the_cache_even_offline(live, app_copy):
    a = with_service_worker(live, app_copy)
    a.server.online = False
    a.ctx.set_offline(True)
    a.reload().ready()
    assert a.notice().startswith("Offline")
    a.ctx.set_offline(False)
    assert a.js("caches.keys()") and all(k.startswith("hb-v") for k in a.js("caches.keys()"))
    assert a.js(CACHED, "config.json") is None


def test_a_new_release_replaces_the_cache_and_reloads(live, app_copy):
    a = with_service_worker(live, app_copy)
    app_copy.change("js/core/state.js", "export let config", "window.__release = 2; export let config")
    app_copy.change_css()
    a.ctx.add_init_script("sessionStorage.setItem('t.loads', 1 + +sessionStorage.getItem('t.loads'))")
    a.reload().wait("() => window.__release === 2 && window.modulesReady && state", 20000)
    assert a.js("+sessionStorage.getItem('t.loads')") == 2, "first from the cache, then once more by itself"
    assert "second release" in a.js(CACHED, "app.css")
    a.js("window.__mark = 1")
    a.pause(2500)
    assert a.js("window.__mark") == 1, "reload only once"


def test_a_new_release_waits_while_a_sheet_is_open(live, app_copy):
    a = with_service_worker(live, app_copy)
    a.js("openReserve(); window.__mark = 1")
    app_copy.change_css()
    a.js(CHECK_FOR_UPDATE)
    wait_in_cache(a, "second release")
    a.pause(800)
    assert a.js("window.__mark") == 1
    a.visibility("hidden")
    a.wait("() => !window.__mark", 10000)


def test_a_half_delivered_release_is_not_kept(live, app_copy):
    a = with_service_worker(live, app_copy)
    app_copy.change_css()
    app_copy.broken.add("js/model/forecast.js")
    a.js(CHECK_FOR_UPDATE)
    a.pause(2000)
    assert "second release" not in a.js(CACHED, "app.css")
    # once everything is there again, the new release arrives as a whole
    app_copy.broken.clear()
    a.js(CHECK_FOR_UPDATE)
    wait_in_cache(a, "second release")


def test_tapping_a_notification_switches_the_page_and_loads(live, app_copy):
    a = with_service_worker(live, app_copy)
    s = a.server
    for target in ("#month", "#account"):
        new_id = f"push{len(s.tx)}"
        s.tx[new_id] = {"id": new_id, "d": "2026-11-12", "a": 1, "c": "lm", "n": "Push", "s": "bank"}
        a.js("window.__same = 1")
        a.ctx.service_workers[0].evaluate(
            """url => { const e = new Event('notificationclick');
            Object.assign(e, {notification: {close(){}, data: {url}}, waitUntil: () => {}});
            self.dispatchEvent(e); }""",
            "./" + target,
        )
        a.wait(f"() => location.hash === '{target}' && state.tx.some(t => t.id === '{new_id}')")
        assert a.js("window.__same") == 1, "don't reload the whole page"
