"""The settings page and its sheets, with invented demo data on 12 November 2026."""

from conftest import open_app
from helpers import norm, sheet_after, text


def test_page_shows_the_reserve_and_every_entry(app):
    app.go("settings")
    v = app.page.locator("#view")
    assert v.locator(".top-line .place").inner_text() == "Settings"
    assert v.locator(".top-line [data-act='closeOverlay']").get_attribute("aria-label") == "Close"
    assert norm(v.locator("h1").inner_text()) == "€5,000"
    assert v.locator(".sentence").inner_text() == "always stays in the account as your reserve."
    for act in (
        "banklink",
        "merchants",
        "catlist",
        "reserve",
        "push",
        "datasheet",
        "privacy",
        "aiinfo",
        "news",
        "appinfo",
    ):
        assert v.locator(f".row[data-act='{act}']").count() == 1, act
    assert v.locator(".row[href='#month/flow']").count() == 1
    assert v.locator(".group .row .sym").count() == v.locator(".group .row").count() > 9
    assert v.locator(".row[data-act='catlist'] .amt").inner_text() == str(app.js("active().length"))
    assert app.js("VERSION") in v.locator(".row[data-act='appinfo']").inner_text()
    assert v.locator(".row[data-act='push']").get_attribute("aria-label") == "Notifications, off"
    assert v.locator(".row[data-act='push'] .tgl").count() == 1
    # the preview offers neither Face ID nor signing out
    assert (
        v.locator("[data-act='lockon'], [data-act='lockoff'], [data-act='logout'], [data-act='test-person']").count()
        == 0
    )


def test_every_state_stays_reachable(app):
    app.js("""localStorage.setItem('hb.push', '1'); setAppMode('live'); Auth.user = () => 'person@example.com';
        Auth.testName = () => 'test'; Auth.usingTest = () => false; location.hash = '#settings'; rerender()""")
    app.page.wait_for_timeout(300)
    v = app.page.locator("#view")
    assert v.locator(".row[data-act='push']").get_attribute("aria-label") == "Notifications, on"
    face = v.locator("[data-act='lockon'][role='switch']")
    assert face.get_attribute("aria-checked") == "false" and "Face ID on opening" in face.inner_text()
    assert v.locator("[data-act='test-person']").count() == 1 and v.locator("[data-act='logout']").count() == 1
    assert "person@example.com" in v.inner_text()
    app.js("localStorage.setItem('hb.lock', '{}'); Auth.usingTest = () => true; rerender()")
    assert v.locator("[data-act='lockoff']").get_attribute("aria-checked") == "true"
    assert v.locator("[data-act='testreset']").count() == 1
    assert "test person" in v.inner_text()
    app.js("localStorage.removeItem('hb.lock'); localStorage.removeItem('hb.push'); setAppMode('demo')")


def test_bank_row_warns_when_the_consent_expires(app):
    """The status is in the bank sheet; the list only mentions it when there is something to do"""
    app.js("state.sync = {at: Date.now() / 1000, valid_until: '2027-02-03'}; location.hash = '#settings'; rerender()")
    app.page.wait_for_timeout(250)
    row = app.page.locator(".row[data-act='banklink']")
    assert row.locator(".t2").count() == 0
    row.click()
    app.page.wait_for_timeout(350)
    sheet = text(app, ".sheet")
    assert "today at 10:30" in sheet and "Consent valid until 3 February" in sheet
    app.js("closeSheet(); state.sync.valid_until = '2026-11-20'; rerender()")
    assert "expires in 8 days" in app.page.locator(".row[data-act='banklink'] .t2").inner_text()
    app.js("state.sync.valid_until = '2026-11-01'; rerender()")
    assert "expired" in app.page.locator(".row[data-act='banklink'] .t2").inner_text()


def test_no_sheet_opens_the_keyboard_or_names_former_pages(app):
    app.go("settings")
    former = (
        "under Expenses",
        "under Plan",
        "Expenses page",
        "Plan page",
        "under Debt",
        "Bottom line",
        "Today page",
        "Analysis ",
    )
    for code in (
        "openCategoryList()",
        "openCategory('lm')",
        "openMerchants()",
        "openDataSheet()",
        "openPrivacy()",
        "openAppInfo()",
        "openPush()",
        "openBankLink()",
    ):
        sheet_after(app, code)
        assert app.js("!['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)"), code
        sheet = app.page.locator(".sheet").inner_text()
        assert not any(name in sheet for name in former), code
    assert "on the device" in app.js("openPrivacy(), document.getElementById('sheet').innerText")


def test_nothing_sticks_out_at_360(browser, site):
    a = open_app(browser, site, viewport={"width": 360, "height": 740}, is_mobile=True, has_touch=True)
    try:
        a.go("settings")
        assert a.js("document.documentElement.scrollWidth <= 360")
        for code in (
            "openCategoryList()",
            "openCategory('kp')",
            "openCategory(null)",
            "openMerchants()",
            "openDataSheet()",
            "openPrivacy()",
            "openPush()",
            "openAppInfo()",
            "openBankLink()",
            "openDebt()",
        ):
            sheet_after(a, code)
            assert a.js(
                "(() => { const s = document.getElementById('sheet'); return s.scrollWidth <= s.clientWidth; })()"
            ), code
        assert a.errors == []
    finally:
        a.page.context.close()
