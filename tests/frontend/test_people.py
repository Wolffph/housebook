"""A new person: setup, sensitive flag, export, transparency. With invented data, without a backend."""

import json
import sys
from pathlib import Path

from conftest import ROOT, App, new_page

sys.path.insert(0, str(ROOT / "backend" / "shared"))
from ledger import schema


def open_wizard(browser, site):
    page = new_page(browser, viewport={"width": 402, "height": 874}, is_mobile=True, has_touch=True)
    page.goto(site["url"] + "/?demo&setup")
    page.wait_for_function("window.modulesReady")
    page.click("#unlock")
    page.wait_for_timeout(300)
    return App(page)


def test_setup_from_start_to_end(browser, site):
    a = open_wizard(browser, site)
    p = a.page
    assert p.locator(".tabbar").is_hidden()
    assert "Welcome" in p.locator("#view").inner_text()
    p.click("[data-act='wznext']")
    # categories: purchases out, an own one in, Health is sensitive from the start
    assert p.locator("[data-act='wzsens'][aria-pressed='true']").count() == 1
    p.locator("[data-act='wzcat'][data-i='6']").first.click()
    p.fill("[data-wz='newCat']", "Pet")
    p.click("[data-act='wzcatadd']")
    p.fill("[data-wzc='7']", "45")
    p.locator("[data-act='wzsens'][data-i='7']").click()
    p.click("[data-act='wznext']")
    # income and fixed costs
    p.fill("[data-wz='inc']", "2,400")
    p.fill("[data-wz='housing']", "750")
    p.click("[data-act='wznext']")
    # pots: three invented examples, none of them from the former defaults
    names = p.locator("[data-act='wzpot'] .t1").all_inner_texts()
    assert len(names) == 3 and not {"Holiday account", "Car account", "Service charge reserve", "Investments"} & set(
        names
    )
    assert "memory aid" in p.locator("#view").inner_text()
    p.locator("[data-act='wzpot']").first.click()  # deselect the first
    p.fill("[data-wz='newPot']", "Test trip")
    p.click("[data-act='wzpotadd']")
    p.click("[data-act='wznext']")
    p.fill("[data-wz='start']", "1,850")
    p.click("[data-act='wznext']")
    p.wait_for_timeout(500)
    prof = a.js("Store.profile()")
    cats = {c["name"]: c for c in prof["cats"]}
    assert "Purchases" not in cats and cats["Pet"]["sens"] is True and cats["Health"]["sens"] is True
    assert prof["plans"][cats["Pet"]["id"]]["stages"][0]["a"] == 45
    assert {x["id"]: x["plan"]["stages"][0]["a"] for x in prof["posten"]}["p_gehalt"] == 2400
    assert [x["name"] for x in prof["pots"]][-1] == "Test trip" and len(prof["pots"]) == 3
    assert prof["actual"] == {"2026-10": 1850} and prof["schema"] == 5
    assert p.locator(".tabbar").is_visible()
    # with the fresh profile all pages run without errors
    for r in ["account", "month", "search", "month/flow", "year", "wealth", "settings"]:
        a.go(r)
        assert p.locator("#view").inner_text().strip()
    assert a.errors == []
    p.context.close()


def test_setup_needs_a_category(browser, site):
    a = open_wizard(browser, site)
    p = a.page
    p.click("[data-act='wznext']")
    for i in range(7):
        p.locator(f"[data-act='wzcat'][data-i='{i}']").first.click()
    p.click("[data-act='wznext']")
    assert "at least one category" in p.locator("#view").inner_text()
    p.click("[data-act='wzback']")
    assert "Welcome" in p.locator("#view").inner_text()
    assert a.errors == []
    p.context.close()


def test_sensitive_can_be_switched_in_the_category(app):
    assert app.js("isSensitive('gk')") is True and app.js("isSensitive('lm')") is False
    app.act("cat", c="lm")
    app.page.click("[data-act='csens']")
    app.page.click("[data-act='csave']")
    assert app.js("isSensitive('lm')") is True
    assert app.js("Store.profile().schema") == 5


def test_app_and_backend_migrate_alike(app):
    """migrateProfile (app) and schema.upgrade (backend) set the same flag"""
    old = {
        "cats": [
            {"id": "gk", "name": "Health"},
            {"id": "lm", "name": "Groceries"},
            {"id": "x", "name": "Own", "sens": True},
        ],
        "scen": {"account": 1, "presets": {}},
    }
    js = app.js("p => migrateProfile(p)", json.loads(json.dumps(old)))
    py = schema.upgrade(old)
    assert js == py and "scen" not in py and "ausblick" not in py


def test_export_and_transparency(app):
    app.go("settings")
    with app.page.expect_download() as d:
        app.page.click("#view [data-act='datasheet']")
        app.page.click(".sheet [data-act='exportall']")
    data = json.loads(Path(d.value.path()).read_text())
    assert data["schema"] == 5 and len(data["tx"]) > 10 and "profile" in data
    app.page.click(".sheet [data-act='close']")
    app.page.click("#view [data-act='privacy']")
    text = app.page.locator(".sheet").inner_text()
    assert "Own backend" in text and "CloudTrail" in text


def test_bank_sheet_in_the_preview(app):
    app.go("settings")
    app.page.click("[data-act='banklink']")
    assert "preview" in app.page.locator(".sheet").inner_text()


def test_the_test_person_uses_its_own_api(browser, site):
    """Auth.api(): the test person only with a matching claim and only under the app domain, otherwise the own API"""
    a = open_wizard(browser, site)
    r = a.js("""() => {
      const enc = o => btoa(JSON.stringify(o)).replace(/=+$/, '');
      const tok = c => ['x', enc(c), 'y'].join('.');
      const set = c => localStorage.setItem('hb.tokens',
        JSON.stringify({access_token: tok(c), expires_at: Date.now() + 1e6}));
      const cfg = {appUrl: 'https://housebook.example.de', apiUrl: 'https://api.housebook.example.de',
        authDomain: 'auth.housebook.example.de'};
      const out = {};
      set({hb_test: 'test', hb_test_api: 'https://api-test.housebook.example.de'}); Auth.configure(cfg);
      out.notChosen = Auth.api();
      sessionStorage.setItem('hb.person', 'test'); out.chosen = Auth.api();
      set({hb_test: 'test', hb_test_api: 'https://evil.example.com'}); Auth.configure(cfg);
      try { Auth.api(); out.foreign = 'allowed'; } catch { out.foreign = 'blocked'; }
      set({}); Auth.configure(cfg); out.noClaim = Auth.api(); out.noClaimTest = Auth.usingTest();
      set({hb_api: 'https://api-user2.housebook.example.de'}); Auth.configure(cfg); out.person = Auth.api();
      sessionStorage.removeItem('hb.person'); localStorage.removeItem('hb.tokens');
      return out; }""")
    assert r == {
        "notChosen": "https://api.housebook.example.de",
        "chosen": "https://api-test.housebook.example.de",
        "foreign": "blocked",
        "noClaim": "https://api.housebook.example.de",
        "noClaimTest": False,
        "person": "https://api-user2.housebook.example.de",
    }
    a.page.context.close()
