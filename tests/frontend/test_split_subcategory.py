"""Split a suggestion right away and pick a subcategory by hand."""


def test_splitting_a_suggestion_confirms_it(app):
    # pf1 is Edeka, suggested as groceries
    app.act("pmore", id="pf1")
    assert app.page.locator('#sheet [data-act="pm-split"]').count() == 1
    app.page.locator('#sheet [data-act="pm-split"]').click()
    app.page.wait_for_timeout(400)
    assert app.js("state.pending.some(p => p.id === 'pf1')") is False
    assert app.js("state.tx.find(t => t.id === 'pf1').c") == "lm"
    assert app.js("draft && draft.type") == "split" and app.js("draft.id") == "pf1"
    app.act("undo")
    assert app.js("state.pending.some(p => p.id === 'pf1')")


def test_splitting_is_offered_only_for_categorised_expenses(app):
    app.act("pmore", id="pf6")  # a refund, not an expense
    assert app.page.locator('#sheet [data-act="pm-split"]').count() == 0


def test_subcategory_by_hand(app):
    tid = app.js("state.tx.find(t => t.c === 'rc' && !t.k && !t.of && t.a > 0).id")
    app.act("edit", id=tid)
    chips = app.page.locator('#sheet [data-act="bsub"]')
    names = [c.inner_text() for c in chips.all()]
    assert "None" in names and "Café & snacks" in names
    app.page.locator('#sheet [data-act="bsub"]', has_text="Café & snacks").click()
    app.page.locator("#save").click()
    app.page.wait_for_timeout(300)
    sub = app.js(f"state.tx.find(t => t.id === '{tid}').sub")
    assert sub == app.js("catOf('rc').subs.find(s => s.name === 'Café & snacks').id")
    # A category without subcategories offers no choice
    app.act("edit", id=tid)
    app.page.locator('#sheet [data-act="bcat"][data-c="hd"]').click()
    assert app.page.locator('#sheet [data-act="bsub"]').count() == 0


def test_subcategory_by_hand_survives_same_category_and_splitting(app):
    tid = app.js("state.tx.find(t => t.c === 'rc' && !t.k && !t.of && t.a > 20).id")
    cafe = app.js("catOf('rc').subs.find(s => s.name === 'Café & snacks').id")
    app.act("edit", id=tid)
    app.page.locator('#sheet [data-act="bsub"]', has_text="Café & snacks").click()
    app.page.locator('#sheet [data-act="bcat"][data-c="rc"]').click()  # the same category again
    app.page.locator("#save").click()
    app.page.wait_for_timeout(300)
    assert app.js(f"state.tx.find(t => t.id === '{tid}').sub") == cafe
    # Splitting with the same category for the rest keeps the subcategory
    app.js(f"openSplit('{tid}'); draft.parts = [{{a: '5', c: 'lm', n: ''}}]; saveSplit()")
    app.page.wait_for_timeout(300)
    assert app.js(f"state.tx.find(t => t.id === '{tid}').sub") == cafe


def test_renaming_picks_subcategory_by_keyword(app):
    tid = app.js("state.tx.find(t => t.c === 'rc' && !t.k && !t.of && !t.sub && t.a > 0).id")
    app.act("edit", id=tid)
    app.page.fill("#note", "Lieferando")
    app.page.locator("#save").click()
    app.page.wait_for_timeout(300)
    assert app.js(f"state.tx.find(t => t.id === '{tid}').sub") == app.js("subcategoryFor('rc', 'Lieferando')")
