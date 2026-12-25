"""Cash flow: where the money comes from and goes, the flow picture, the calculation of the month and “Your plan”; the
year page and the sheets for plans and contracts. Invented demo data on 12 November 2026."""

import re
from itertools import pairwise

import pytest
from conftest import PHONE, open_app
from helpers import norm

# Everything that can shift a column: upcoming amounts (also incoming), a late booking, an extra repayment, loan end
ALL_SHIFTS = """state.upcoming.push({id: 'vm_a', d: '2027-02-10', a: 740, n: 'Dentist', c: 'gk'},
    {id: 'vm_b', d: '2027-07-05', a: -300, n: 'Repayment to me'});
  state.tx.push({id: 't_late', d: '2026-12-03', a: 33.4, n: 'Example Market', c: 'lm', s: 'bank'});
  state.loans[0].extras = [{m: '2027-01', a: 1500}];
  state.loans.push(
    {id: 'l_short', name: 'Short loan', bal: 250, asOf: '2026-10', rate: 100, til: 100, extras: []});
  rerender();"""


def open_page(app, route="month/flow"):
    """Opens the page and waits for the transition, otherwise a tap misses the picture."""
    app.go(route)
    app.page.wait_for_timeout(500)


def js(app, code):
    return app.js("(() => { " + code + " })()")


def amount(text):
    """The “+€3,480.50” of a row as a number"""
    sign, digits = re.findall(r"([+−-]?)€([\d,]+(?:\.\d\d)?)", text)[-1]
    return (-1 if sign in ("−", "-") else 1) * float(digits.replace(",", ""))


def columns(app):
    return js(
        app,
        """const L = buildTimeline();
        return oneTo(12).map(q => L.balances[L.monthEnds[q]] - L.balances[L.monthEnds[q - 1]]);""",
    )


def top_rows(app):
    """Top rows of the calculation with their value, without sum, balance and expanded single items"""
    return app.js("""[...document.querySelectorAll('#plan-month > .row[data-a]:not(.sum)')]
        .map(r => [r.dataset.g || r.innerText, +r.dataset.a, r.querySelector('.amt').innerText])""")


def select_month(app, offset):
    js(app, f"state.month = addM(CUR, {offset}); rerender();")


# further data states for the split into groups
ONE_OFFS = """planOf('fh').outliers.push({m: '2027-03', a: 9000, note: 'Sofa'});
  planOf('mo').outliers.push({m: '2027-03', a: 600, note: ''}, {m: '2027-07', a: 2000, note: ''});
  itemOf('p_wohnen').contracts.push({id: 'v_year', name: 'Annual fee', a: 1000, every: 12, day: 1, anchor: '2027-03'},
    {id: 'v_half', name: 'Half-year fee', a: 90, every: 6, day: 15, anchor: '2027-05'});
  rerender();"""
# in March (with the bonus) two one-off expenses that still leave something over
RARE = """itemOf('p_wohnen').contracts.push(
    {id: 'v_year', name: 'Annual fee', a: 400, every: 12, day: 1, anchor: '2027-03'});
  planOf('mo').outliers.push({m: '2027-03', a: stageFor('mo', '2027-03') + 300, note: 'Tyres'}); rerender();"""
TRANSFERS = """const pot = livePots()[0].id;
  state.potTx.push({id: 'u_1', pot, d: '2026-12-02', a: 700, k: 'transfer', giro: true},
    {id: 'u_2', pot, d: '2027-01-04', a: -450, k: 'transfer', giro: true},
    {id: 'u_3', pot, d: '2026-09-04', a: 300, k: 'transfer', giro: true});
  rerender();"""
BOOKED = """state.tx.push(
    {id: 't_rent', d: '2026-11-02', a: 820, n: 'Example Lettings', k: 'fix', p: 'p_wohnen', v: 'v_miete',
      for: '2026-12', s: 'bank'},
    {id: 't_big', d: '2027-01-03', a: 640, n: 'Example Market', c: 'lm', s: 'bank'},
    {id: 't_credit', d: '2027-02-03', a: -4000, n: 'Example Market', c: 'lm', s: 'bank'},
    {id: 't_credit2', d: '2026-10-03', a: -5000, n: 'Example Market', c: 'lm', s: 'bank'});
  rerender();"""
SHORTFALL = """planOf('fh').outliers.push({m: '2026-11', a: 30000, note: ''}, {m: '2027-04', a: 30000, note: ''});
  rerender();"""
SPLIT_SALARY = """const x = state.items.find(p => p.g === 'in'), v = (x.contracts || [])[0];
  if (v){ v.split = {fix: 3000, rest: 'p_overtime'}; } rerender();"""
EMPTY = """state.items = []; state.loans = []; state.tx = []; state.upcoming = []; state.pending = []; state.potTx = [];
  rerender();"""

CHECK_SIDES = """const out = [], c = v => Math.round(v * 100);
  range(firstActual(), addM(CUR, 12)).forEach(k => {
    const u = leftover(k), F = flowData(k);
    if (u == null){ if (F) out.push([k, 'data without leftover']); return; }
    const groups = F.groupList.reduce((s, g) => s + c(g.a), 0);
    if (c(F.incoming) + c(F.drawn) !== groups + Math.max(0, c(F.rest)))
      out.push([k, 'left and right', F.incoming, F.drawn, groups / 100, F.rest]);
    if (c(F.rest) !== c(u)) out.push([k, 'rest', F.rest, u]);
    if (F.incoming < 0 || F.drawn < 0 || F.groupList.some(g => !(g.a > 0))) out.push([k, 'negative']);
    if (c(F.inflow.reduce((s, x) => s + x.a, 0)) !== c(F.incoming)) out.push([k, 'inflow']);
  });
  return out;"""


@pytest.mark.parametrize(
    "setup",
    [
        "",
        ALL_SHIFTS,
        ONE_OFFS,
        TRANSFERS,
        BOOKED,
        SHORTFALL,
        SPLIT_SALARY,
        EMPTY,
        ALL_SHIFTS + ONE_OFFS + TRANSFERS + BOOKED,
    ],
    ids=["demo", "upcoming", "one-off", "transfers", "booked", "shortfall", "split-salary", "empty", "everything"],
)
def test_both_sides_add_up_to_the_cent_in_every_month(app, setup):
    open_page(app)
    js(app, setup)
    assert js(app, CHECK_SIDES) == []


def groups(app, offset):
    return js(app, f"return flowData(addM(CUR, {offset})).groupList.map(g => [g.g, g.name, g.a, g.sub, g.act]);")


def test_one_off_expenses_are_rare_contracts_and_large_single_amounts(app):
    open_page(app)
    js(app, ONE_OFFS)
    march = groups(app, 4)  # one-offs of €9,000 and €600, annual fee €1,000
    special = [g for g in march if g[0] == "special"]
    assert special[0][1] == "Sofa" and norm(special[0][3]) == "only in March" and "data-act" in special[0][4]
    assert "Annual fee" in [g[1] for g in special] and len(special) == 3
    # a small half-year fee and a small one-off stay with their group
    without, with_fee = (next(g[2] for g in groups(app, q) if g[0] == "fix") for q in (5, 6))
    assert "Half-year fee" not in [g[1] for g in groups(app, 6)] and with_fee - without == pytest.approx(90)
    js(
        app,
        "planOf('lm').outliers.push({m: '2027-03', a: stageFor('lm', '2027-03') + 100, note: 'Minor'}); rerender();",
    )
    assert "Minor" not in [g[1] for g in groups(app, 4)]
    js(app, "planOf('rc').outliers.push({m: '2027-03', a: 700, note: 'Fourth'}); rerender();")
    names = [g[1] for g in groups(app, 4) if g[0] == "special"]
    assert len(names) == 4 and names[-1] == "Other one-off expenses"


def test_reversed_sign_counts_as_refund(app):
    open_page(app)
    js(app, BOOKED)
    inflow = js(app, "return flowData('2027-02').inflow.map(x => x.name);")
    assert "Example Market" in inflow
    js(
        app,
        """state.tx.push({id: 't_credit3', d: '2026-11-03', a: -9000, n: 'Example Market', c: 'lm', s: 'bank'});
        rerender();""",
    )
    assert "Refunds" in js(app, "return flowData(CUR).inflow.map(x => x.name);")


def test_head_says_what_is_left_over(app):
    open_page(app)
    head = app.page.locator("#plan-head")
    today = js(app, "return e0(leftover(CUR));")
    assert head.locator("h1").inner_text() == today
    assert head.locator(".sentence").inner_text() == "left over in November."
    select_month(app, -1)
    assert head.locator(".sentence").inner_text() == "left over in October."
    js(app, RARE)
    select_month(app, 4)
    assert head.locator(".sentence").inner_text().startswith("left over after ")
    assert head.locator(".sentence").inner_text().endswith(" of one-off expenses.")
    js(app, SHORTFALL)
    select_month(app, 5)
    assert head.locator("h1").inner_text().startswith("−")
    assert head.locator(".sentence").inner_text() == "more out than in during April."
    assert head.locator("h1 .warn").count() == int(js(app, "return buildTimeline().balanceAtMonthEnd(5) < -0.5;"))
    js(app, "state.month = addM(firstActual(), -2); rerender();")
    assert head.locator("h1").inner_text() == "–"
    assert head.locator(".sentence").inner_text() == "There’s no data for this month."
    assert app.page.locator(".flow").count() == 0


@pytest.mark.parametrize("width", [360, 402])
def test_flow_picture_has_whole_tappable_rows_without_overlap(app, width):
    app.page.set_viewport_size({"width": width, "height": 780})
    open_page(app)
    js(
        app,
        RARE
        + """planOf('ak').outliers.push({m: '2027-03', a: 260, note: 'A name of exactly thirty chars'});
        rerender();""",
    )
    select_month(app, 4)
    rows = app.js("""[...document.querySelectorAll('.flow .fz')].map(e => {
        const r = e.getBoundingClientRect(), t = e.firstElementChild.getBoundingClientRect(),
          b = e.lastElementChild.getBoundingClientRect();
        return {g: e.dataset.g, act: e.dataset.act || '', top: r.top, bottom: r.bottom, h: r.height,
          gap: b.left - t.right, rightSide: b.right, label: e.getAttribute('aria-label')}; })""")
    assert [z["g"] for z in rows][:4] == ["fix", "loan", "save", "var"] and rows[-1]["g"] == "rest"
    for a, b in pairwise(rows):
        assert b["top"] >= a["bottom"] - 0.6
    for z in rows:
        assert z["h"] >= 43.5 and z["gap"] >= 0 and z["rightSide"] <= width
        assert not z["act"] or "€" in z["label"]
    assert {z["act"] for z in rows if z["g"] in ("fix", "save")} == {"fixedCosts"}
    assert [z["act"] for z in rows if z["g"] == "loan"] == ["debt"]
    # every band is at least 4 px high
    assert app.js("[...document.querySelectorAll('.flow rect')].every(r => +r.getAttribute('height') >= 4)")
    assert "comes in" in app.page.locator(".flow-in").inner_text()
    assert app.js("document.documentElement.scrollWidth") <= width


def test_more_out_than_in_shows_what_comes_from_the_account(app):
    open_page(app)
    js(app, SHORTFALL)
    select_month(app, 5)
    assert "from the account" in app.page.locator(".flow-in").inner_text()
    assert app.page.locator(".flow .fz[data-g='rest']").count() == 0


def test_flow_picture_leads_to_the_target(app):
    open_page(app)
    app.page.locator(".flow .fz[data-g='fix']").click()
    assert app.page.locator("#sheet-title").inner_text() == "Contracts in November"


@pytest.mark.parametrize("setup", ["", ALL_SHIFTS])
def test_rows_add_up_to_the_column_in_every_month(app, setup):
    open_page(app)
    js(app, setup)
    d = columns(app)
    for q in range(1, 13):
        select_month(app, q)
        rows = top_rows(app)
        assert sum(a for _, a, _ in rows) == pytest.approx(d[q - 1], abs=0.02), q
        total = app.page.locator("#plan-month .row.sum")
        assert float(total.get_attribute("data-a")) == pytest.approx(d[q - 1], abs=0.01), q
        # what one reads adds up too: in whole euros or, where that doesn't fit, with cents
        sign = -1 if d[q - 1] <= -0.5 else 1
        assert sum(amount(t) for _, _, t in rows) == pytest.approx(amount(total.inner_text()) * sign, abs=0.001), q


def test_expanded_single_items_add_up_to_their_row(app):
    open_page(app)
    select_month(app, 1)
    for g in ["in", "fix", "loan", "save", "var"]:
        button = app.page.locator(f"#plan-month [data-act='pmExpand'][data-g='{g}']")
        assert button.get_attribute("aria-expanded") == "false"
        button.click()
        assert button.get_attribute("aria-expanded") == "true"
        parts = app.js(
            f"[...document.querySelectorAll('#plan-month [data-sub=\"{g}\"] .row')]"
            ".map(r => [r.dataset.act, +r.dataset.a])"
        )
        assert sum(a for _, a in parts) == pytest.approx(float(button.get_attribute("data-a")), abs=0.02), g
        assert {act for act, _ in parts} <= {"plan", "contract", "loan"}, g
    app.page.locator("#plan-month [data-sub='fix'] [data-act='contract'][data-v='v_miete']").click()
    assert app.page.input_value(".sheet #vname") == "Rent"


def test_upcoming_and_one_off_amounts_have_their_own_rows(app):
    open_page(app)
    js(app, ALL_SHIFTS)
    month = app.page.locator("#plan-month")
    select_month(app, 2)  # January
    text = month.inner_text()
    assert "Extra repayment Car loan" not in text
    assert "Short loan: last instalment" in text
    select_month(app, 3)  # February: the upcoming amount; the short loan is gone
    text = norm(month.inner_text())
    assert "Dentist" in text and "expected on 10 " in text
    assert "Short loan" not in text
    assert app.page.locator("#plan-month [data-act='vmopen'][data-id='vm_a']").count() == 1
    select_month(app, 1)  # December: already booked, and a one-off
    text = norm(month.inner_text())
    assert "Example Market" in text and "already booked on 3 " in text
    assert "Christmas market & presents" in text


def test_future_extra_repayment_is_only_a_quiet_note(app):
    open_page(app)
    d = columns(app)
    js(app, "state.loans[0].extras = [{m: '2027-01', a: 1500}]; rerender();")
    assert columns(app) == pytest.approx(d)
    select_month(app, 2)  # January
    note = "Noted voluntarily: €1,500 extra repayment. It only counts once the month arrives."
    assert note in norm(app.page.locator("#plan-month").inner_text())
    select_month(app, 1)
    assert "Noted voluntarily" not in app.page.locator("#plan-month").inner_text()


def test_earlier_payment_stays_visible_in_the_calculation(app):
    """December's rent already left in November: December shows it and gives it back."""
    open_page(app)
    js(
        app,
        """state.tx.push({id: 't_rent', d: '2026-11-02', a: 820, n: 'Example Lettings', k: 'fix', p: 'p_wohnen',
        v: 'v_miete', for: '2026-12', s: 'bank'}); rerender();""",
    )
    select_month(app, 1)
    d = columns(app)
    assert sum(a for _, a, _ in top_rows(app)) == pytest.approx(d[0], abs=0.02)
    assert "already in November (debited)" in app.page.locator("#plan-month").inner_text()


def test_month_end_balance_and_buttons(app):
    open_page(app)
    select_month(app, 3)
    end = js(app, "const L = buildTimeline(); return e0(L.balances[L.monthEnds[3]]);")
    text = app.page.locator("#plan-month").inner_text()
    assert f"Balance at end of February\n{end}" in text
    # in November 2026 is nearly over
    assert app.page.locator("#plan-month [data-act='year']").inner_text() == "Year 2027"
    assert app.js("[yearFor('2026-10'), yearFor(CUR), yearFor('2027-03')]") == [2026, 2027, 2027]
    plan_button = app.page.locator("#plan-month [data-act='monthplan'][data-m='2027-02']")
    assert plan_button.inner_text() == "Plan February"
    app.page.locator("#plan-month [data-act='monthplan']").click()
    assert app.page.locator(".sheet h2").first.inner_text() == "Plan February"


def test_past_month_shows_the_groups_as_rows(app):
    open_page(app)
    select_month(app, -1)
    assert app.page.locator("#plan-month h2").inner_text() == "October 2026"
    rows = top_rows(app)
    assert sum(a for _, a, _ in rows) == pytest.approx(js(app, "return leftover(addM(CUR, -1));"), abs=0.02)
    assert "Contracts" in app.page.locator("#plan-month").inner_text()
    assert app.page.locator("#plan-month [data-act='monthplan']").count() == 0


def test_your_plan_is_collapsed_on_entry_and_expands(app):
    open_page(app)
    groups_ = app.page.locator("#items [data-act='acc']")
    assert [groups_.nth(i).get_attribute("data-g") for i in range(groups_.count())] == ["in", "fix", "save", "var"]
    assert app.page.locator("#items [data-act='plan']").count() == 0
    planned = js(
        app,
        """const k = addM(CUR, 1), s = L => L.reduce((n, x) => n + planFor(x.id, k), 0);
        return ['in', 'fix', 'save'].map(g => e0(s(state.items.filter(p => p.g === g)))).concat(e0(s(active())));""",
    )
    for i, g in enumerate(["in", "fix", "save", "var"]):
        assert planned[i] in app.page.locator(f"#items [data-act='acc'][data-g='{g}']").inner_text()
    app.page.locator("#items [data-act='acc'][data-g='fix']").click()
    housing = norm(app.page.locator("#items [data-act='plan'][data-c='p_wohnen']").inner_text())
    assert "4 contracts" in housing and "€963.07" in housing
    app.page.locator("#items [data-act='acc'][data-g='var']").click()
    assert "€120, from February €90" in norm(app.page.locator("#items [data-act='plan'][data-c='ak']").inner_text())
    assert "Contracts" in app.page.locator("#items [data-act='acc'][data-g='fix']").inner_text()
    # every row has its tile; the loans are in the flow picture, not here
    assert app.page.locator("#items .row[data-act='acc'] .sym").count() == 4
    assert app.page.locator("#items a[href='#wealth']").count() == 0
    app.page.locator("#items [data-act='plan'][data-c='ak']").click()
    assert app.page.locator(".sheet h2").first.inner_text() == "Plan Purchases"
    app.act("closesheet")
    app.go("account")
    open_page(app)
    assert app.page.locator("#items [data-act='plan']").count() == 0


def test_items_without_amount_come_last(app):
    open_page(app)
    app.page.locator("#items [data-act='acc'][data-g='in']").click()
    assert "No amount in the next 12 months" in app.page.locator("#items").inner_text()
    assert app.page.locator("#items .chip[data-act='plan'][data-c='p_overtime']").count() == 1
    assert app.page.locator("#items .row[data-act='plan'][data-c='p_overtime']").count() == 0


def test_reserve_and_savings_rate(app):
    open_page(app)
    assert "€5,000" in norm(app.page.locator("#items [data-act='reserve']").inner_text())
    app.page.locator("#items [data-act='savingsRate']").click()
    average = app.js("pct(savingsRate().avg)")
    assert average in app.page.locator(".sheet .statement").inner_text()
    assert app.page.locator(".sheet .chart svg").count() == 1
    assert app.page.locator(".sheet .row").count() == app.js("savingsRate().rows.length")


def year_totals(app, y):
    return js(
        app,
        f"""const totals = {{}}; range('{y}-01', '{y}-12').forEach(k => {{
      const F = flowData(k); if (!F) return;
      totals.incoming = (totals.incoming || 0) + F.incoming; totals.rest = (totals.rest || 0) + F.rest;
      F.groupList.forEach(g => totals[g.g] = (totals[g.g] || 0) + g.a); }}); return totals;""",
    )


def test_year_has_head_legend_table_and_paging(app):
    open_page(app, "year")
    totals = year_totals(app, 2026)
    sentence = app.page.locator(".j-portrait .sentence")
    assert app.page.locator(".j-portrait h1").inner_text() == app.js(f"e0({totals['rest']})")
    assert sentence.inner_text() == "left over in June–December 2026."
    for g in ["incoming", "fix", "loan", "save", "var", "special", "rest"]:
        shown = app.page.locator(f".j-legend .row[data-g='{g}'] span").last.inner_text()
        assert shown == app.js(f"e0({totals.get(g, 0)})"), g
    assert app.page.locator(".j-portrait .chart rect.part").count() > 12
    assert app.page.locator("#view .top-line [data-act='closeOverlay']").get_attribute("aria-label") == "Close"
    assert app.page.locator("#ytab table.ytab thead th").count() == 13
    assert app.page.locator("#view .top-line [data-act='pyprev']").is_disabled()
    app.page.locator("#view .top-line [data-act='pynext']").click()
    app.page.wait_for_timeout(700)
    assert sentence.inner_text() == "left over in 2027."
    # the way back appears only once the running year is more than one arrow away
    assert app.page.locator("#view [data-act='ytoday']").count() == 0
    app.page.locator("#view .top-line [data-act='pynext']").click()
    app.page.wait_for_timeout(700)
    app.page.locator("#view [data-act='ytoday']").click()
    app.page.wait_for_timeout(700)
    assert app.page.locator("#view .top-line .place").inner_text() == "2026"
    assert not app.page.locator(".jtab").is_visible()


@pytest.mark.parametrize("width, height", [(874, 402), (740, 360)])
def test_year_in_landscape_fits_in_one_picture(browser, site, width, height):
    a = open_app(browser, site, viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    # the camera is on the left or right of the screen
    session = a.page.context.new_cdp_session(a.page)
    session.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"left": 59, "right": 59, "bottom": 21}})
    a.go("year")
    a.page.wait_for_timeout(500)
    a.js("(() => { state.planYear = 2027; rerender(); })()")
    heads = [t.strip() for t in a.page.locator(".jtab tbody th").all_inner_texts()]
    assert heads == ["Income", "Contracts", "Loans", "Saving", "Everyday", "One-off expenses", "Left over", "Balance"]
    assert a.page.locator(".jtab thead [data-act='jmonth']").count() == 11  # up to twelve months ahead
    assert a.page.locator(".j-head p").nth(1).inner_text() == "left over in 2027."
    assert not a.page.locator("#ytab").is_visible() and not a.page.locator("#view .top-line").is_visible()
    size = a.js("""[document.documentElement.scrollWidth,
        document.querySelector('.jtab').getBoundingClientRect().bottom]""")
    assert size[0] <= width and size[1] <= height
    sides = a.js("(r => [r.left, r.right])(document.querySelector('.jtab').getBoundingClientRect())")
    assert sides[0] >= 59 - 0.5 and sides[1] <= width - 59 + 0.5
    cut_off = a.js("""[...document.querySelectorAll('.jtab td, .jtab tbody th')]
        .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)""")
    assert cut_off == []
    for act in ["pyprev", "pynext", "closeOverlay"]:
        box = a.page.locator(f".j-head [data-act='{act}']").bounding_box()
        assert box["width"] >= 44 and box["height"] >= 44
    a.page.locator(".jtab [data-act='jmonth'][data-m='2027-03']").click()
    a.page.wait_for_timeout(300)
    assert a.js("[state.route, state.month]") == ["month", "2027-03"]
    assert a.errors == []
    a.page.context.close()


def test_year_months_before_first_transactions_stay_empty(app):
    open_page(app, "year")
    start = int(app.js("dataStart()")[5:7])
    cells = app.page.locator("#ytab tr.res td").all_inner_texts()
    assert start > 1 and cells[: start - 1] == ["–"] * (start - 1) and "–" not in cells[start - 1 :]
    assert app.page.locator("#ytab [data-act='jmonth'][data-m='2026-01']").count() == 0


def test_year_scrolls_to_running_month_and_opens_month(app):
    open_page(app, "year")
    visible = app.js("""(() => { const w = document.querySelector('#ytab').getBoundingClientRect(),
      t = document.querySelector('#ytab thead th.cur').getBoundingClientRect(),
      c = document.querySelector('#ytab thead th.corner').getBoundingClientRect();
      return [t.left - c.right, w.right - t.right]; })()""")
    assert visible[0] >= -1 and visible[1] >= -1
    button = app.page.locator("#ytab [data-act='jmonth'][data-m='2026-10']")
    assert button.bounding_box()["height"] >= 44
    button.click()
    app.page.wait_for_timeout(300)
    assert app.js("[state.route, state.month]") == ["month", "2026-10"]


@pytest.mark.parametrize(
    "call",
    [
        "openPlan('rc')",
        "openPlan('p_wohnen')",
        "openPlan('p_urlaub')",
        "openContract('p_wohnen', 'v_miete')",
        "openWithoutContract()",
        "openExpected('p_wohnen', 'v_miete')",
        "openMonthPlan(addM(CUR, 1))",
        "openSavingsRate()",
    ],
)
def test_sheets_open_without_keyboard_and_retired_components(app, call):
    open_page(app)
    app.js(call)
    app.page.wait_for_timeout(400)
    assert app.js("!['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)")
    retired = ".card, .group, .li, .sh, .soft, .ghost, .plain, .num, .sub, .pk, .pending, .acts, .tx"
    assert app.page.locator(".sheet").locator(retired).count() == 0
    text = app.page.locator(".sheet").inner_text()
    assert "·" not in text and "under Month" not in text and "Analysis" not in text


def test_plan_sheet_asks_for_amount_and_month_first(app):
    open_page(app)
    app.js("openPlan('rc')")
    app.page.wait_for_timeout(300)
    y = app.js("['#pamt', '#pfrom', '.sheet .chart'].map(s => document.querySelector(s).getBoundingClientRect().top)")
    assert y[0] < y[2] and y[1] < y[2]
    app.page.fill("#pamt", "175")
    app.page.click(".sheet [data-act='psave']")
    app.page.wait_for_timeout(300)
    assert app.js("planFor('rc', addM(CUR, 1))") == 175
    assert app.page.locator(".sheet .statement").inner_text().startswith("In December you plan €175")


def test_contract_can_be_created_from_the_plan(app):
    open_page(app)
    app.js("openPlan('p_urlaub')")
    app.page.wait_for_timeout(300)
    app.page.click(".sheet [data-act='contract']")
    app.page.wait_for_timeout(300)
    app.page.fill("#vname", "Travel fund")
    app.page.fill("#va", "200")
    app.page.click(".sheet [data-act='vsave']")
    app.page.wait_for_timeout(300)
    assert "Travel fund" in app.page.locator(".sheet [data-act='contract'][data-v]").inner_text()


def test_nothing_sticks_out_on_a_narrow_phone(browser, site):
    a = open_app(browser, site, **{**PHONE, "viewport": {"width": 360, "height": 780}})
    for route in ["month/flow", "year"]:
        a.go(route)
        assert a.js("document.documentElement.scrollWidth") <= 360, route
    a.go("month/flow")
    a.page.wait_for_timeout(500)
    for g in ["in", "fix", "var"]:
        a.page.locator(f"#items [data-act='acc'][data-g='{g}']").click()
    assert a.js("document.documentElement.scrollWidth") <= 360
    assert a.errors == []
    a.page.context.close()


def test_planned_purchase_shows_its_name(app):
    open_page(app)
    select_month(app, 2)
    add_purchase = """purchases => { setOneOff('ak', {m: addM(CUR, 2), a: stageFor('ak', addM(CUR, 2)) + 900,
        note: 'Planned purchase', purchases}); rerender(); }"""
    app.js(add_purchase, [{"d": 3, "a": 700, "n": "<b>Sofa</b>"}, {"d": 9, "a": 200, "n": "Lamp"}])
    t = app.page.locator("#plan-month").inner_text()
    assert "<b>Sofa</b> and Lamp" in t and "Planned purchase" not in t
    app.js("openPlan('ak')")
    s = app.page.locator("#sheet").inner_text()
    assert "<b>Sofa</b> and Lamp" in s and "Planned purchase" not in s
    app.js("closeSheet()")
    app.js(add_purchase, [{"d": 3, "a": 900}])
    assert "Planned purchase" in app.page.locator("#plan-month").inner_text()


# ---------- contracts ----------


def open_contracts(app, offset=0):
    open_page(app)
    select_month(app, offset)
    app.js("openFixedCosts()")
    app.page.wait_for_timeout(400)
    return app.page.locator(".sheet")


def sheet_headings(sheet):
    return [t.split("\n")[0] for t in sheet.locator("h2").all_inner_texts()]


def test_contracts_of_the_month_with_calendar_and_list(app):
    sheet = open_contracts(app)
    assert app.page.locator("#sheet-title").inner_text() == "Contracts in November"
    # same total as in the cash flow, items without contract included; the sentence counts only what is a contract here
    total = js(app, "return e0(flowData(CUR).groupList.find(g => g.g === 'fix').a);")
    assert sheet.locator("h1").inner_text() == total
    expected = js(
        app,
        """const L = fixedStatus(CUR).filter(g => g.g === 'fix' && g.id !== 'kredit')
          .flatMap(g => g.rows).filter(fixedCounts), arrived = L.filter(r => r.status.startsWith('✓')).length;
        const open = L.filter(r => !r.status.startsWith('✓')).reduce((s, r) => s + r.expected, 0);
        return `${arrived} of ${L.length} are in, ${e0(open)} still to go out.`;""",
    )
    assert sheet.locator(".sentence").first.inner_text() == expected
    assert "No contract, planned" in sheet.locator("[data-act='plan'][data-c='p_vers']").inner_text()
    assert sheet.locator(".calendar em").count() == 7
    # 1 November 2026 is a Sunday: six empty fields before it
    assert (
        app.js("[...document.querySelectorAll('.calendar > span')].findIndex(e => e.textContent.startsWith('1'))") == 6
    )
    assert sheet.locator(".calendar .debit").count() >= 3 and sheet.locator(".calendar .inflow").count() == 1
    assert sheet.locator(".calendar .heavy").count() == 1  # the rent
    assert [h for h in sheet_headings(sheet) if h in ("Contracts", "Saving", "Loans", "Income")] == [
        "Contracts",
        "Loans",
        "Income",
    ]
    amounts = js(
        app,
        """const out = [];
        let e = [...document.querySelectorAll('.sheet h2')]
          .find(h => h.textContent.startsWith('Contracts') && !h.id).nextElementSibling;
        for (; e && e.tagName !== 'H2'; e = e.nextElementSibling){
          const a = e.querySelector('.amt'); if (a) out.push(parseAmount(a.textContent.replace('€', ''))); }
        return out;""",
    )
    assert amounts == sorted(amounts, reverse=True) and len(amounts) > 3
    fixed = js(app, "return Math.round(flowData(CUR).groupList.find(g => g.g === 'fix').a * 100) / 100;")
    assert round(sum(amounts), 2) == fixed
    assert "every month on the 30th" in sheet.inner_text()


def test_contracts_of_a_future_month_and_rare_ones(app):
    open_page(app)
    js(app, ONE_OFFS)
    sheet = open_contracts(app, 4)
    assert app.page.locator("#sheet-title").inner_text() == "Contracts in March"
    assert norm(sheet.locator(".sentence").inner_text()) == "of which €1,000 only once a year."
    assert "once a year, on 1 March" in norm(sheet.inner_text())
    assert sheet.locator("[data-act='fixedDebit']").count() == 0
    assert sheet.locator("[data-act='expopen']").count() == 0
    sheet.locator("[data-act='contract'][data-v='v_year']").click()
    assert app.page.input_value(".sheet #vname") == "Annual fee"


def test_savings_contracts_come_before_loans(app):
    open_page(app)
    js(
        app,
        """state.items.find(p => p.g === 'save').contracts = [{id: 'v_save', name: 'Savings contract', a: 100,
        day: 2}]; rerender();""",
    )
    headings = sheet_headings(open_contracts(app))
    assert headings.index("Contracts") < headings.index("Saving") < headings.index("Loans")


def test_sheet_says_when_there_are_no_fixed_payments(app):
    open_page(app)
    js(app, EMPTY)
    app.js("openFixedCosts()")
    app.page.wait_for_timeout(300)
    assert "no fixed payments" in app.page.locator(".sheet").inner_text()
