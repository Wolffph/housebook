"""Small helpers shared by several browser tests"""

from datetime import datetime
from zoneinfo import ZoneInfo


def norm(s):
    """Text with plain spaces instead of non-breaking ones"""
    return s.replace("\xa0", " ").replace("\u202f", " ")


def text(app, selector):
    """The visible text of an element, normalised"""
    return norm(app.page.locator(selector).inner_text())


def e0(app, code):
    """An amount as the app writes it; code is a number or JavaScript"""
    return norm(app.js(f"e0({code})"))


# For the plan comparison. matchBank sets a bank balance that fits the month's transactions and suggestions,
# so that nothing in the comparison stays unexplained (no "rest" row).
COMPARE_JS = """
window.matchBank = () => {
  const out = t => t.k === 'in' ? -t.a : t.a;
  const paid = t => monthKey(t.d) === CUR && !t.from && t.k !== 'ign' && !(t.k === 'umb' && !t.p);
  const total = state.actual[addM(CUR, -1)] - state.tx.filter(paid).reduce((s, t) => s + out(t), 0) + potTransfers(CUR)
    + state.pending.filter(p => monthKey(p.d) === CUR).reduce((s, p) => s + (p.dir === 'in' ? p.a : -p.a), 0);
  state.sync = {...(state.sync || {}), at: Date.now() / 1000, balances: {Giro: total}}; return total; };
window.clearMonth = () => {
  state.tx = state.tx.filter(t => monthKey(t.d) !== CUR); state.pending = []; state.upcoming = []; };
window.buy = (id, c, a, d = '2026-11-05', o = {}) => state.tx.push({id, d, a, c, n: 'Shop ' + id, s: 'bank', ...o});
window.comparison = k => { const P = planCompare(k);
  return P && {...P, sum: P.rows.reduce((s, r) => s + r.effect, 0), end: endBalance(k), expected: planTarget(k)}; };
0"""


def reopen_on(app, day):
    """Reloads the app on another day, with the comparison helpers installed again"""
    app.page.clock.set_fixed_time(datetime.fromisoformat(f"{day}T10:30").replace(tzinfo=ZoneInfo("Europe/Berlin")))
    app.page.reload()
    app.page.wait_for_function("window.modulesReady")
    app.page.click("#unlock")
    app.page.wait_for_timeout(500)
    app.js(COMPARE_JS)
    assert app.js("TODAY") == day


def sheet_after(app, code):
    """Closes any open sheet, runs the code that opens the next one and waits for it"""
    app.js(f"() => {{ closeSheet(); {code}; }}")
    app.page.wait_for_timeout(350)


# Payments without a contract: one that comes monthly, one whose amount varies too much (10 %) and one with a gap in
# October
RECURRING_JS = """(() => {
  [['2026-08-09', 14.90], ['2026-09-09', 14.90], ['2026-10-09', 15.40], ['2026-11-09', 14.95]].forEach(([d, a], i) =>
    state.tx.push({id:'wk' + i, d, a, c:'fh', n:'Learning Portal Online', s:'bank'}));
  [['2026-09-14', 20], ['2026-10-14', 22], ['2026-11-04', 21]].forEach(([d, a], i) =>
    state.tx.push({id:'wx' + i, d, a, c:'fh', n:'Laundrette', s:'bank'}));
  [['2026-08-20', 9], ['2026-09-20', 9], ['2026-11-02', 9]].forEach(([d, a], i) =>
    state.tx.push({id:'wl' + i, d, a, c:'fh', n:'Magazine', s:'bank'}));
  rerender();
})()"""
