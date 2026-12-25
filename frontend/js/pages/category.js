/** Category page: what has been spent, the months, the budget slider and the transactions. */
import {
  addM,
  CUR,
  formatLongDay,
  monthKey,
  monthLabel,
  monthName,
  monthYear,
  MONTH_SHORT,
  range,
} from '../core/dates.js';
import { e0, e2, formatWhole, mean } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { ANOM, ANOM_LABEL } from '../model/anomalies.js';
import {
  catName,
  catOf,
  dataStart,
  isYearly,
  planFor,
  planOf,
  spentBy,
  stageFor,
  toMonthly,
  tripName,
  toYearly,
  yearInfo,
} from '../model/items.js';
import { merchantOf } from '../model/matching.js';
import { pendingCategory, pendingKind } from '../model/pending.js';
import { potOf } from '../model/pots.js';
import { affordDays, freeAt, lowestDay, preview, buildTimeline } from '../model/timeline.js';
import { upcomingByCat } from '../model/upcoming.js';
import { goTo, rerender } from '../router.js';
import { isShiftable } from '../sheets/shift-budget.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { chartFrame, chartWidth, svgE, textWidth, svgText } from '../ui/charts.js';
import {
  categoryFigures,
  heroNumber,
  listRow,
  masthead,
  newestFirst,
  roundButton,
  slider,
  suggestionOrder,
  topBar,
  txRow,
} from '../ui/components.js';
import { view } from '../ui/dom.js';
import { categoryIcon, icoFilled, tone } from '../ui/icons.js';
import { lastMessage, setLastMessage, toast } from '../ui/toast.js';
import { monthPage, monthSelect, pageButtons, upcomingFor, upcomingLines } from './month.js';
import { onHold } from './search.js';

export function categoryPage(id) {
  if (!state.cats.some(c => c.id === id)) return monthPage('');
  const k = state.month,
    yearly = isYearly(id),
    upcomingSum = upcomingByCat(k)[id] || 0,
    c = categoryFigures(k).find(x => x.id === id) || archivedCategory(id, k);
  // Refunds stand on their own: the budget is measured against what you spent
  const hasRefund = !yearly && c.plan && c.back >= 0.5,
    warn = t => `<b class="warn">${t}</b>`,
    month = monthSelect(monthLabel(k));
  const situation = yearly
    ? `${c.over ? `, ${warn(`${e0(-c.perYear.left)} over the yearly budget`)}.` : `, ${e0(c.perYear.left)} left for the year.`} ${e0(c.perYear.spent)} of ${e0(c.perYear.budget)} since ${monthName(c.perYear.from)}.`
    : !c.plan
      ? c.spent > 0.5
        ? ', without a budget.'
        : '. Nothing is planned for this.'
      : c.over
        ? `, ${warn(`${e0(c.spent - c.plan)} over budget`)}.`
        : k < CUR
          ? `, ${e0(c.free)} under the budget of ${e0(c.plan)}.`
          : `, ${e0(c.free)} left of ${e0(c.plan)}.`;
  const sentence = `${k > CUR ? `planned for ${month}.` : `in ${month}${situation}`}${hasRefund ? ` ${e0(c.spent + c.back)} spent, ${e0(c.back)} came back.` : ''}${upcomingSum >= 0.5 ? ` ${e0(upcomingSum)} of it is only upcoming so far.` : ''}${!yearly && c.waiting >= 0.5 ? ` ${e0(c.waiting)} is still waiting for your confirmation.` : ''}${hasRefund && c.pace != null ? ' A refund is not new budget.' : ''}${yearly && c.perYear.monthlyUntil ? ` Until ${monthName(c.perYear.monthlyUntil)} the monthly plans count.` : ''}`;
  const tx = state.tx.filter(t => monthKey(t.d) === k && t.c === id && !t.k).sort(newestFirst);
  const unconfirmed = state.pending
    .filter(p => pendingKind(p) === 'var' && pendingCategory(p) === id && monthKey(p.d) === k)
    .sort(suggestionOrder);
  const upcoming = upcomingFor(k).filter(v => v.c === id);
  const canShift = k === CUR && isShiftable(c),
    average = catAverage(id);
  return `${topBar(`<span class="cat-name">${icoFilled(categoryIcon(id), 21)}<span>${esc(catName(id))}</span></span>${pageButtons()}`, roundButton('x', 'Close', 'data-act="closeOverlay"'))}
  ${masthead(heroNumber(k > CUR ? c.plan : c.spent, true), sentence)}
  ${catGraphic(id, k, average)}
  ${catOf(id).archived ? '' : catSlider(id, average)}
  ${upcoming.length ? `<h2>Upcoming</h2>${upcomingLines(upcoming)}` : ''}
  <section id="transactions"><h2>${monthLabel(k)}</h2>
  ${unconfirmed.map(p => onHold(p, true)).join('')}
  ${catTransactions(id, tx) || (unconfirmed.length ? '' : `<p class="empty">No transactions in ${monthLabel(k)}.</p>`)}</section>
  ${subTotals(id, tx)}
  <div class="buttons">${canShift ? `<button class="btn wide" data-act="shift" data-c="${id}">Reallocate budget</button>` : ''}
  <button class="btn wide" data-act="plan" data-c="${id}">Change budget</button>
  <button class="btn wide" data-act="cat" data-c="${id}">Edit category</button></div>`;
}
/** Average of the last six full months with data, null without any */
function catAverage(id) {
  const months = range(addM(CUR, -6), addM(CUR, -1)).filter(
    m => m >= dataStart() && state.tx.some(t => monthKey(t.d) === m),
  );
  const value = months.length ? mean(months.map(m => spentBy(m)[id] || 0)) : 0;
  return value >= 0.5 ? value : null;
}
/* ---------- One bar per month ---------- */
/*
 * Around the current month: the previous month, the current one and six future ones. A past month: five before it to two
 * after. Solid is what happened, light is what is planned, plus the average as a dotted line.
 */
function catGraphic(id, k, average) {
  const from = k < CUR ? addM(k, -5) : addM(k > addM(CUR, 6) ? k : addM(CUR, 6), -7),
    months = range(from, addM(from, 7)),
    shade = tone(id);
  const bars = months.map(m => ({ m, plan: m > CUR, v: m > CUR ? planFor(id, m) : spentBy(m)[id] || 0 }));
  // With no spending and no budget there is nothing to show
  if (!bars.some(b => Math.abs(b.v) >= 0.5) && !average) return '';
  const width = chartWidth(),
    slot = (width - 40) / bars.length,
    barWidth = Math.max(8, slot - 18),
    base = 176,
    hi = Math.max(1, average || 0, ...bars.map(b => b.v)),
    x = i => 20 + i * slot,
    tight = bars.some(b => !b.plan && textWidth(formatWhole(b.v), true) > slot - 2);
  const future = bars.findIndex(b => b.plan),
    plan = future < 0 ? null : bars[future].v;
  // If the plan reaches almost to the top, both labels sit above it and need room
  const y = v => base - (Math.max(0, v) / hi) * (average != null && plan != null && plan > hi * 0.8 ? 128 : 146);
  let svg = '',
    labels = '';
  bars.forEach((b, i) => {
    const X = x(i) + (slot - barWidth) / 2,
      h = Math.abs(b.v) >= 0.5 ? Math.max(3, base - y(b.v)) : 0,
      on = b.m === k;
    if (h)
      svg += svgE('rect', {
        x: X,
        y: base - h,
        width: barWidth,
        height: h,
        rx: Math.min(6, h / 2),
        fill: `var(--${shade}-${b.plan ? 1 : 2})`,
      });
    if (h && !b.plan)
      labels += svgText(X + barWidth / 2, base - h - 8, formatWhole(b.v), {
        a: 'middle',
        g: tight ? 11 : 14,
        w: 600,
        f: 'ink',
      });
    // A month other than the current one gets a backdrop, otherwise the selection would be hard to see
    if (on && k !== CUR)
      svg += svgE('rect', { x: x(i) + 2, y: base + 6, width: slot - 4, height: 20, rx: 10, fill: 'var(--fill2)' });
    svg += svgText(X + barWidth / 2, base + 20, MONTH_SHORT[+b.m.slice(5) - 1], {
      a: 'middle',
      w: on ? 700 : b.plan ? 500 : 600,
      f: on || !b.plan ? 'ink' : 'ink2',
    });
  });
  // The two labels on the right never sit on a bar or on each other: if the plan reaches the average, the average goes
  // above it; if the plan is far below, both stay at their line.
  const planY = plan == null ? null : y(plan) - 9;
  if (average != null) {
    const lineStart = future > 0 ? x(future) + 4 : 20,
      text = `Average ${e0(average)}`,
      left = width - 20 - textWidth(text, true);
    let averageY = y(average) - 9;
    if (planY != null && averageY > planY - 19) averageY = planY - 19;
    // Also above a past bar and its number
    bars.forEach((b, i) => {
      if (!b.plan && x(i) + slot > left && y(b.v) - 26 < averageY + 4) averageY = Math.min(averageY, y(b.v) - 30);
    });
    const graphLine = svgE('path', {
      d: `M${lineStart.toFixed(1)} ${y(average).toFixed(1)}H${width - 20}`,
      stroke: 'var(--ink)',
      'stroke-width': 1.6,
      'stroke-dasharray': '1 5',
      'stroke-linecap': 'round',
    });
    // The line lies on top of planned bars and behind past ones
    if (future > 0) svg += graphLine;
    else svg = graphLine + svg;
    labels += svgText(width - 20, Math.max(13, averageY), text, { a: 'end', g: 14, w: 600, f: 'ink' });
  }
  if (planY != null) labels += svgText(width - 20, planY, `planned ${e0(plan)}`, { a: 'end', g: 14 });
  let hitAreas = '';
  bars.forEach((b, i) => {
    hitAreas += `<rect x="${x(i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="204" fill="transparent" data-act="catM" data-k="${b.m}"/>`;
  });
  // The numbers have an outline in the background colour underneath so the dotted line doesn’t strike through them. Two
  // layers: paint-order would paint letter by letter and clip the one before.
  return chartFrame(
    204,
    `${svg}<g style="stroke:var(--bg);stroke-width:4px;stroke-linejoin:round">${labels}</g>${labels}${hitAreas}`,
    {
      aria: `${catName(id)} per month: ${bars.map(b => `${monthName(b.m)} ${e0(b.v)}${b.plan ? ' planned' : ''}`).join(', ')}${average ? `. Average ${e0(average)}` : ''}`,
    },
  );
}
/* ---------- Budget slider ---------- */
/*
 * It changes the stage from next month, like “Change budget”. Below it, what will be free in a year: calculated with
 * preview, as if it were already in the profile. catChart: the drawn slider; v its value (for a yearly budget the
 * yearly amount).
 */
let catChart = null;
let sliderFrame = 0;
const catValue = () => (catChart.v === catChart.start ? catChart.paidNow : catChart.v);
/** The stages with value v from next month, as savePlan writes them: later stages and one-offs stay */
const catStages = v =>
  planOf(catChart.id)
    .stages.filter(s => s.from !== catChart.next)
    .concat({ from: catChart.next, a: catChart.yr ? toMonthly(v) : v });
/** Free at the twelfth payday and the lowest balance from there on, with v as budget */
function catTrial(v) {
  return preview(
    () => {
      const p = planOf(catChart.id),
        old = p.stages;
      p.stages = catStages(v);
      return () => {
        p.stages = old;
      };
    },
    () => {
      const timeline = buildTimeline(),
        paydays = affordDays('buy').filter(payday => payday > timeline.today),
        payday = paydays[11] ?? paydays[paydays.length - 1];
      return { freeAt: freeAt(timeline, payday), lowest: timeline.balances[lowestDay(timeline, payday)] };
    },
  );
}
function catOutcome() {
  const chosen = catTrial(catValue()),
    compare = catChart.average != null && Math.round(catChart.average) !== Math.round(catValue()),
    recent = compare && (catChart.comparison || (catChart.comparison = catTrial(catChart.average)));
  const lead = compare ? `With ${e0(catChart.average)} as recently` : '';
  if (chosen.freeAt > 0 || (recent && recent.freeAt > 0))
    return `In a year this leaves <b class="blue">${e0(Math.max(0, chosen.freeAt))} free</b>.${compare ? ` ${lead} it would be <b>${e0(Math.max(0, recent.freeAt))}</b>.` : ''}`;
  return `In a year this leaves nothing free; the lowest balance would be <b>${e0(chosen.lowest)}</b>.${compare ? ` ${lead} it would be <b>${e0(recent.lowest)}</b>.` : ''}`;
}
const catButton = () => `Set ${e0(catChart.v)} from ${monthLabel(catChart.next)}`;
function catSlider(id, average) {
  const next = addM(CUR, 1),
    isYear = isYearly(id),
    factor = isYear ? 12 : 1,
    now = isYear ? toYearly(stageFor(id, next)) : stageFor(id, next),
    averageValue = average == null ? null : Math.round(average * factor);
  const rawMax = Math.max(now * 2, (averageValue || 0) * 1.3, 100 * (isYear ? 5 : 1)),
    max = rawMax < 1000 ? Math.ceil(rawMax / 100) * 100 : Math.ceil(rawMax / 500) * 500,
    step = max >= 1000 ? 50 : 10;
  const start = Math.min(max, Math.round(now / step) * step);
  catChart = { id, next, yr: isYear, paidNow: now, start, v: start, average: averageValue };
  return `<section id="cat-slider"><h2 class="pair"><span>${isYear ? 'Yearly budget' : 'Budget'} from ${monthLabel(next)}</span><span id="cat-value">${e0(now)}</span></h2>
  ${slider({ id: 'cat-budget', max, step, value: start, tickMark: averageValue, leftText: e0(0), rightText: e0(max), tickLabel: averageValue == null || averageValue > max * 0.86 || averageValue < max * 0.14 ? '' : 'Average', label: `Budget from ${monthName(next)} in euros` })}
  <p class="outcome" id="cat-outcome">${catOutcome()}</p>
  <button class="btn primary" id="cat-ok" data-act="catBudget" hidden>${catButton()}</button></section>`;
}

/* ---------- Transactions by merchant ---------- */
/** Numbers without cents as in the design; the single transaction shows them */
const catMoney = a => (a < -0.5 ? `+${e0(-a)}` : e0(a));
function catTransactions(id, tx) {
  const byMerchant = new Map();
  tx.forEach(t => {
    const m = merchantOf(t.n).toLowerCase() || t.id;
    (byMerchant.get(m) || byMerchant.set(m, []).get(m)).push(t);
  });
  const total = entries => entries.reduce((s, t) => s + t.a, 0);
  return [...byMerchant]
    .sort((a, b) => total(b[1]) - total(a[1]))
    .map(([m, entries]) => {
      const t = entries[0],
        single = entries.length === 1,
        name = single ? t.n || catName(id) : merchantOf(t.n),
        on = entries.map(x => ANOM.get(x.id)).find(Boolean),
        sub = single && t.sub && (catOf(id).subs || []).find(x => x.id === t.sub);
      const when = single
        ? formatLongDay(t.d)
        : entries.every(x => x.d === t.d)
          ? `${entries.length} times on ${formatLongDay(t.d)}`
          : `${entries.length} transactions`;
      const s = [
        when,
        on ? `<strong>${ANOM_LABEL[on.type]}</strong>` : '',
        sub ? esc(sub.name) : '',
        single && t.from ? `from ${esc(potOf(t.from).name)}` : '',
        single && t.trip ? `Trip ${esc(tripName(t.trip))}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      const open = !single && CAT_OPEN.has(m);
      return (
        listRow({
          t: esc(name),
          s,
          v: catMoney(total(entries)),
          mono: name,
          a: single
            ? `data-act="${t.k ? 'txk' : 'edit'}" data-id="${t.id}"`
            : `data-act="catMerchant" data-m="${esc(m)}" aria-expanded="${open}"`,
          noChevron: true,
        }) + (open ? `<div data-sub>${entries.map(x => txRow(x, { showDate: true })).join('')}</div>` : '')
      );
    })
    .join('');
}
/** Expanded merchants */
const CAT_OPEN = new Set();
/** catInfo only knows active categories; an archived one still has its transactions */
function archivedCategory(id, k) {
  const plan = planFor(id, k),
    spent = spentBy(k)[id] || 0,
    c = {
      id,
      plan,
      spent,
      over: spent > plan + 0.005,
      free: plan - spent,
      waiting: 0,
      back: (spentBy(k, true)[id] || 0) - spent,
      warn: false,
    };
  return isYearly(id) ? { ...c, yearly: true, perYear: yearInfo(id, k) } : c;
}
function subTotals(id, tx) {
  const subs = catOf(id).subs || [],
    by = subs
      .map(s => ({ name: s.name, v: tx.filter(t => t.sub === s.id).reduce((a, t) => a + t.a, 0) }))
      .filter(x => x.v);
  if (!by.length) return '';
  const rest = tx.filter(t => !subs.some(s => s.id === t.sub)).reduce((a, t) => a + t.a, 0);
  if (rest) by.push({ name: 'No subcategory', v: rest });
  return `<h2>Subcategories</h2>${by
    .sort((a, b) => b.v - a.v)
    .map(x => listRow({ t: esc(x.name), v: e2(x.v) }))
    .join('')}`;
}

registerActions({
  catM(b) {
    state.month = b.dataset.k;
    rerender();
  },
  catMerchant(b) {
    const m = b.dataset.m;
    if (!CAT_OPEN.delete(m)) CAT_OPEN.add(m);
    rerender();
    const next = view.querySelector(`[data-act="catMerchant"][data-m="${CSS.escape(m)}"]`);
    if (next) next.focus({ preventScroll: true });
  },
  category(b) {
    state.month = b.dataset.m || CUR;
    goTo(`category/${b.dataset.c}`);
  },
});
registerUndoable({
  catBudget() {
    planOf(catChart.id).stages = catStages(catChart.v);
    setLastMessage(
      `${catName(catChart.id)}: ${e0(catChart.v)}${catChart.yr ? ' a year' : ''} from ${monthYear(catChart.next)}`,
    );
    Store.saveProfile();
    rerender();
    toast(lastMessage);
  },
});
registerInputs({
  /** While sliding, only value, consequence and button, at most once per frame */
  'cat-budget'(f) {
    catChart.v = +f.value;
    if (!sliderFrame)
      sliderFrame = requestAnimationFrame(() => {
        sliderFrame = 0;
        const value = document.getElementById('cat-value');
        if (!value) return;
        value.textContent = e0(catValue());
        document.getElementById('cat-outcome').innerHTML = catOutcome();
        const b = document.getElementById('cat-ok');
        b.hidden = catChart.v === catChart.start;
        b.textContent = catButton();
      });
  },
});
