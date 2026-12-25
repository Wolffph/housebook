/**
 * Year page: per month what comes in and where it goes, as stacked bars; in portrait with a table of all items below,
 * in landscape everything in one view.
 */
import { CUR, monthName, monthsBetween, monthYear, MONTH_SHORT, range } from '../core/dates.js';
import { e0, formatWhole } from '../core/numbers.js';
import { state } from '../core/state.js';
import { LOAN_ITEM } from '../core/stored.js';
import { esc } from '../core/text.js';
import { endBalance, firstActual, planCompare } from '../model/forecast.js';
import { active, dataStart, isClosed, planFor, spentBy } from '../model/items.js';
import { remainingDebtAt } from '../model/loans.js';
import { followsBank, budgetLines } from '../model/matching.js';
import { livePots, netWorthAt } from '../model/pots.js';
import { potBalanceAtEnd, buildTimeline, TIMELINE_AHEAD } from '../model/timeline.js';
import { goTo, render } from '../router.js';
import { registerActions } from '../ui/actions.js';
import { chartFrame, chartWidth, svgE, svgText } from '../ui/charts.js';
import { heroNumber, masthead, roundButton, topBar } from '../ui/components.js';
import { flowData } from './cash-flow.js';
import { monthBounds } from './month.js';

/* ---------- The table: a row per item, a column per month ---------- */
const firstYear = () => Math.min(+CUR.slice(0, 4), +firstActual().slice(0, 4));
/** The year to show for month k; in November and December the current year is nearly over, so the next one */
export const yearFor = k => +k.slice(0, 4) + (k === CUR && +k.slice(5) > 10 ? 1 : 0);
const isShownYear = n => n >= firstYear() && n <= +CUR.slice(0, 4) + 60;
/**
 * Closed months hold the bank’s figures, the others the plan. none marks the months before the first data: they stay
 * empty. Income, fixed costs and saving as in the base calculation (lines).
 */
function yearData(y) {
  const months = range(`${y}-01`, `${y}-12`),
    start = dataStart();
  const actual = months.map(k => isClosed(k) && k >= start),
    none = months.map(k => k < start && k < CUR);
  const bankMonths = months.map(followsBank),
    monthLines = months.map(k => budgetLines(k));
  const group = g =>
    state.items
      .filter(p => p.g === g)
      .map(p => ({ name: p.name, vals: monthLines.map(l => l[g === 'in' ? 'inc' : g].find(x => x.id === p.id).v) }));
  const loan = monthLines.map(l => l.fix.find(x => x.id === LOAN_ITEM).v);
  const income = group('in'),
    fixed = group('fix').concat(
      state.loans.length || loan.some(v => v) ? [{ name: 'Loan instalments', vals: loan }] : [],
    ),
    saving = group('save');
  const variable = active().map(c => ({
    name: c.name,
    vals: months.map((k, i) => (actual[i] ? spentBy(k)[c.id] || 0 : planFor(c.id, k))),
  }));
  const totals = rows => months.map((_, i) => rows.reduce((s, r) => s + r.vals[i], 0));
  const totalIn = totals(income),
    totalFixed = totals(fixed),
    totalSaving = totals(saving),
    totalVariable = totals(variable);
  const totalOut = months.map((_, i) => totalFixed[i] + totalSaving[i] + totalVariable[i]);
  return {
    months,
    actual,
    none,
    bankMonths,
    income,
    fixed,
    saving,
    variable,
    totals,
    totalIn,
    totalFixed,
    totalSaving,
    totalVariable,
    totalOut,
  };
}
export function yearTable(y, data = yearData(y)) {
  const { months, actual, none, bankMonths, income, fixed, saving, variable } = data;
  const { totals, totalIn, totalFixed, totalSaving, totalVariable, totalOut } = data;
  const cell = (i, v, f) =>
    none[i]
      ? '<td class="na">–</td>'
      : `<td class="${f[i] ? 'actual' : 'pl'}">${Math.abs(v) < 0.5 ? '' : formatWhole(v)}</td>`;
  const sumCell = (i, v, f) =>
    none[i] ? '<td class="na">–</td>' : `<td class="${f[i] ? 'actual' : 'pl'}">${formatWhole(v)}</td>`;
  const row = (name, vals, cls = '', sum = false, f = actual) =>
    `<tr class="${cls}"><th scope="row">${esc(name)}</th>${vals.map((v, i) => (sum ? sumCell : cell)(i, v, f)).join('')}</tr>`;
  const section = name => `<tr class="sec"><th scope="rowgroup">${name}</th><td colspan="12"></td></tr>`;
  const balances = months.map(endBalance),
    dev = months.map((k, i) => (actual[i] || k === CUR ? (planCompare(k) || { dev: null }).dev : null));
  const loans = state.loans.map(l => ({ name: l.name, vals: months.map(k => remainingDebtAt(l, k)) }));
  const pots = livePots().map(p => ({ name: p.name, vals: months.map(k => potBalanceAtEnd(p.id, k)) }));
  const [first, last] = monthBounds();
  const headCell = (k, i) => {
    const t = `${MONTH_SHORT[i]}${actual[i] ? ' ✓' : ''}`;
    return `<th scope="col" class="${k === CUR ? 'cur' : ''}">${k >= first && k <= last ? `<button data-act="jmonth" data-m="${k}" aria-label="Spending in ${monthYear(k)}${actual[i] ? ', closed' : ''}" style="min-height:44px;min-width:48px;text-align:right;font-weight:inherit">${t}</button>` : t}</th>`;
  };
  const head = `<tr><th scope="col" class="corner">${y}</th>${months.map(headCell).join('')}</tr>`;
  const body = [
    section('Income'),
    ...income.map(r => row(r.name, r.vals, '', false, bankMonths)),
    row('Total income', totalIn, 'tot', true, bankMonths),
    section('Fixed costs'),
    ...fixed.map(r => row(r.name, r.vals, '', false, bankMonths)),
    row('Total fixed costs', totalFixed, 'tot', true, bankMonths),
    section('Variable costs'),
    ...variable.map(r => row(r.name, r.vals)),
    row('Total variable', totalVariable, 'tot', true),
    section('Saving'),
    ...saving.map(r => row(r.name, r.vals, '', false, bankMonths)),
    row('Total saving', totalSaving, 'tot', true, bankMonths),
    section('Result'),
    row('Total outgoings', totalOut, 'tot', true, bankMonths),
    row(
      'Monthly result',
      totalIn.map((v, i) => v - totalOut[i]),
      'tot res',
      true,
      bankMonths,
    ),
    `<tr class="tot bal"><th scope="row">Balance</th>${balances.map((v, i) => (none[i] && !isClosed(months[i]) ? '<td class="na">–</td>' : `<td class="${actual[i] || isClosed(months[i]) ? 'actual' : 'pl'} ${v < -0.5 ? 'lo' : ''}">${formatWhole(v)}</td>`)).join('')}</tr>`,
    `<tr class="dev"><th scope="row">Difference</th>${dev.map(v => (v == null ? '<td></td>' : `<td class="${v >= 0 ? 'good' : 'neg'}">${v >= 0 ? '+' : ''}${formatWhole(v)}</td>`)).join('')}</tr>`,
    ...(loans.length
      ? [
          section('Remaining debt'),
          ...loans.map(r => row(r.name, r.vals)),
          row('Total debt', totals(loans), 'tot', true),
        ]
      : []),
    ...(pots.length ? [section('Other accounts and investments'), ...pots.map(r => row(r.name, r.vals))] : []),
    `<tr class="tot nw"><th scope="row">Total net worth</th>${months.map((k, i) => (none[i] ? '<td class="na">–</td>' : `<td class="${actual[i] ? 'actual' : 'pl'}">${formatWhole(netWorthAt(k))}</td>`)).join('')}</tr>`,
  ].join('');
  return `<div class="ytab-wrap" id="ytab"><table class="ytab"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}
/* ---------- From where and to where, month by month ---------- */
// The same split as in Cash flow (flowData). Bars from bottom to top, rows in the order of the table.
const YEAR_GROUPS = [
  ['fix', 'Contracts', 'lilac-2'],
  ['loan', 'Loans', 'rose-2'],
  ['save', 'Saving', 'mint-2'],
  ['var', 'Everyday', 'butter-2'],
  ['transfer', 'Other', 'muted'],
  ['special', 'One-off expenses', 'peach-2'],
];
function yearSeries(y) {
  const timeline = buildTimeline();
  return range(`${y}-01`, `${y}-12`).map(k => {
    const flow = flowData(k, timeline),
      q = monthsBetween(CUR, k);
    const end =
      q > TIMELINE_AHEAD || (q < 0 && !isClosed(k) && k < firstActual())
        ? null
        : q > 0
          ? timeline.balanceAtMonthEnd(q)
          : endBalance(k);
    if (!flow) return { k, ending: end };
    const sums = {
      incoming: flow.incoming,
      rest: flow.rest,
      special: 0,
      fix: 0,
      loan: 0,
      save: 0,
      var: 0,
      transfer: 0,
    };
    flow.groupList.forEach(g => {
      sums[g.g] += g.a;
    });
    return { k, ending: end, sums };
  });
}
/** The rows of table and legend, with the yearly total; “Other” only if there is any */
function yearRows(months) {
  const total = id => months.reduce((s, m) => s + (m.sums ? m.sums[id] : 0), 0);
  return [['incoming', 'Income', '']]
    .concat(
      YEAR_GROUPS.filter(([id]) => id !== 'transfer' || total(id) > 0.5),
      [['rest', 'Left over', 'blue']],
    )
    .map(([id, name, colour]) => ({ id, name, colour, s: total(id) }));
}
/** Parts of a month from bottom to top; a shortfall (rest < 0) has no bar */
const yearStack = m =>
  ['rest', 'special', 'transfer', 'var', 'save', 'loan', 'fix']
    .map(id => ({
      id,
      a: m.sums ? Math.max(0, m.sums[id]) : 0,
      colour: id === 'rest' ? 'blue' : YEAR_GROUPS.find(g => g[0] === id)[2],
    }))
    .filter(part => part.a > 0.004);
const yearMax = months => Math.max(1, ...months.map(m => yearStack(m).reduce((s, part) => s + part.a, 0)));
const dot = colour => (colour ? `<i class="legend-dot" style="background:var(--${colour})"></i>` : '');
/** Big number and sentence: what is left over in the year, across the months with data */
function yearHeader(y, months) {
  const filled = months.filter(m => m.sums),
    v = filled.reduce((s, m) => s + m.sums.rest, 0);
  if (!filled.length) return { headline: '–', sentence: 'There’s no data for this year.' };
  const period =
      filled.length < 12 ? `${monthName(filled[0].k)}–${monthName(filled[filled.length - 1].k)} ${y}` : `${y}`,
    end = months[11].ending;
  return {
    headline: Math.round(v) < 0 && end < -0.5 ? `<span class="warn">${heroNumber(v)}</span>` : heroNumber(v),
    sentence: Math.round(v) < 0 ? `more out than in during ${period}.` : `left over in ${period}.`,
  };
}
/** Portrait: twelve columns and below them the legend with the totals */
function yearGraphic(y, months) {
  const width = chartWidth(),
    slot = (width - 40) / 12,
    barWidth = Math.min(18, slot - 6),
    height = 210,
    bottom = 184,
    hi = yearMax(months);
  let svg = '';
  months.forEach((m, i) => {
    const X = 20 + i * slot,
      on = m.k === state.month;
    if (on) svg += svgE('rect', { x: X, y: 0, width: slot, height, rx: 10, fill: 'var(--fill)' });
    let y0 = bottom;
    yearStack(m).forEach(part => {
      const h = (part.a / hi) * (bottom - 8);
      svg += svgE('rect', {
        x: X + (slot - barWidth) / 2,
        y: y0 - h + 0.75,
        width: barWidth,
        height: Math.max(1.5, h - 1.5),
        rx: 2,
        class: 'part',
        fill: `var(--${part.colour})`,
      });
      y0 -= h;
    });
    svg += svgText(X + slot / 2, height - 9, slot < 27 ? MONTH_SHORT[i][0] : MONTH_SHORT[i], {
      a: 'middle',
      w: on ? 600 : 500,
      f: on ? 'ink' : 'ink2',
    });
  });
  const rows = yearRows(months),
    hasData = months.some(m => m.sums);
  return `${chartFrame(height, svg, { aria: `Per month in ${y}, what the income splits into. The totals are below, the months in the table.` })}
  ${hasData ? `<div class="j-legend">${rows.map(z => `<div class="row kv ${z.id}" data-g="${z.id}"><span>${dot(z.colour)}${z.name}</span><span>${e0(z.s)}</span></div>`).join('')}</div>` : ''}`;
}
/** Landscape: header in one line, bars and table in one, all columns at once */
function yearLandscape(y, months, headline, sentence, buttons) {
  const hi = yearMax(months),
    [first, last] = monthBounds(),
    choice = k => (k === state.month ? ' class="on"' : '');
  const cols = months
    .map((m, i) => {
      const bar = `<span class="jbal">${yearStack(m)
        .reverse()
        .map(p => `<i style="height:${((p.a / hi) * 100).toFixed(2)}%;background:var(--${p.colour})"></i>`)
        .join('')}</span><span class="jm">${MONTH_SHORT[i]}</span>`;
      return `<td${choice(m.k)}>${m.k >= first && m.k <= last ? `<button data-act="jmonth" data-m="${m.k}" aria-label="Spending in ${monthYear(m.k)}">${bar}</button>` : `<div>${bar}</div>`}</td>`;
    })
    .join('');
  const tableCell = (m, v, empty) =>
    `<td${choice(m.k)}>${v == null || (empty && Math.abs(v) < 0.5) ? '–' : formatWhole(v)}</td>`;
  const rows = yearRows(months)
    .map(
      z =>
        `<tr class="${z.id}"><th scope="row">${dot(z.colour)}${z.name}</th>${months.map(m => tableCell(m, m.sums ? m.sums[z.id] : null, z.id !== 'incoming' && z.id !== 'rest')).join('')}<td>${formatWhole(z.s)}</td></tr>`,
    )
    .join('');
  const balance = `<tr class="end"><th scope="row">Balance</th>${months.map(m => (m.ending != null && m.ending < -0.5 ? `<td class="warn${m.k === state.month ? ' on' : ''}">${formatWhole(m.ending)}</td>` : tableCell(m, m.ending))).join('')}<td></td></tr>`;
  // From six-digit amounts one size smaller, otherwise the columns collide
  const tight = months.some(m => Math.abs(m.ending || 0) >= 99999.5 || (m.sums && m.sums.incoming >= 99999.5));
  return `<div class="j-head"><p class="j-hero">${headline}</p><p>${sentence}</p>${buttons}</div>
  <table class="jtab${tight ? ' tight' : ''}"><colgroup><col class="jname">${'<col>'.repeat(12)}<col class="jsum"></colgroup>
  <thead><tr><th></th>${cols}<th scope="col">${y}</th></tr></thead><tbody>${rows}${balance}</tbody></table>`;
}
export function yearPage() {
  const y = state.planYear,
    today = +CUR.slice(0, 4),
    data = yearData(y),
    months = yearSeries(y),
    { headline, sentence } = yearHeader(y, months);
  const arrow = (act, n, label, sym) =>
    roundButton(sym, label, `data-act="${act}"${isShownYear(n) ? '' : ' disabled'}`);
  const arrows = arrow('pyprev', y - 1, 'Previous year', 'back') + arrow('pynext', y + 1, 'Next year', 'fwd'),
    close = roundButton('x', 'Close', 'data-act="closeOverlay"');
  // The current month sits next to the fixed column; swiping back from the following year lands at the end of the year
  requestAnimationFrame(() => {
    const table = document.getElementById('ytab');
    if (!table) return;
    const current = table.querySelector('thead th.cur'),
      corner = table.querySelector('thead th.corner');
    if (current) table.scrollLeft = Math.max(0, current.offsetLeft - corner.offsetWidth);
    else table.scrollLeft = state.yearTableAtEnd ? table.scrollWidth : 0;
    state.yearTableAtEnd = false;
  });
  return `${topBar(String(y), arrows + close)}<div class="j-portrait">${masthead(headline, sentence)}
  ${Math.abs(y - today) < 2 ? '' : `<button class="link-btn" data-act="ytoday">Back to ${today}</button>`}
  ${yearGraphic(y, months)}
  <h2>All items</h2>
  ${yearTable(y, data)}
  <p class="hint">✓ means closed, the figures are according to the bank. Lighter figures are plan. Red is a balance below zero. Tap a month to see its spending. In landscape the whole year fits on screen.</p></div>
  <div class="j-landscape">${yearLandscape(y, months, headline, sentence, arrows + close)}</div>`;
}

/** atEnd: the table starts scrolled to December */
function showYear(year, atEnd = false) {
  state.yearTableAtEnd = atEnd;
  if (!isShownYear(year) || year === state.planYear) return;
  const dir = year < state.planYear ? 'prev' : 'next';
  state.planYear = year;
  render(state.route, false, dir);
}

registerActions({
  year(b) {
    state.planYear = +b.dataset.y;
    goTo('year');
  },
  jmonth(b) {
    state.month = b.dataset.m;
    goTo('month');
  },
  pyprev: b => showYear(state.planYear - 1, !!b.dataset.edge),
  pynext: () => showYear(state.planYear + 1),
  ytoday: () => showYear(+CUR.slice(0, 4)),
});
