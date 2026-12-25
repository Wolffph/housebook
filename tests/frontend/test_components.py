"""The shared building blocks of the interface and what several pages calculate. All with invented data."""

import pytest
from conftest import open_app

# Builds HTML from an expression and describes its first element
DOM = """code => { const t = document.createElement('template'); t.innerHTML = eval(code);
    const e = t.content.firstElementChild;
    return {tag: e.tagName.toLowerCase(), cls: e.className, text: e.textContent, html: e.outerHTML,
      b: t.content.querySelectorAll('b').length,
      attrs: Object.fromEntries([...e.attributes].map(a => [a.name, a.value]))}; }"""


def dom(app, code):
    return app.js(DOM, code)


def texts(app, code, selector):
    return app.js(
        """([code, sel]) => { const t = document.createElement('template'); t.innerHTML = eval(code);
        return [...t.content.querySelectorAll(sel)].map(e => e.textContent); }""",
        [code, selector],
    )


# ---------- Building blocks ----------
def test_hero_number_lets_euro_sign_and_cents_recede(app):
    r = dom(app, "'<h1>' + heroNumber(8189.4, true) + '</h1>'")
    assert r["text"] == "€8,189.40" and '<i class="c">€</i>8,189<i class="c">.40</i>' in r["html"]
    r = dom(app, "'<h1>' + heroNumber(526.3) + '</h1>'")
    assert r["text"] == "€526" and '<i class="c">€</i>526' in r["html"]
    assert app.js("heroNumber(-45.6)").startswith('−<i class="c">€</i>46')
    zero = '<i class="c">€</i>0'
    assert app.js("heroNumber(-0.2)").startswith(zero) and app.js("heroNumber(-0.004, true)").startswith(zero)


@pytest.mark.parametrize(
    "headline, size",
    [
        ("heroNumber(8189.4, true)", ""),
        ("'12345678901'", ""),
        ("'123456789012'", "medium"),
        ("'1234567890123456'", "medium"),
        ("'Yes, from 28 March'", "long"),
        ("'<span>Yes &amp; no</span>'", ""),
    ],
)
def test_masthead_picks_the_size_by_length(app, headline, size):
    cls = app.js(f"""(() => {{ const t = document.createElement('template'); t.innerHTML = masthead({headline});
        return t.content.querySelector('h1').className; }})()""")
    assert cls.split() == ["headline"] + ([size] if size else [])


def test_masthead_with_sentence_and_redrawing(app):
    assert texts(app, "masthead('12', 'A <b>sentence</b>.')", ".sentence") == ["A sentence."]
    assert texts(app, "masthead('12')", ".sentence") == []
    r = app.js("""(() => { view.innerHTML = masthead('1', 'Two lines<br>Sentence<br>one more', {id: 'probe'});
        const k = document.getElementById('probe'), h = k.offsetHeight;
        redrawMasthead('probe', masthead('Now a long sentence as a number'));
        return {h, after: document.getElementById('probe').offsetHeight,
            heads: view.querySelectorAll('header').length, cls: k.querySelector('h1').className}; })()""")
    assert r["heads"] == 1 and r["after"] >= r["h"] and "long" in r["cls"]


def test_top_bar(app):
    bar = "topBar('Current account', roundButton('search', 'Search', 'data-act=\"searchOpen\"'), '€8,189')"
    assert texts(app, bar, ".place") == ["Current account"] and texts(app, bar, ".mini") == ["€8,189"]
    assert dom(app, bar)["cls"].split()[0] == "top-line"
    assert len(texts(app, bar, ".right button.round[aria-label='Search']")) == 1
    a = dom(app, "roundButton('sliders', 'Settings', 'href=\"#settings\"')")
    assert a["tag"] == "a" and a["attrs"]["aria-label"] == "Settings" and a["cls"] == "round"


def test_row_with_tile_letter_and_arrow_rule(app):
    row = "listRow({t: 'Rent', sym: 'rent', tone: 'rose', a: 'data-act=\"x\"', v: '€1'})"
    assert len(texts(app, row, ".sym.t-rose svg")) == 1 and texts(app, row, ".chev") == []  # no arrow with an amount
    assert "with-icon" in dom(app, row)["cls"].split()
    assert len(texts(app, "listRow({t: 'Rent', a: 'data-act=\"x\"'})", ".chev")) == 1  # a target without an amount
    assert texts(app, "listRow({t: 'Rent'})", ".chev") == []
    assert texts(app, "listRow({t: 'Rent', href: '#account', noChevron: true})", ".chev") == []
    assert texts(app, "listRow({t: 'Shop', mono: ' bakery'})", ".sym.mono") == ["B"]
    assert len(texts(app, "listRow({t: 'Rent', sym: 'rent'})", ".sym")) == 1
    assert dom(app, "iconTile('lm', 'sage')")["cls"] == "sym t-sage" and dom(app, "iconTile('lm')")["cls"] == "sym"
    m = dom(app, "monoTile('<b>x</b>')")
    assert m["text"] == "<" and m["b"] == 0


@pytest.mark.parametrize("label", ["Done", "Cancel", "Close"])
def test_sheet_head_with_x(app, label):
    head = f"head('Title', '{label}')"
    assert texts(app, head, "h2") == ["Title"]
    assert texts(app, head, f"button.round[aria-label='{label}'][data-act='close'] svg") == [""]
    assert texts(app, head, ".pill") == []


def test_sheet_head_with_pill(app):
    head = "head('Split', 'Leave as is', 'data-act=\"verify\"')"
    assert texts(app, head, "button.pill[data-act='verify']") == ["Leave as is"] and texts(app, head, ".round") == []


def test_notice_card(app):
    card = "notice({num: 3, t: '<b>New</b>', s: 'a & b', a: 'data-act=\"verify\"'})"
    r = dom(app, card)
    assert r["tag"] == "button" and r["cls"] == "notice" and r["b"] == 0
    assert "<b>New</b>" in r["text"] and "a & b" in r["text"]
    assert texts(app, card, ".num") == ["3"] and len(texts(app, card, ".chev")) == 1
    assert len(texts(app, "notice({sym: 'clock', t: 'x', a: ''})", ".sym svg")) == 1


def test_slider(app):
    code = """slider({id: 'r', min: 0, max: 200, step: 10, value: 50, tickMark: 150,
        leftText: '€0', tickLabel: 'Average', rightText: '<b>200</b>', label: 'Budget'})"""
    r = app.js(f"""(() => {{ view.innerHTML = {code}; const i = document.getElementById('r');
        const before = i.style.getPropertyValue('--f'); i.value = 100;
        i.dispatchEvent(new Event('input', {{bubbles: true}}));
        return {{type: i.type, label: i.getAttribute('aria-label'), before, after: i.style.getPropertyValue('--f'),
            scale: view.querySelector('.scale').textContent,
            tickMark: view.querySelector('.tick').style.getPropertyValue('--m'),
            b: view.querySelectorAll('b').length}}; }})()""")
    assert r["type"] == "range" and r["label"] == "Budget" and r["before"] == "25%" and r["after"] == "50%"
    assert r["tickMark"] == "0.75" and r["scale"] == "€0Average<b>200</b>" and r["b"] == 0


def test_select_row(app):
    code = "selectLine({t: 'Counts towards', id: 'wz', opts: [['a', '<b>Alpha</b>'], ['b', 'Beta']], value: 'a'})"
    r = app.js(f"""(() => {{ view.innerHTML = {code}; const s = document.getElementById('wz'),
        shown = view.querySelector('.select-row .value'); const before = shown.textContent; s.value = 'b';
        s.dispatchEvent(new Event('change', {{bubbles: true}}));
        return {{before, after: shown.textContent, b: view.querySelectorAll('b').length,
            label: s.getAttribute('aria-label')}}; }})()""")
    assert r == {"before": "<b>Alpha</b>", "after": "Beta", "b": 0, "label": "Counts towards"}


def test_chart_text_and_step_line(app):
    t = app.js("svgText(10, 20.04, '<b>', {a: 'middle', g: 15, w: 600, f: 'ink'})")
    assert "&lt;b&gt;" in t and 'text-anchor="middle"' in t and "fill:var(--ink)" in t
    assert "font-size:15px" in t and "font-weight:600" in t
    assert "fill:var(--ink2)" in app.js("svgText(0, 0, 'x')")
    # a small change as a slope, a jump with rounded corners
    d = app.js("stepPath([[0, 100], [10, 102], [20, 50]])")
    assert d.startswith("M0.0 100.0L10.0 102.0L") and d.count("Q") == 2 and d.endswith("Q20.0 50.0 25.0 50.0")


# ---------- Transactions and the day list ----------
ROW = """([t, o]) => { const e = document.createElement('template'); e.innerHTML = txRow(t, o || undefined);
    const r = e.content.firstElementChild, q = s => r.querySelector(s);
    return {sym: q('.sym').className, graphic: q('.sym').innerHTML, t1: q('.t1').textContent,
      t2: q('.t2').textContent, amt: q('.amt').textContent, cls: q('.amt').className.trim(),
      dot: [...r.querySelectorAll('.new-dot')].map(n => n.getAttribute('aria-label')),
      b: e.content.querySelectorAll('b').length}; }"""
TX = {"id": "x1", "d": "2026-11-10", "a": 54.2, "c": "lm", "n": "<b>Shop</b>"}


def tx_row(app, o=None, **t):
    return app.js(ROW, [{**TX, **t}, o])


def icon(app, name_code):
    return app.js(f"""(() => {{ const e = document.createElement('template'); e.innerHTML = ico({name_code}, 22);
        return e.innerHTML; }})()""")


def test_transaction_row_with_tile_and_sign(app):
    r = tx_row(app)
    assert r["sym"] == f"sym t-{app.js('tone(`lm`)')}" and r["graphic"] == icon(app, "categoryIcon('lm')")
    assert r["amt"] == "−€54.20" and r["cls"] == "amt" and r["t1"] == "<b>Shop</b>" and r["b"] == 0 and r["dot"] == []
    r = tx_row(app, a=-45)
    assert r["amt"] == "+€45.00" and r["cls"] == "amt"


def test_transaction_row_new_and_with_date(app):
    date = app.js("formatShortDate('2026-11-10')") + ", "
    r = tx_row(app, {"isNew": True, "showDate": True})
    assert r["dot"] == ["new"] and r["t2"].startswith(date)
    assert not tx_row(app)["t2"].startswith(date)


def test_transaction_row_for_fixed_payment_loan_income_and_no_category(app):
    p = app.js("state.items.find(p => p.g === 'fix').id")
    r = tx_row(app, k="fix", p=p, c=None)
    assert r["sym"] == "sym" and r["graphic"] == icon(app, f"itemIcon(itemOf('{p}'))") and r["amt"].startswith("−")
    r = tx_row(app, k="fix", l=app.js("state.loans[0].id"), c=None)
    assert r["sym"] == "sym" and r["graphic"] == icon(app, "loanIcon(state.loans[0])")
    income = app.js("state.items.find(p => p.g === 'in').id")
    r = tx_row(app, k="in", p=income, c=None)
    assert r["sym"] == "sym t-blue" and r["graphic"] == icon(app, f"itemIcon(itemOf('{income}'))")
    assert r["amt"].startswith("+")
    r = tx_row(app, k="al", c=None)
    assert r["sym"] == "sym" and r["graphic"] == icon(app, "'receipt'")


def test_transfer_and_upcoming_rows(app):
    transfer = "transferRow({id: 'u1', d: '2026-11-10', a: 200, n: '<b>Rate</b>', from: '', to: livePots()[0].id})"
    assert len(texts(app, transfer, ".sym.t-mint svg")) == 1 and texts(app, transfer, ".amt") == ["€200.00"]
    assert texts(app, transfer, ".amt.muted") == [] and texts(app, transfer, ".t1") == ["<b>Rate</b>"]
    upcoming = "upcomingRow({id: 'v1', d: '2026-11-20', a: 80, c: 'lm', n: '<b>Barbecue</b>'}, new Map())"
    assert len(texts(app, upcoming, ".sym.t-sage svg")) == 1 and texts(app, upcoming, ".amt") == ["−€80.00"]
    assert texts(app, upcoming, ".amt.muted") == [] and texts(app, upcoming, "b") == []


def test_day_heading(app):
    heading = "h2 span, h2 small"
    assert texts(app, "dayHeader('2026-11-12', -341.6)", heading) == ["Today", "−€342"]
    assert texts(app, "dayHeader('2026-11-11', 50)", heading) == ["Yesterday", "+€50"]
    assert texts(app, "dayHeader('2026-11-10', null)", heading) == ["Tuesday, 10 November"]
    assert texts(app, "dayHeader('2025-12-30', null)", "h2 span") == ["Tuesday, 30 December 2025"]


def test_day_list_with_totals(app):
    code = """dayList([{d: '2026-11-12', a: -20, html: '<i>a</i>'}, {d: '2026-11-12', a: 5, html: '<i>b</i>'},
        {d: '2026-11-12', a: null, html: '<i>c</i>'}, {d: '2026-11-11', a: null, html: '<i>d</i>'},
        {d: '2026-11-10', a: 0, html: '<i>e</i>'}, {d: '2026-11-12', a: -1, html: '<i>f</i>'}])"""
    assert texts(app, code, "h2 span") == ["Today", "Yesterday", "Tuesday, 10 November", "Today"]
    assert texts(app, code, "h2 small") == ["−€15", "−€1"] and "".join(texts(app, code, "i")) == "abcdef"
    assert app.js("dayList([])") == ""


# ---------- Calculating ----------
def test_leftover(app):
    r = app.js("""(() => { const L = buildTimeline(), k = addM(CUR, 3), v = addM(CUR, -1);
        return {future: leftover(k, L), diff: monthChange(L, 3), past: leftover(v),
        bal: endBalance(v) - endBalance(addM(v, -1)),
          current: leftover(CUR), currentBal: endBalance(CUR) - endBalance(v), tooEarly: leftover(firstActual()),
          before: leftover(addM(firstActual(), -3)), tooFar: leftover(addM(CUR, TIMELINE_AHEAD + 1))}; })()""")
    assert r["future"] == pytest.approx(r["diff"]) and r["past"] == pytest.approx(r["bal"])
    assert r["current"] == pytest.approx(r["currentBal"])
    assert r["tooEarly"] is None and r["before"] is None and r["tooFar"] is None
    assert app.js("(() => { state.actual = {}; return leftover(addM(CUR, -1)); })()") is None


def test_free_money_on_paydays(app):
    r = app.js("""(() => { const L = buildTimeline(), F = freeSeries(L), days = affordDays('buy');
        return {n: F.length, first: F[0], h: L.today, expected: Math.max(0, freeAt(L, L.today)), i: F.map(x => x.i),
          days: days.slice(0, 7), d: F.every(x => x.d === L.days[x.i]),
          v: F.every(x => x.v === Math.max(0, freeAt(L, x.i))), three: freeSeries(L, 3).length}; })()""")
    assert r["n"] == 7 and r["three"] == 3 and r["first"]["i"] == r["h"] and r["first"]["v"] == r["expected"]
    assert r["i"] == r["days"] and r["d"] and r["v"]


def test_a_preview_leaves_everything_as_it_was(app):
    r = app.js("""(() => {
        const reserve = state.reserve, line = {tickMark: 1}, balances = new Map([['x', 1]]);
        setTimelineCache(line); setBalanceCache(balances);
        const change = () => { state.reserve = reserve + 500; return () => { state.reserve = reserve; }; };
        const inside = preview(change, () => ({r: state.reserve,
          isFresh: timelineCache !== line && balanceCache !== balances && balanceCache.size === 0,
          freeAt: freeSeries(buildTimeline())[0].v}));
        let error = '';
        try { preview(change, () => { throw new Error('broken'); }); } catch (e) { error = e.message; }
        const out = {inside, error, r: state.reserve === reserve,
          line: timelineCache === line && Object.keys(line).join() === 'tickMark',
          balances: balanceCache === balances && balances.size === 1};
        setTimelineCache(null); setBalanceCache(null);
        return {...out, reserve, freeAt: freeSeries(buildTimeline())[0].v}; })()""")
    assert r["inside"]["r"] == r["reserve"] + 500 and r["inside"]["isFresh"] and r["error"] == "broken"
    assert r["r"] and r["line"] and r["balances"]
    assert r["inside"]["freeAt"] <= r["freeAt"]


# ---------- Navigation ----------
def address(app):
    return app.js("location.hash")


def test_an_unknown_address_shows_the_account(app):
    app.go("month")
    app.go("nowhere")
    assert app.page.locator(".tab[data-tab='account'][aria-current='page']").count() == 1


def test_tab_bar(app):
    assert app.page.locator(".tabbar .tab").all_inner_texts() == ["Account", "Month", "Wealth"]
    app.page.click(".tabbar [data-act='canAfford']")
    app.page.wait_for_timeout(400)
    assert "Can I afford it?" in app.page.locator(".sheet h2").first.inner_text()


def test_switching_between_budget_and_cash_flow(app):
    app.go("month")
    assert app.page.locator("#view [data-act='monthView'][aria-pressed='true']").inner_text() == "Budget"
    length = app.js("history.length")
    app.page.click("#view [data-act='monthView'][data-v='flow']")
    assert address(app) == "#month/flow" and app.page.locator("#plan-month").count() == 1
    assert app.js("history.length") == length
    app.page.click("#view [data-act='monthView'][data-v='']")
    assert address(app) == "#month" and app.page.locator("#plan-month").count() == 0
    r = app.js("Object.keys(flowPart(addM(CUR, 2))).sort()")
    assert r == ["headline", "lowerPart", "sentence", "upper"]


def is_overlay(app):
    return app.js("document.body.classList.contains('overlay')")


def close_overlay(app):
    app.page.click("#view .top-line [aria-label='Close']")
    app.page.wait_for_timeout(450)


def test_overlay_has_an_x_and_no_tab_bar(app):
    app.go("wealth")
    assert not is_overlay(app) and app.page.locator(".tabbar").is_visible()
    app.go("settings")
    assert is_overlay(app) and app.page.locator(".tabbar").is_hidden() and app.page.locator(".tabbar-fade").is_hidden()
    close_overlay(app)
    assert address(app) == "#wealth" and not is_overlay(app)


def test_overlays_lead_the_way_back(app):
    app.go("month")
    app.go("category/lm")
    app.go("settings")
    close_overlay(app)
    assert address(app) == "#category/lm"
    close_overlay(app)
    assert address(app) == "#month"
    # back in the browser counts like the X: no loop afterwards
    app.go("account")
    app.go("category/lm")
    app.go("year")
    app.js("history.back()")
    app.page.wait_for_timeout(450)
    assert address(app) == "#category/lm"
    close_overlay(app)
    assert address(app) == "#account"


@pytest.mark.parametrize(
    "start, parent", [("category/lm", "#month"), ("year", "#month"), ("search", "#account"), ("settings", "#account")]
)
def test_overlay_opened_directly_closes_to_its_parent(browser, site, start, parent):
    a = open_app(browser, site)
    a.js(f"history.replaceState(null, '', '#{start}'); backStack.length = 0; state.route = null; route()")
    a.page.wait_for_timeout(300)
    close_overlay(a)
    assert address(a) == parent and a.errors == []
    a.page.context.close()


def test_top_bar_sticks_and_turns_to_glass(app):
    app.go("account")
    assert app.js("!document.documentElement.classList.contains('scrolled')")
    app.js("scrollTo(0, 400)")
    app.page.wait_for_timeout(300)
    assert app.js("document.documentElement.classList.contains('scrolled')")
    assert app.js("document.querySelector('#view > .top-line').getBoundingClientRect().top") == pytest.approx(0, abs=1)
    app.go("wealth")
    assert app.js("!document.documentElement.classList.contains('scrolled')")


def test_toast_with_tick_and_undo(app):
    app.js("toast('<b>Saved</b>', () => {})")
    t = app.page.locator("#toast")
    assert t.inner_text().split("\n") == ["<b>Saved</b>", "Undo"] and t.locator("svg").count() == 1


def test_nothing_sticks_out_even_when_narrow(browser, site):
    a = open_app(browser, site, viewport={"width": 360, "height": 740}, is_mobile=True, has_touch=True)
    for r in ["account", "month", "month/flow", "wealth", "category/lm", "search", "settings"]:
        a.go(r)
        assert a.js("document.documentElement.scrollWidth") <= 360, r
    a.page.context.close()
