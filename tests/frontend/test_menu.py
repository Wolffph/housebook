"""The “Something else” menu when confirming is short: one-line entries, ignoring is one row with two buttons."""


def test_more_menu_is_short(app):
    app.act("pmore", id="pf1")
    sheet = app.page.locator("#sheet")
    assert sheet.locator(".opts .t2").count() == 0  # no subtitles
    assert sheet.locator(".opts > .row").count() <= 6
    assert sheet.locator('[data-act="pas"][data-k="ign"]').inner_text().strip() == "Just this one"
    assert sheet.locator('[data-act="pm-ignall"]').inner_text().strip() == "Always"
    assert sheet.locator(".opts").bounding_box()["height"] < 320


def test_ignoring_works(app):
    app.act("pmore", id="pf7")
    app.page.locator('#sheet [data-act="pas"][data-k="ign"]').click()
    app.page.wait_for_timeout(300)
    assert app.js("state.tx.find(t => t.id === 'pf7').k") == "ign"
    app.act("pmore", id="pf1")
    app.page.locator('#sheet [data-act="pm-ignall"]').click()
    app.page.wait_for_timeout(300)
    assert app.js("state.pending.some(p => p.id === 'pf1')") is False


def test_income_menu_is_short_too(app):
    app.act("pmore", id="pf6")
    sheet = app.page.locator("#sheet")
    assert sheet.locator(".opts .t2").count() == 0
    assert "One-off income" in sheet.inner_text()
