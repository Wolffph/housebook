/**
 * Wealth page: your money minus your debt, as areas over time and as a list. The calculation is wealth() in
 * model/timeline.js.
 */
import { addM, CUR, DAY, DAYS_THIS_MONTH, monthsBetween, monthYear, MONTH_SHORT, range } from '../core/dates.js';
import { e0, sum } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { planFor } from '../model/items.js';
import { livePots, potBal, potFor } from '../model/pots.js';
import { baseTimeline, debtNow, potBalanceAtEnd, wealth } from '../model/timeline.js';
import { rerender } from '../router.js';
import { openDebt } from '../sheets/loans.js';
import { registerActions } from '../ui/actions.js';
import {
  updateFinger,
  chartFrame,
  chartWidth,
  redrawMasthead,
  setFinger,
  svgE,
  textWidth,
  svgText,
} from '../ui/charts.js';
import { heroNumber, listRow, masthead, roundButton, topBar } from '../ui/components.js';
import { view } from '../ui/dom.js';
import { ico, potIcon } from '../ui/icons.js';
import { draft } from '../ui/sheet.js';

/** Ranges: months ahead; 0 shows the past */
const RANGES = [
  [0, 'Past'],
  [24, '2 years'],
  [60, '5 years'],
];
/**
 * What is drawn: {figures, points, span, todayIndex, rest: share of the current month still to come}. A point is {k,
 * x: months from the left edge, s: total, giro, investTotal, debtTotal}; past points only have k, x and s.
 * state.wealthMonth is the index of the selected point.
 */
export let wealthChart = null;
function wealthData() {
  const figures = wealth(),
    span = state.wealthSpan ?? 24,
    rest = 1 - DAY / DAYS_THIS_MONTH;
  const point = (k, x, v) => ({
    k,
    x,
    s: v.total,
    giro: v.account,
    investTotal: sum(v.pots.map(t => t.v)),
    debtTotal: v.debt,
  });
  const points = span
    ? [
        point(CUR, 0, figures.today),
        ...figures.byMonth.slice(0, span + 1).map((v, q) => point(addM(CUR, q), rest + q, v)),
      ]
    : figures.months.slice(0, figures.nowIndex + 1).map((k, i) => ({ k, x: i, s: figures.values[i] }));
  return { figures, points, span, rest, todayIndex: span ? 0 : points.length - 1 };
}
/** The selected point, null for today */
const selectedPoint = () =>
  state.wealthMonth != null && state.wealthMonth !== wealthChart.todayIndex
    ? wealthChart.points[state.wealthMonth]
    : null;
export function wealthPage() {
  wealthChart = wealthData();
  state.wealthMonth = null;
  const { points, todayIndex } = wealthChart,
    maxX = points[points.length - 1].x || 1;
  setFinger({
    min: 0,
    max: points.length - 1,
    isSelected: () => state.wealthMonth != null,
    current: () => state.wealthMonth ?? todayIndex,
    indexAt: px => {
      const x = ((px - 20) / (chartWidth() - 20)) * maxX;
      return points.reduce((b, p, i) => (Math.abs(p.x - x) < Math.abs(points[b].x - x) ? i : b), 0);
    },
    select: n => {
      state.wealthMonth = n;
      showSelectedMonth();
    },
    valueText: () => {
      const p = points[state.wealthMonth ?? todayIndex];
      return `${monthYear(p.k)}, ${e0(p.s)}`;
    },
  });
  const spanButtons = RANGES.map(
    ([n, t]) => `<button data-act="vSpan" data-v="${n}" aria-pressed="${n === wealthChart.span}">${t}</button>`,
  ).join('');
  return `${wealthTopLine()}<section>${wealthHeader()}
  ${points.length > 1 ? chartFrame(290, wealthGraphic(), { finger: 'Choose month' }) : '<p class="empty">No past month yet.</p>'}
  <div class="choice" role="group" aria-label="Range">${spanButtons}</div></section>
  <section class="listing" id="wealth-list">${wealthList()}</section>
  <div class="btn-row">${livePots().length ? '<button class="btn" data-act="transfer">Transfer</button>' : ''}<button class="btn" data-act="pot-new">Add pot</button></div>`;
}
/** Height of the line at position px */
function lineY(points, px, { X, Y }) {
  let i = points.findIndex(p => X(p.x) >= px);
  if (i < 0) i = points.length - 1;
  if (!i) return Y(points[0].s);
  const a = points[i - 1],
    b = points[i],
    t = (px - X(a.x)) / (X(b.x) - X(a.x) || 1);
  return Y(a.s + Math.max(0, Math.min(1, t)) * (b.s - a.s));
}
/** Value and month at the right end, below the line, otherwise above; box: the room it takes */
function endLabel(points, scale) {
  const { width, bottom } = scale,
    last = points[points.length - 1],
    value = e0(last.s),
    when = last.k.endsWith('-12') ? `End of ${last.k.slice(0, 4)}` : monthYear(last.k),
    labelWidth = Math.max(textWidth(value, true), textWidth(when)),
    left = width - 12 - labelWidth;
  const ys = Array.from({ length: Math.ceil(labelWidth / 4) + 1 }, (_, i) =>
    lineY(points, Math.min(width - 1, left + i * 4), scale),
  );
  let top = Math.max(...ys) + 16;
  if (top + 34 > bottom - 2) top = Math.max(0, Math.min(...ys) - 46);
  const svg =
    svgText(width - 12, top + 13, value, { a: 'end', g: 15, w: 600, f: 'ink' }) +
    svgText(width - 12, top + 30, when, { a: 'end', f: 'ink' });
  return { svg, box: { left, right: width - 12, top, bottom: top + 34 } };
}
/** The month in which wealth turns positive, above left or below right of the ring, wherever it fits */
function crossingLabel(text, x, { Y, width, endBox }) {
  const textSize = textWidth(text, true);
  const overlapsEnd = box =>
    endBox &&
    box.left < endBox.right + 6 &&
    box.right > endBox.left - 6 &&
    box.top < endBox.bottom &&
    box.bottom > endBox.top;
  const spot = [
    { x: x - 12, a: 'end', y: Y(0) - 13, left: x - 12 - textSize, right: x - 12 },
    { x: x + 12, a: 'start', y: Y(0) + 25, left: x + 12, right: x + 12 + textSize },
  ]
    .map(box => ({ ...box, top: box.y - 13, bottom: box.y + 4 }))
    .find(box => box.left >= 4 && box.right <= width - 4 && !overlapsEnd(box));
  return spot ? svgText(spot.x, spot.y, text, { a: spot.a, g: 15, w: 600, f: 'ink' }) : '';
}
/** Areas: current account and pots above zero, debt below, net worth as a line. Labels avoid the line. */
function wealthGraphic() {
  const { points, span } = wealthChart,
    width = chartWidth(),
    top = 16,
    bottom = 262,
    maxX = points[points.length - 1].x || 1,
    stacked = !!span;
  const hi = Math.max(0, ...points.map(p => (stacked ? Math.max(p.giro + p.investTotal, p.giro, p.s) : p.s))),
    lo = Math.min(0, ...points.map(p => (stacked ? Math.min(-p.debtTotal, p.giro, p.s) : p.s)));
  const X = x => 20 + (x / maxX) * (width - 20),
    Y = v => top + ((hi - v) / (hi - lo || 1)) * (bottom - top),
    f = v => v.toFixed(1);
  const pathThrough = (list, y) => list.map(p => `${f(X(p.x))} ${f(Y(y(p)))}`).join('L');
  const area = (upper, lower, colour) =>
    points.some(p => Math.abs(upper(p) - lower(p)) > 0.5)
      ? svgE('path', {
          d: `M${pathThrough(points, upper)}L${pathThrough(points.slice().reverse(), lower)}Z`,
          fill: colour,
        })
      : '';
  let svg = stacked
    ? area(
        p => p.giro,
        () => 0,
        'var(--blue-f)',
      ) +
      area(
        p => p.giro + p.investTotal,
        p => p.giro,
        'var(--mint-f)',
      ) +
      area(
        () => 0,
        p => -p.debtTotal,
        'var(--rose-1)',
      )
    : '';
  svg +=
    svgE('path', { d: `M0 ${f(Y(0))}H${width}`, stroke: 'var(--ink3)' }) +
    svgE('path', { d: `M0 ${bottom}H${width}`, stroke: 'var(--line)' });
  const graphLine = `M${pathThrough(points, p => p.s)}`,
    lineStyle = { d: graphLine, fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  svg +=
    svgE('path', { ...lineStyle, stroke: 'var(--bg)', 'stroke-width': 6 }) +
    svgE('path', { ...lineStyle, stroke: 'var(--ink)', 'stroke-width': 2.8 });
  const marker = (x, v, r, full, attrs = {}) =>
    svgE('circle', {
      cx: X(x),
      cy: Y(v),
      r,
      fill: full ? 'var(--ink)' : 'var(--bg)',
      stroke: full ? 'var(--bg)' : 'var(--ink)',
      'stroke-width': full ? 2.5 : 2.8,
      ...attrs,
    });
  const today = points[wealthChart.todayIndex];
  svg += marker(today.x, today.s, 6.5, true);
  let endBox = null;
  if (stacked && points.length > 1) {
    const label = endLabel(points, { X, Y, width, bottom });
    endBox = label.box;
    svg += label.svg;
  }
  const crossing = points.findIndex(p => p.s >= 0);
  if (stacked && crossing > 0) {
    const a = points[crossing - 1],
      b = points[crossing],
      x = a.x + ((0 - a.s) / (b.s - a.s)) * (b.x - a.x);
    svg += marker(x, 0, 6, false, { class: 'switchover' });
    // If the same month is already at the end, the ring is enough
    if (b.k !== points[points.length - 1].k) svg += crossingLabel(monthYear(b.k), X(x), { Y, width, endBox });
  }
  svg += timeAxis(X, maxX, bottom, width);
  const selected = selectedPoint();
  if (selected)
    svg +=
      svgE('path', { d: `M${f(X(selected.x))} ${top - 8}V${bottom}`, stroke: 'var(--ink)', 'stroke-width': 1.5 }) +
      marker(selected.x, selected.s, 6.5, true);
  return svg;
}
/** Under the chart the years, or months if there are few past ones. Each label is centred in its visible stretch. */
function timeAxis(X, maxX, bottom, width) {
  const { points, span, rest } = wealthChart;
  if (!span && points.length <= 14)
    return points
      .map((p, i) => {
        // With many months only every second one, counted from the current
        if (points.length > 8 && (points.length - 1 - i) % 2) return '';
        const t = MONTH_SHORT[+p.k.slice(5) - 1],
          br = textWidth(t);
        return svgText(Math.min(width - br / 2 - 4, Math.max(br / 2 + 2, X(p.x))), bottom + 20, t, { a: 'middle' });
      })
      .join('');
  const years = [...new Set(points.map(p => p.k.slice(0, 4)))];
  return years
    .map(j => {
      const [a, b] = span
        ? [rest + monthsBetween(CUR, `${j - 1}-12`), rest + monthsBetween(CUR, `${j}-12`)]
        : [points.findIndex(p => p.k.startsWith(j)) - 0.5, points.findLastIndex(p => p.k.startsWith(j)) + 0.5];
      const l = X(Math.max(0, a)),
        r = X(Math.min(maxX, b));
      return r - l < textWidth(j) + 8 ? '' : svgText((l + r) / 2, bottom + 20, j, { a: 'middle' });
    })
    .join('');
}
function showSelectedMonth() {
  view.querySelector(':scope > .top-line').outerHTML = wealthTopLine();
  redrawMasthead('wealth-head', wealthHeader());
  view.querySelector('.chart svg').innerHTML = wealthGraphic();
  document.getElementById('wealth-list').innerHTML = wealthList();
}
function wealthTopLine() {
  const selected = selectedPoint();
  return selected
    ? topBar(
        `End of ${monthYear(selected.k)}`,
        `<button class="pill" data-act="wealthToday">${ico('undo', 18)}Today</button>`,
      )
    : topBar('Wealth', roundButton('sliders', 'Settings', 'href="#settings"'), e0(wealthChart.figures.today.total));
}
function wealthHeader() {
  const { figures, span } = wealthChart,
    selected = selectedPoint(),
    total = selected ? selected.s : figures.today.total;
  let sentence;
  if (selected)
    sentence = span
      ? `${[
          `Current account ${e0(selected.giro)}`,
          figures.today.pots.length ? `Pots ${e0(selected.investTotal)}` : '',
          selected.debtTotal > 0.5 ? `Debt ${e0(-selected.debtTotal)}` : '',
        ]
          .filter(Boolean)
          .join(', ')}.`
      : 'Your money minus your debt.';
  else {
    const blackFrom = total < -0.5 ? figures.byMonth.findIndex(x => x.total >= 0) : -1,
      inAYear = `By plan, in a year it’s ${e0(figures.byMonth[12].total)}.`;
    sentence =
      total >= -0.5
        ? inAYear
        : blackFrom >= 0
          ? `In ${monthYear(addM(CUR, blackFrom))} you’re in the black.`
          : `Your money minus your debt. ${inAYear}`;
  }
  return masthead(heroNumber(total), sentence, { id: 'wealth-head' });
}
/** What flows into a pot: next month’s rate and, if it changes within the next two years, from when */
function potRate(p) {
  const rate = k => sum(state.items.filter(x => potFor(x.id) === p.id).map(x => planFor(x.id, k))),
    current = rate(addM(CUR, 1));
  const change = range(addM(CUR, 2), addM(CUR, 24)).find(
    k => Math.abs(rate(k) - current) > 0.5 && Math.abs(rate(addM(k, 1)) - rate(k)) < 0.5,
  );
  const later = change
    ? `from ${change.endsWith('-01') ? change.slice(0, 4) : monthYear(change).split(' ')[0]} +${e0(rate(change))}`
    : '';
  return current > 0.5 ? `+${e0(current)}${later ? `, ${later}` : ' a month'}` : later || 'no saving rate';
}
const perMonth = d =>
  Math.abs(d) < 0.5 ? 'stays about the same' : d > 0 ? `+${e0(d)} a month` : `${e0(-d)} less a month`;
/** Same figures as header and chart, also for the selected month. There is no breakdown for past months. */
function wealthList() {
  const { figures, span } = wealthChart,
    selected = selectedPoint(),
    shown = !selected ? figures.today : span ? figures.byMonth[monthsBetween(CUR, selected.k)] : null;
  const row = (o, v) =>
    listRow({ ...o, v: v == null ? '–' : e0(v), a: `${o.a || ''}${v == null ? '' : ` data-a="${v}"`}` });
  const pot = (p, o) => ({ t: esc(p.name), sym: potIcon(p.id), a: `data-act="pot" data-p="${p.id}"`, ...o });
  const owed = state.loans.filter(l => debtNow(l, baseTimeline()) > 0.5),
    repaid = figures.byMonth[0].debt - figures.byMonth[1].debt;
  return (
    figures.today.pots
      .map((t, n) => row(pot(t.p, { s: potRate(t.p), tone: 'mint' }), shown && shown.pots[n].v))
      .join('') +
    row(
      {
        t: 'Current account',
        s: perMonth((figures.byMonth[12].account - figures.byMonth[0].account) / 12),
        sym: 'n_account',
        tone: 'blue',
        href: '#account',
        cls: shown && shown.account < -0.5 ? 'warn' : '',
      },
      shown && shown.account,
    ) +
    (owed.length
      ? row(
          {
            t: owed.length === 1 ? '1 loan' : `${owed.length} loans`,
            s: repaid > 0.5 ? `${e0(repaid)} less a month` : 'no repayment',
            sym: 'loan',
            tone: 'rose',
            a: 'data-act="debt"',
          },
          shown && -shown.debt,
        )
      : '') +
    // Pots outside net worth get no data-a: they count in no total
    livePots()
      .filter(p => !p.nw)
      .map(p =>
        listRow({
          ...pot(p, { s: 'not counted' }),
          v: e0(selected ? potBalanceAtEnd(p.id, selected.k) : potBal(p.id)),
          cls: 'muted',
        }),
      )
      .join('')
  );
}

registerActions({
  wealthToday() {
    state.wealthMonth = null;
    showSelectedMonth();
    updateFinger();
  },
  vSpan(b) {
    state.wealthSpan = +b.dataset.v;
    rerender();
  },
  debt() {
    openDebt();
  },
  loanWith() {
    openDebt(!draft.withIt);
  },
});
