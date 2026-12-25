/**
 * “Can I afford it?”: name an amount, see from when it works and what it costs, and add it to the plan. The
 * calculation is in model/timeline.js (canAfford). While typing only the answer, bars and button are redrawn; the
 * fields stay put.
 */
import { CUR, formatLongDay, monthKey, monthLabel, monthName, MONTH_SHORT, nearDay } from '../core/dates.js';
import { e0, formatWhole, inputAmount, parseAmount, roundCents } from '../core/numbers.js';
import { state } from '../core/state.js';
import { joinWithAnd, capitalise, esc } from '../core/text.js';
import { pendingEffect } from '../model/forecast.js';
import { active, catName, planFor, planOf, spentBy, stageAmount } from '../model/items.js';
import { loanOf } from '../model/loans.js';
import { livePots, potBal, potOf } from '../model/pots.js';
import {
  affordDays,
  loansByPriority,
  canAfford,
  freeAt,
  PURCHASE,
  purchaseMatches,
  buildTimeline,
  setTimelineCache,
  tightReason,
  tightSpot,
  timelineCache,
} from '../model/timeline.js';
import { rememberPurchase } from '../pages/account.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { chartWidth, redrawMasthead, svgE, textWidth, svgText } from '../ui/charts.js';
import { masthead, selectLine } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { ico } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { setOneOff } from './plan.js';

const AFFORD_BUTTON = { buy: 100, monthly: 10, repay: 100 }; // Step of − and +
/** This many bars are visible; later paydays lie to the right and can be scrolled to */
const AFFORD_BARS = 7;
/** Calculate with this sheet’s timeline cache: it doesn’t change while the sheet is open */
export function affordWith(calculate) {
  const previousCache = timelineCache;
  setTimelineCache(draft.vlc);
  try {
    return calculate();
  } finally {
    setTimelineCache(previousCache);
  }
}
/** type 'repay': an extra repayment (from the loans sheet), otherwise a purchase */
export function openAfford(type) {
  const repay = type === 'repay' && loansByPriority().length > 0;
  setDraft({
    type: 'canAfford',
    entryType: repay ? 'repay' : 'buy',
    a: 500,
    i: null,
    fromPot: '',
    n: '',
    c: active().some(x => x.id === 'ak') ? 'ak' : (active()[0] || {}).id,
    vlc: {},
  });
  // When repaying, what counts is what is free on the next payday; that is usually the question
  if (repay) {
    const free = affordWith(() => {
      const line = buildTimeline(),
        i = affordDays('repay').find(j => j > line.today);
      return i == null ? 0 : freeAt(line, i);
    });
    if (free >= 100) draft.a = Math.min(free, Math.ceil(debtToday()));
  }
  draft.fresh = affordRefresh;
  showSheet('');
  affordRefresh();
}
/** The field is as wide as its number, so that the name gets the rest */
const amountWidth = f => {
  f.style.width = `${Math.max(1, f.value.length) + 0.3}ch`;
};
/** The whole sheet: on opening and when the kind of question changes */
function affordRefresh() {
  const button = AFFORD_BUTTON[draft.entryType],
    pots = draft.entryType === 'buy' ? livePots().filter(p => potBal(p.id) >= 1) : [],
    reserve = state.reserve;
  const name =
    draft.entryType === 'buy'
      ? `<input id="afford-name" maxlength="40" placeholder="What? e.g. sofa" aria-label="What for" value="${esc(draft.n)}" autocomplete="off">`
      : `<span class="was">${draft.entryType === 'repay' ? 'Extra repayment' : 'A month'}</span>`;
  sheetEl.innerHTML = `${head('Can I afford it?', 'Close')}
  <div class="price">${name}<label>€<input id="afford-amount" inputmode="decimal" aria-label="Amount in euros" value="${inputAmount(draft.a)}" autocomplete="off"></label><button data-act="affordMore" data-v="${-button}" aria-label="${button} euros less">${ico('minus', 17, 2)}</button><button data-act="affordMore" data-v="${button}" aria-label="${button} euros more">${ico('plus', 17, 2)}</button></div>
  <div id="afford-result" class="masthead" aria-live="polite"></div>
  <div id="afford-chart"></div>
  ${
    draft.entryType === 'repay'
      ? ''
      : `<div class="seg-ctl" role="group" aria-label="How often?">${[
          ['buy', 'Once'],
          ['monthly', 'Every month'],
        ]
          .map(
            ([a, t]) =>
              `<button data-act="affordType" data-v="${a}" aria-pressed="${draft.entryType === a}">${t}</button>`,
          )
          .join('')}</div>`
  }
  <div class="choices">${pots.length ? selectLine({ t: 'Paid from', id: 'afford-pot', opts: [['', 'Current account'], ...pots.map(p => [p.id, p.name])], value: draft.fromPot }) : ''}
  ${draft.entryType === 'repay' ? '' : selectLine({ t: 'Counts towards', id: 'afford-category', opts: active().map(c => [c.id, c.name]), value: draft.c })}</div>
  <button class="btn primary" data-act="affordPlan" id="afford-ok"></button>
  <p class="hint">Free means what you can spend without ${reserve > 0 ? `dropping below your reserve of ${e0(reserve)} within twelve months` : 'slipping into the red within twelve months'}.</p>`;
  amountWidth(document.getElementById('afford-amount'));
  affordAnswer();
}
/** Only the answer: statement, bars, button */
function affordAnswer() {
  const button = document.getElementById('afford-ok');
  const answer = (draft.G =
    draft.a > 0
      ? affordWith(() =>
          canAfford({
            entryType: draft.entryType,
            a: draft.a,
            i: draft.i ?? undefined,
            fromPot: draft.fromPot || undefined,
          }),
        )
      : null);
  const [verdict, sentence, target] = answer ? affordWith(() => affordSentence(answer)) : ['What amount?', '', null];
  redrawMasthead('afford-result', masthead(verdict, sentence));
  affordWith(() => affordBars(answer));
  draft.destination = target;
  button.hidden = !target;
  if (target) button.textContent = target.t;
}
/** The words for days and months of one answer, and the label of the button that adds it to the plan */
function phrases(days, today) {
  const monthly = draft.entryType === 'monthly',
    repay = draft.entryType === 'repay';
  const dayName = j => nearDay(days[j]) || formatLongDay(days[j]);
  const from = j => (monthly ? `from ${monthLabel(monthKey(days[j]))}` : `from ${dayName(j)}`);
  const forDay = j => (monthly ? from(j) : j === today ? 'today' : `for ${dayName(j)}`);
  // Repaying in a later month is only noted: it only counts once that month arrives
  const planAction = j => (repay && monthKey(days[j]) > CUR ? '– add as upcoming' : '– add to plan');
  const button = j => `${monthly ? capitalise(from(j)) : `For ${j === today ? 'today' : dayName(j)}`} ${planAction(j)}`;
  const isYes = j => `Yes, ${j === today ? 'today' : draft.i != null ? forDay(j) : from(j)}`;
  return { from, forDay, planAction, button, isYes };
}
/** [statement, sentence, what the button adds to the plan {i, a, t} or null] */
function affordSentence(answer) {
  const { before: line, i, ok } = answer,
    repay = draft.entryType === 'repay';
  const words = phrases(line.days, line.today);
  if (draft.entryType === 'buy' && answer.fromPot > 0.004 && answer.fromAccount < 0.005)
    return [
      words.isYes(i),
      `${esc(potOf(draft.fromPot).name)} covers it. Nothing changes in the current account.`,
      null,
    ];
  if (repay && !answer.pieces.length)
    return ['Already paid off', 'By then your loans are paid off according to the plan.', null];
  if (ok) return [words.isYes(i), yesSentence(answer), { i, a: draft.a, t: words.button(i) }];
  if (answer.earliestDay != null)
    return [
      'No, not yet',
      `${capitalise(words.forDay(i))}, there’d only be ${e0(answer.lowestBalance)}. ${capitalise(words.from(answer.earliestDay))} it works.`,
      { i: answer.earliestDay, a: draft.a, t: words.button(answer.earliestDay) },
    ];
  if (answer.atMost)
    return [
      'No, not that much',
      `At most <b>${e0(answer.atMost.a)}</b>${draft.entryType === 'monthly' ? ' a month' : ''} is possible in the next 12 months, namely ${words.forDay(answer.atMost.i)}.`,
      { ...answer.atMost, t: `${e0(answer.atMost.a)} ${words.planAction(answer.atMost.i)}` },
    ];
  return ['No, not right now', `Even without this expense, ${whyNothingFree(line)}`, null];
}
/** It works: what is free afterwards, the interest saved and what comes out of a pot */
function yesSentence(answer) {
  const { before: line, i, pieces } = answer;
  let interest = '';
  if (draft.entryType === 'repay') {
    const rest = Math.round(draft.a - pieces.reduce((s, t) => s + t.a, 0));
    const saved =
      answer.interestSaved >= 0.5 ? `Saves ${e0(answer.interestSaved)} interest` : 'This saves you no interest';
    const loans =
      pieces.length > 1
        ? `, spread across ${joinWithAnd(pieces.map(t => esc(loanOf(t.l).name)))}`
        : ` on ${esc(loanOf(pieces[0].l).name)}`;
    interest = ` ${saved}${loans}.${rest > 0 ? ` ${e0(rest)} is left over, as there is no debt beyond that.` : ''}`;
  }
  const fromPot =
    answer.fromPot > 0.004
      ? ` ${e0(answer.fromPot)} will come from ${esc(potOf(draft.fromPot).name)}; move it over when you buy.`
      : '';
  // What is free after adding: something planned today goes out tomorrow, just as it then appears in the line
  const remaining =
    answer.lowestBalance < state.reserve - 0.5
      ? 'After that you drop no lower than without it.'
      : `After that you still have <b class="blue">${e0(Math.max(0, freeAt(answer.after, Math.max(i, line.today + 1))))} free</b>.`;
  return `${remaining}${interest}${fromPot}`;
}
/** Where the balance gets tight even without the expense, and why */
function whyNothingFree(line) {
  const spot = tightSpot(line),
    reason = spot && tightReason(spot);
  let why = 'nothing is free';
  if (spot && spot.minus) why = `your account goes into the red in ${monthLabel(spot.k)}`;
  else if (state.reserve > 0)
    why = `your account falls ${spot ? `in ${monthLabel(spot.k)} ` : ''}below the reserve of ${e0(state.reserve)}`;
  if (!reason) return `${why}.`;
  const what = reason.entryType === 'extraRepayment' ? 'the planned extra repayments' : esc(reason.name);
  return `${why}. Reason: ${what} of ${e0(reason.a)}.`;
}
/** Index of the leftmost visible bar: the first possible or chosen one must be visible, a scrolled view stays */
function firstVisibleBar(scroller, slot, target, count) {
  let from = scroller ? Math.round(scroller.scrollLeft / slot) : 0;
  if (target >= 0 && (target < from || target >= from + AFFORD_BARS)) from = target - 3;
  return Math.max(0, Math.min(from, count - AFFORD_BARS));
}
const atLeastZero = v => Math.max(0, v);
/**
 * Bars: free money today and on the next paydays, the same figures as in Account, with the price as a line.
 * Monthly: light without, solid with the new expense. Each bar is a button and picks the point in time; answer is
 * null without an amount.
 */
function affordBars(answer) {
  const chartHost = document.getElementById('afford-chart'),
    line = buildTimeline(),
    days = affordDays(draft.entryType),
    count = days.length,
    monthly = draft.entryType === 'monthly';
  const free = days.map(i => atLeastZero(freeAt(answer && monthly ? answer.after : line, i))),
    freeWithout = monthly && answer ? days.map(i => atLeastZero(freeAt(line, i))) : null;
  const price = !monthly && answer && answer.fromAccount > 0.004 ? answer.fromAccount : 0,
    firstPossible = answer && answer.earliestDay != null ? days.indexOf(answer.earliestDay) : -1;
  const width = chartWidth(),
    slot = (width - 40) / Math.min(AFFORD_BARS, count),
    target = draft.i != null ? days.indexOf(draft.i) : firstPossible;
  const from = firstVisibleBar(chartHost.querySelector('.scroll-x'), slot, target, count);
  const visible = (freeWithout || free).slice(from, from + AFFORD_BARS).concat(free.slice(from, from + AFFORD_BARS)),
    max = Math.max(1, ...visible);
  const scale = Math.max(max, price ? Math.min(price * 1.1, max * 2.5) : 0, 100),
    top = 40,
    base = 262,
    toY = v => base - (Math.min(v, scale) / scale) * (base - top),
    priceY = price ? toY(price) : null;
  const fullWidth = width - 40 >= slot * count ? width : 40 + slot * count,
    buttons = [],
    labels = [];
  let svg = '';
  days.forEach((day, j) => {
    const x = 20 + j * slot + 3,
      barWidth = slot - 6,
      centre = x + barWidth / 2,
      v = free[j],
      isChosen = draft.i != null ? day === draft.i : j === firstPossible;
    const possible = firstPossible >= 0 && j >= firstPossible && v >= price - 0.5,
      barTop = toY(Math.max(v, freeWithout ? freeWithout[j] : 0));
    const bar = (value, fill, opacity) =>
      svgE('rect', {
        x,
        y: Math.min(toY(value), base - 3),
        width: barWidth,
        height: Math.max(3, base - toY(value)),
        rx: Math.min(5, Math.max(3, base - toY(value)) / 2),
        fill,
        opacity,
      });
    if (monthly)
      svg +=
        (freeWithout ? bar(freeWithout[j], 'var(--blue-h)') : '') +
        bar(v, isChosen ? 'var(--ink)' : answer ? 'var(--blue)' : 'var(--blue-h)');
    else if (price && possible) svg += splitBar({ x, width: barWidth, base, top: toY(v), priceY, isChosen });
    else svg += bar(v, isChosen ? 'var(--ink)' : 'var(--blue-h)');
    const text = formatWhole(v),
      fontSize = (textWidth(text, 1) * 14) / 15 > slot - 2 ? 11.5 : 14;
    let labelY = barTop - 9;
    if (priceY != null && labelY > priceY - 4 && labelY < priceY + 15) labelY = priceY - 7;
    labels[j] = { labelY, top: toY(v) };
    svg += svgText(centre, labelY, text, {
      a: 'middle',
      g: fontSize,
      w: isChosen ? 700 : 500,
      f: isChosen ? 'ink' : 'ink2',
    }).replace('<text ', '<text class="z" ');
    const k = monthKey(line.days[day]),
      shortName = monthName(k).length <= 4 ? monthName(k) : MONTH_SHORT[+k.slice(5) - 1],
      name = day === line.today ? 'Today' : shortName;
    if (isChosen)
      svg += svgE('rect', { x: centre - 25, y: base + 7, width: 50, height: 26, rx: 13, fill: 'var(--ink)' });
    svg += svgText(centre, base + 25, name, {
      a: 'middle',
      g: 14,
      w: isChosen ? 600 : 500,
      f: isChosen ? 'bg' : 'ink2',
    });
    const when = monthly ? `from ${monthLabel(k)}` : day === line.today ? 'Today' : formatLongDay(line.days[day]);
    buttons.push(
      `<button data-act="affordWhen" data-v="${day}" aria-pressed="${draft.i === day}" aria-label="${when}, ${e0(v)} free${freeWithout ? `, without the expense ${e0(freeWithout[j])}` : ''}${answer ? (possible ? ', works' : ', not yet possible') : ''}" style="left:${(20 + j * slot).toFixed(1)}px;width:${slot.toFixed(1)}px"></button>`,
    );
  });
  // A price far above all bars is off this scale: then no line
  if (price && price <= scale) svg += priceLine({ priceY, fullWidth, slot, from, labels, count });
  const focused =
    document.activeElement && chartHost.contains(document.activeElement) ? document.activeElement.dataset.v : null;
  chartHost.innerHTML = `<div class="chart"><div class="scroll-x" role="group" aria-label="When"><div style="width:${fullWidth.toFixed(1)}px"><svg viewBox="0 0 ${fullWidth.toFixed(1)} 298" width="${fullWidth.toFixed(1)}" height="298" aria-hidden="true">${svg}</svg>${buttons.join('')}</div></div></div>${freeWithout ? '<p class="hint">Light: without the new expense.</p>' : ''}`;
  chartHost.querySelector('.scroll-x').scrollLeft = from * slot;
  if (focused != null) chartHost.querySelector(`[data-v="${focused}"]`)?.focus({ preventScroll: true });
}
/** A bar the price fits into: the price at the bottom, what remains free above it */
function splitBar({ x, width, base, top, priceY, isChosen }) {
  const r = Math.min(5, Math.max(0, priceY - top)),
    f = v => v.toFixed(1);
  let svg = '';
  if (priceY - top > 0.5)
    svg += svgE('path', {
      d: `M${f(x)} ${f(priceY)}V${f(top + r)}Q${f(x)} ${f(top)} ${f(x + r)} ${f(top)}H${f(x + width - r)}Q${f(x + width)} ${f(top)} ${f(x + width)} ${f(top + r)}V${f(priceY)}Z`,
      fill: 'var(--blue)',
      opacity: isChosen ? null : 0.38,
    });
  return (
    svg +
    svgE('path', {
      d: `M${f(x)} ${base}V${f(priceY)}H${f(x + width)}V${base}Z`,
      fill: isChosen ? 'var(--ink)' : 'var(--extra)',
      opacity: isChosen ? null : 0.55,
    })
  );
}
/**
 * Dotted line at the price, with the word “Price” above it, but only where neither a bar nor its number is;
 * otherwise the word is left out
 */
function priceLine({ priceY, fullWidth, slot, from, labels, count }) {
  const svg = svgE('path', {
    d: `M20 ${priceY.toFixed(1)}H${(fullWidth - 20).toFixed(1)}`,
    stroke: 'var(--ink)',
    'stroke-width': 1.6,
    'stroke-dasharray': '1 5',
    'stroke-linecap': 'round',
  });
  const j = [0, 1, 2, 3, 4, 5, 6]
    .map(offset => from + offset)
    .find(n => n < count && labels[n].top > priceY && labels[n].labelY > priceY + 10);
  if (j == null) return svg;
  return (
    svg +
    svgText(23 + j * slot, priceY - 22, 'Price', { g: 14, w: 600, f: 'ink' }).replace('<text ', '<text class="z" ')
  );
}
const debtToday = () => state.loans.reduce((sum, l) => sum + l.bal, 0);
/* ---------- Add to plan ---------- */
/** Write extra repayments into the loans, one per month. paidNow: it goes out right away, not only on payday */
export function enterRepayments(parts) {
  parts.forEach(t => {
    const extras = loanOf(t.l).extras,
      o = extras.find(x => x.m === t.m) || extras[extras.push({ m: t.m, a: 0 }) - 1];
    o.a = roundCents(o.a + t.a);
    if (t.paidNow) o.paidNow = roundCents((o.paidNow || 0) + t.a);
  });
}
/**
 * Purchase into a category’s plan: a one-off whose `purchases` remember day and amount {d, a}, what for (n, shown in
 * the line) and in x similar expenses that already exist (see purchaseMatch). It adds to the budget even if that is
 * already overspent: open suggestions and upcoming expenses count as spent.
 */
export function addToPlan(c, d, a, n) {
  const m = monthKey(d),
    previous = planOf(c).outliers.find(o => o.m === m),
    pending = m === CUR && pendingEffect(m).cats[c];
  const base = Math.max(planFor(c, m), (spentBy(m, true)[c] || 0) + (pending ? pending.out : 0));
  const similar = purchaseMatches(c, m, a).map(t => t.id);
  setOneOff(c, {
    m,
    a: roundCents(base + a),
    note: (previous && previous.note) || PURCHASE,
    purchases: ((previous && previous.purchases) || []).concat({
      d: +d.slice(8, 10),
      a: roundCents(a),
      ...(n && { n }),
      ...(similar.length && { x: similar }),
    }),
  });
}
/** More per month from m: a new stage. What is already planned for later rises with it */
function addMonthlyToPlan(c, m, a) {
  const p = planOf(c),
    stage = { from: m, a: roundCents(stageAmount(c, m) + a) },
    raise = x => ({ ...x, a: roundCents(x.a + a) });
  p.stages = p.stages
    .filter(s => s.from !== m)
    .map(s => (s.from > m ? raise(s) : s))
    .concat(stage)
    .sort((x, y) => x.from.localeCompare(y.from));
  p.outliers = p.outliers.map(o => (o.m >= m ? raise(o) : o));
}

document.addEventListener('input', e => {
  if (!draft || draft.type !== 'canAfford') return;
  const field = e.target;
  if (field.id === 'afford-name') draft.n = field.value;
  if (field.id === 'afford-amount') {
    draft.a = Math.min(999999, Math.max(0, parseAmount(field.value)));
    amountWidth(field);
    affordAnswer();
  }
});
document.addEventListener('change', e => {
  if (!draft || draft.type !== 'canAfford') return;
  if (e.target.id === 'afford-pot') {
    draft.fromPot = e.target.value;
    affordAnswer();
  }
  if (e.target.id === 'afford-category') draft.c = e.target.value;
});

/** The button under the bars: enter the answer into the plan */
function addAnswerToPlan() {
  const { i, a } = draft.destination,
    answer = affordWith(() => canAfford({ entryType: draft.entryType, a, i, fromPot: draft.fromPot || undefined })),
    day = answer.before.days[i],
    month = monthLabel(monthKey(day));
  let purchase = null,
    message;
  if (draft.entryType === 'repay') {
    const { pieces } = answer;
    enterRepayments(pieces);
    message = `${e0(pieces.reduce((s, t) => s + t.a, 0))} extra repayment in ${monthLabel(pieces[0].m)} ${pieces.every(t => t.m > CUR) ? 'noted' : 'added to plan'}`;
  } else if (draft.entryType === 'buy') {
    const name = draft.n.trim();
    addToPlan(draft.c, day, answer.fromAccount, name);
    purchase = [day, draft.c, name];
    message = name
      ? `${name} added to plan`
      : `${e0(answer.fromAccount)} for ${catName(draft.c)} in ${month} added to plan`;
  } else {
    addMonthlyToPlan(draft.c, monthKey(day), a);
    message = `${e0(a)} more a month for ${catName(draft.c)} from ${month} added to plan`;
  }
  Store.saveProfile();
  closeSheet();
  toast(message);
  if (purchase) rememberPurchase(...purchase);
  rerender();
}

registerActions({
  canAfford: b => openAfford(b.dataset.v),
  affordType(b) {
    draft.entryType = b.dataset.v;
    draft.i = null;
    if (draft.entryType === 'monthly' && draft.a > 200) draft.a = 50;
    affordRefresh();
  },
  affordMore(b) {
    draft.a = Math.min(999999, Math.max(0, Math.round(draft.a) + +b.dataset.v));
    const field = document.getElementById('afford-amount');
    field.value = inputAmount(draft.a);
    amountWidth(field);
    affordAnswer();
  },
  // The chosen bar again: back to as early as possible
  affordWhen(b) {
    draft.i = draft.i === +b.dataset.v ? null : +b.dataset.v;
    affordAnswer();
  },
});
registerUndoable({
  affordPlan: () => addAnswerToPlan(),
});
