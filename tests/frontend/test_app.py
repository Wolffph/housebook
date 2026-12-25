"""What the app must be able to do, checked with invented data on 12 November 2026."""

import sys

import pytest
from conftest import EXPOSE_MODULES, NOW, PHONE, ROOT, open_app
from helpers import norm

sys.path.insert(0, str(ROOT / "backend" / "shared"))
from ledger import model as M
from ledger import stored, tools

ROUTES = ["account", "month", "category/lm", "search", "month/flow", "year", "wealth", "settings"]


@pytest.mark.parametrize("ctx", [PHONE, {"viewport": {"width": 1400, "height": 900}}], ids=["phone", "desktop"])
def test_all_pages_render_without_errors(browser, site, ctx):
    a = open_app(browser, site, **ctx)
    missing = []
    a.page.on("response", lambda r: r.status >= 400 and not r.url.endswith("config.json") and missing.append(r.url))
    for r in ROUTES:
        a.go(r)
        assert a.page.locator("#view").inner_text().strip()
    a.js("openAiInfo()")
    assert a.errors == [] and missing == []
    a.page.context.close()


def test_app_works_without_the_test_harness(browser, site):
    """The harness imports every module, which would hide one that the app itself forgets to load"""
    context = browser.new_context(locale="en-GB", timezone_id="Europe/Berlin", **PHONE)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.clock.set_fixed_time(NOW)
    page.goto(site["url"] + "/?demo")
    page.click("#unlock")
    page.wait_for_timeout(500)
    page.click("text=Can I?")
    page.wait_for_selector("#sheet.show")
    page.click("#sheet [data-act='close']")
    page.wait_for_selector("#sheet.show", state="detached")
    for tab in ("month", "wealth"):
        page.click(f".tab[data-tab='{tab}']")
        page.wait_for_selector(f".tab[data-tab='{tab}'][aria-current='page']")
        page.wait_for_timeout(250)
        assert page.locator("#view h1").count() == 1
    assert errors == []
    context.close()


def test_there_is_no_add_button_and_the_version_is_shown(app):
    assert app.page.locator(".fab, [data-act='add']").count() == 0
    version = app.js("VERSION")
    app.go("settings")
    app.page.click("[data-act='appinfo']")
    assert version in app.page.locator(".sheet").inner_text()
    # version number and CHANGELOG match; “What’s new” reads the same file
    lines = (ROOT / "CHANGELOG.md").read_text().splitlines()
    top = next(line for line in lines if line.startswith("## "))
    assert top.startswith(f"## {version} ")
    assert f"badge/version-{version}-" in (ROOT / "README.md").read_text()
    app.page.click(".sheet [data-act='close']")
    app.page.click("#view [data-act='news']")
    app.page.wait_for_timeout(400)
    sheet = app.page.locator(".sheet").inner_text()
    # a sentence from the newest entry, so the test doesn't depend on former versions
    first = next(line for line in lines[lines.index(top) :] if line.startswith("- "))[2:40]
    assert f"Version {version.removesuffix('.0')}" in sheet and first in sheet


def test_budget_warns_only_when_overspent_or_spent_too_fast(app):
    app.go("month")
    assert app.page.locator("#view [data-act='category']").count() > 3
    # a warning only for an overspent budget or a projection above 110 % after day 7
    warn = app.js("categoryFigures(CUR).filter(c => c.warn).map(c => c.over || (DAY >= 7 && c.proj > c.plan * 1.1))")
    assert all(warn)


def test_forecast_counts_rent_paid_at_the_end_of_the_month(app):
    r = app.js("""(() => { const R = projectMonthEnd();
        return {names: R.expected.map(i => i.name), end: R.end, plan: R.plan}; })()""")
    assert not any("for December" in n for n in r["names"])
    assert "Rent" in r["names"]  # rent leaves on the 30th and counts in November
    assert abs(r["end"] - r["plan"]) < 2000


def test_swiping_changes_the_period_and_the_today_button_returns(app):
    app.go("month")
    app.swipe(-120)
    assert app.js("state.month") == "2026-12"
    app.page.click("[data-act='mtoday']")
    app.page.wait_for_timeout(400)
    assert app.js("state.month") == "2026-11"
    app.swipe(30)
    assert app.js("state.month") == "2026-11"
    app.go("year")
    for _ in range(9):
        app.swipe(-120)
    assert app.js("state.planYear") == 2035
    app.page.click("[data-act='ytoday']")
    app.page.wait_for_timeout(400)
    assert app.js("state.planYear") == 2026


def test_year_table_scrolls_in_portrait_and_fits_in_landscape(browser, site):
    """Portrait: the table with every item, to scroll. Landscape: the short one in a single picture"""
    for vp, shown, hidden, rows in [
        ({"width": 402, "height": 874}, "#ytab", ".j-landscape", ["Total income", "Balance", "Total net worth"]),
        ({"width": 874, "height": 402}, ".j-landscape", "#ytab", ["Income", "Left over", "Balance"]),
    ]:
        a = open_app(browser, site, viewport=vp, is_mobile=True, has_touch=True)
        a.go("year")
        assert a.page.locator(shown).is_visible() and not a.page.locator(hidden).is_visible()
        w = a.js(f"(e => [e.scrollWidth, e.clientWidth])(document.querySelector('{shown}'))")
        assert (w[0] > w[1] + 2) == (shown == "#ytab")
        text = a.page.locator(shown).inner_text()
        for row in rows:
            assert row in text
        assert a.errors == []
        a.page.context.close()


def test_splitting_a_transaction_and_undoing_it(app):
    tid, total = app.js("""(() => { const t = state.tx.find(t => !t.k && t.a > 50 && monthKey(t.d) === CUR);
        return [t.id, t.a]; })()""")
    app.go("month")
    app.act("edit", id=tid)
    app.page.click("[data-act='split']")
    app.page.wait_for_timeout(400)
    app.page.fill("[data-sp='a'][data-i='0']", "20")
    app.page.select_option("[data-sp='c'][data-i='0']", "rc")
    app.page.click("[data-act='spadd']")
    app.page.fill("[data-sp='a'][data-i='1']", "10,50")
    app.page.select_option("[data-sp='c'][data-i='1']", "mo")
    app.page.click("#spsave")
    app.page.wait_for_timeout(300)
    parts = app.js(f"partsOf('{tid}').map(p => [p.a, p.c, p.k || ''])")
    assert parts == [[20, "rc", ""], [10.5, "mo", ""]]
    assert app.js(f"state.tx.find(t => t.id === '{tid}').a") == pytest.approx(total - 30.5)
    app.act("edit", id=f"{tid}-t1")
    app.page.click("[data-act='spundo']")
    app.page.wait_for_timeout(300)
    assert app.js(f"partsOf('{tid}').length") == 0
    assert app.js(f"state.tx.find(t => t.id === '{tid}').a") == pytest.approx(total)


def test_there_are_no_ai_questions_but_the_review_explains_the_ai(app):
    app.go("month")
    assert app.page.locator("#askf, .qchips, #ki").count() == 0
    assert app.js("typeof aiBox === 'undefined' && typeof ask === 'undefined' && state.ask === undefined")
    assert 'data-act="aiinfo"' in app.js("reviewCard(lastClosed(), false)")


def test_creating_a_trip_adds_up_its_transactions(app):
    ids = app.js("state.tx.filter(t => !t.k && t.a > 0 && monthKey(t.d) === CUR).slice(0, 2).map(t => t.id)")
    app.act("edit", id=ids[0])
    app.page.fill("#tripnew", "Test cabin")
    app.page.click("#save")
    app.page.wait_for_timeout(300)
    trip = app.js(f"state.tx.find(t => t.id === '{ids[0]}').trip")
    app.act("edit", id=ids[1])
    app.page.click(f"[data-act='btrip'][data-t='{trip}']")
    app.page.click("#save")
    app.page.wait_for_timeout(300)
    app.go("month")
    assert "Test cabin" in app.page.locator("#more").inner_text()
    total = app.js(f"tripStats().find(r => r.id === '{trip}').total")
    assert total == pytest.approx(
        app.js(f"state.tx.filter(t => ['{ids[0]}', '{ids[1]}'].includes(t.id)).reduce((s, t) => s + t.a, 0)")
    )


def test_a_keyword_assigns_former_transactions(app):
    tid = app.js("""(() => { const t = state.tx.find(t => !t.k && t.a > 0);
        t.n = 'Salon Wellenschnitt'; return t.id; })()""")
    app.go("settings")
    app.page.click("#view [data-act='catlist']")
    app.page.click(".sheet [data-act='cat'][data-c='kp']")
    app.page.wait_for_timeout(400)
    idx = app.js("draft.subs.findIndex(x => x.name === 'Hairdresser')")
    app.page.fill(f"[data-se='match'][data-i='{idx}']", "friseur|barber|salon wellenschnitt")
    app.page.click("#csave")
    app.page.wait_for_timeout(300)
    assert app.js(f"(() => {{ const t = state.tx.find(t => t.id === '{tid}'); return [t.c, t.sub]; }})()") == [
        "kp",
        "friseur",
    ]


def test_a_suggestion_can_be_booked_in_another_category(app):
    pid = app.js("state.pending.find(p => pendingKind(p) === 'var').id")
    app.act("pm-cat", id=pid)
    app.page.click("[data-act='pchoose'][data-c='fh']")
    app.page.wait_for_timeout(300)
    assert app.js(f"state.tx.find(t => t.id === '{pid}').c") == "fh"


def test_live_settings_offer_face_id_and_sign_out(app):
    app.js("setAppMode('live'); Auth.user = () => 'test@example.com'; location.hash = '#settings'; rerender()")
    app.page.wait_for_timeout(300)
    txt = app.page.locator("#view").inner_text()
    assert "Face ID on opening" in txt and "Sign out" in txt and "Add passkey" not in txt


def test_app_and_claude_tools_calculate_the_same(app, site):
    """The Claude tools (Python) get the same monthly values and balances as the app (JavaScript). Without a bank
    balance: the backend doesn't know it and stays with the forecast by plan in the current month."""
    app.js("state.sync = null")
    months = app.js("range(addM(CUR, -2), addM(CUR, 24))")
    js = app.js(
        """ms => ms.map(k => { const x = model(k);
        return [k, x.income, x.fix, x.save, x.planVar, x.spentVar, x.varEff, x.open, endBalance(k)]; })""",
        months,
    )
    demo = site["demo"]
    tx, pending = demo["tx"], demo["pending"]
    # the same one-time migrations as the app applies on loading
    profile = stored.decode_profile(app.js("Store.profile()"))
    balances = M.Balances(profile, tx, pending, current="2026-11")
    keys = ["income", "fixed_costs", "savings", "planned_variable", "spent_variable", "effective_variable", "open"]
    for k, *values in js:
        x = M.month_model(profile, tx, k, "2026-11")
        assert [x[key] for key in keys] + [balances.end(k)] == pytest.approx(values, abs=0.01), k
    assert app.js("TOOLS.map(t => t.name)") == [t["name"] for t in tools.TOOLS]


def test_an_overspent_category_leads_to_its_transactions(app):
    # push Restaurants over the budget
    app.js("state.tx.push({id: 'tbig', d: TODAY, a: 900, c: 'rc', n: 'Testlokal', s: 'bank'}); rerender()")
    app.go("month")
    app.page.locator("#view [data-act='category'][data-c='rc']").first.click()
    app.page.wait_for_timeout(400)
    assert app.js("location.hash") == "#category/rc"
    assert "Testlokal" in app.page.locator("#view").inner_text()


def test_entering_the_actual_balance_of_a_pot(app):
    pot = app.js("livePots()[0].id")
    current_before = app.js("endBalance(CUR)")
    app.act("pot", p=pot)
    app.page.fill("#pot-actual", "1234,56")
    app.page.click("[data-act='pot-actual']")
    app.page.wait_for_timeout(300)
    assert app.js(f"potBal('{pot}')") == pytest.approx(1234.56)
    assert app.js(f"state.potTx.filter(t => t.pot === '{pot}').pop().k") == "korr"
    assert app.js("endBalance(CUR)") == pytest.approx(current_before)
    assert "Balance adjusted" in app.page.locator(".sheet").inner_text()


def test_the_document_scrolls_so_a_tap_on_the_status_bar_works(app):
    """iOS scrolls to the top on a status bar tap only in the document, not in an inner container"""
    app.go("account")
    assert app.js("document.scrollingElement.scrollHeight > innerHeight")
    app.js("scrollTo(0, 600)")
    assert app.js("scrollY") > 0
    app.js("openAfford()")
    assert app.js("document.documentElement.classList.contains('sheet-open')")
    app.js("closeSheet()")
    assert app.js("scrollY") > 0  # opening and closing a sheet keeps the position
    app.go("month")
    assert app.js("scrollY") == 0


def test_quick_page_changes_cause_no_errors(browser, site):
    # a new page change overtakes the animation of the previous one; that is not an error
    a = open_app(browser, site, viewport={"width": 1400, "height": 900})
    for _ in range(5):
        a.js("""location.hash = '#month'; setTimeout(() => location.hash = '#month/flow', 0);
            setTimeout(() => location.hash = '#account', 5)""")
        a.page.wait_for_timeout(150)
    a.page.wait_for_timeout(500)
    assert a.errors == []
    a.page.context.close()


# ---------- Start screen, lock, other sheets ----------


def page_colour(a):
    return a.js("getComputedStyle(document.documentElement).backgroundColor")


@pytest.mark.parametrize("width", [360, 402])
def test_start_screen_with_stairs(browser, site, width):
    c = browser.new_context(locale="en-GB", viewport={"width": width, "height": 740}, is_mobile=True, has_touch=True)
    c.add_init_script(EXPOSE_MODULES)
    page = c.new_page()
    page.goto(site["url"] + "/?demo")
    page.wait_for_selector("#unlock:not([disabled])")
    assert page.locator("#lock .stairs i").count() == 7
    assert page.locator("#lock h1").inner_text() == "Haushaltsbuch"
    assert page.locator("#unlock").inner_text() == "Open preview" and page.locator("#unlock svg").count() == 1
    r = page.evaluate("""() => { const q = s => document.querySelector(s).getBoundingClientRect();
        document.getElementById('lockinfo').textContent = 'AB12CD34'.repeat(12);
        return {button: q('#unlock'), info: q('#lockinfo'), sentence: q('#lock p'), title: q('#lock h1'),
            w: document.documentElement.scrollWidth,
            background: getComputedStyle(document.getElementById('lock')).backgroundImage,
            html: getComputedStyle(document.documentElement).backgroundColor}; }""")
    assert r["w"] <= width and r["title"]["right"] <= width and r["button"]["height"] == 56
    assert r["title"]["bottom"] <= r["sentence"]["top"] and r["sentence"]["bottom"] <= r["info"]["top"] + 1
    assert r["info"]["bottom"] <= r["button"]["top"]
    assert "linear-gradient" in r["background"] and r["html"] == "rgb(228, 215, 250)"
    page.click("#unlock")
    page.wait_for_timeout(600)
    assert page.evaluate("getComputedStyle(document.documentElement).backgroundColor") == "rgb(255, 255, 255)"
    c.close()


def test_lock_looks_like_the_start_screen(app):
    app.js("showAppLock(false)")
    assert app.page.locator("#applock .stairs i").count() == 7
    assert app.page.locator("#applock [data-act='unlockapp']").inner_text() == "Open with Face ID"
    assert page_colour(app) == "rgb(228, 215, 250)"
    app.js("document.getElementById('applock').remove()")


def test_transaction_sheet_with_large_amount_and_toned_categories(app):
    tid = app.js("state.tx.find(t => !t.k && t.a > 0 && monthKey(t.d) === CUR).id")
    a = app.js(f"state.tx.find(t => t.id === '{tid}').a")
    app.act("edit", id=tid)
    assert norm(app.page.locator("#sheet .ledger .headline").inner_text()) == norm(app.js("v => e2(v)", a))
    n = app.js("active().length")
    assert app.page.locator("#sheet [data-act='bcat'] .kdot svg").count() == n
    assert app.page.locator("#sheet [data-act='bcat'][data-c='rc'] .kdot.t-peach").count() == 1


def test_pot_and_merchant_sheets_show_a_large_number(app):
    bal = app.js("potBal('urlaub')")
    app.act("pot", p="urlaub")
    assert norm(app.page.locator("#sheet h1").inner_text()) == norm(app.js("v => e0(v)", bal))
    app.js("openMerchant('Rewe')")
    app.page.wait_for_timeout(300)
    assert "€" in app.page.locator("#sheet h1").inner_text()
    assert "spent in the last 12 months" in app.page.locator("#sheet").inner_text()
    app.js("closeSheet(); openTransfer()")
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet .amount-input #tamt").count() == 1
