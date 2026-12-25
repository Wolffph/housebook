"""Looking further: tap a merchant from a transaction and from “Where your money goes”."""

# The merchant’s transactions of the last 12 months, without transfers between own accounts and ignored ones
MERCHANT_TX = """m => state.tx.filter(t => merchantOf(t.n).toLowerCase() === m.toLowerCase()
    && t.k !== 'umb' && t.k !== 'ign' && monthKey(t.d) >= addM(CUR, -11))"""


def test_merchant_from_a_transaction(app):
    tid = app.js("state.tx.find(t => t.n === 'Rewe' && !t.k).id")
    app.js("""state.tx.push({id: 'tign', d: TODAY, a: 99, c: 'lm', n: 'Rewe', k: 'ign'},
        {id: 'tumb', d: TODAY, a: 77, c: 'umb', n: 'Rewe voucher', k: 'umb'})""")
    expected = app.js(f"(({MERCHANT_TX})('Rewe')).length")
    total = app.js(f"(({MERCHANT_TX})('Rewe')).reduce((s, t) => s + t.a, 0)")
    app.go("month")
    app.act("edit", id=tid)
    app.page.click(".sheet [data-act='merchant']")
    assert app.page.locator("#sheet-title").inner_text() == "Rewe"
    sheet = app.page.locator(".sheet").inner_text()
    assert f"{expected} transactions" in sheet and "on average" in sheet and "a month" in sheet
    rows = app.page.locator(".sheet [data-act='edit']")
    assert rows.count() == expected
    assert app.page.locator(".sheet [data-id='tign'], .sheet [data-id='tumb']").count() == 0
    months = app.js("merchantMonths('Rewe')")
    assert len(months["vals"]) == 12 and abs(sum(months["vals"]) - total) < 0.01
    # A transaction opens the transaction sheet as usual
    rows.first.click()
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet-title").inner_text() == "Transaction"


def test_merchant_from_breakdown_and_fixed_payment(app):
    app.go("month")
    app.page.click("#view [data-act='breakdown']")
    app.page.wait_for_timeout(300)
    name = app.page.locator(".sheet [data-act='merchant'] .t1").first.inner_text()
    app.page.locator(".sheet [data-act='merchant']").first.click()
    app.page.wait_for_timeout(300)
    assert app.page.locator("#sheet-title").inner_text() == name
    app.act("close")
    app.act("txk", id="b2")  # a fixed cost with a merchant
    app.page.click(".sheet [data-act='merchant']")
    assert app.page.locator("#sheet-title").inner_text() == "City"
