/**
 * Cash flow of a month: where the money comes from and where it goes, as a flow chart; below it the full calculation
 * and your plan.
 */
import {
  addM,
  CUR,
  formatLongDay,
  monthKey,
  monthLabel,
  monthName,
  monthsBetween,
  monthYear,
  range,
} from '../core/dates.js';
import { toCents, e0, e2, formatWhole, pct, signed0, signed2, sum } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND, LOAN_ITEM } from '../core/stored.js';
import { joinWithAnd, esc } from '../core/text.js';
import { endBalance, model, projectMonthEnd, shiftItems } from '../model/forecast.js';
import {
  active,
  catName,
  contractBased,
  euroAmount,
  isCat,
  isClosed,
  isYearly,
  itemOf,
  planFor,
  planOf,
  RHYTHM,
  spentBy,
  stageFor,
  toYearly,
} from '../model/items.js';
import { simulateLoan } from '../model/loans.js';
import { fixedPayments, potMoves } from '../model/matching.js';
import { contractOf } from '../model/pending.js';
import { leftover, oneOffNote, buildTimeline, TIMELINE_ONE_OFF } from '../model/timeline.js';
import { openUpcomingEntries, upcomingLabel, upcomingMonth } from '../model/upcoming.js';
import { rerender } from '../router.js';
import { itemsWithoutContract, noContractHint } from '../sheets/contracts.js';
import { savingsRate } from '../sheets/insights.js';
import { registerActions } from '../ui/actions.js';
import { columns, chartFrame, chartWidth, svgE, textWidth } from '../ui/charts.js';
import { heroNumber, listRow } from '../ui/components.js';
import { view } from '../ui/dom.js';
import { categoryIcon, ico, itemIcon, tone } from '../ui/icons.js';
import { head, setDraft, showSheet } from '../ui/sheet.js';
import { yearFor } from './year.js';

/* ---------- The calculation of a month ---------- */
/*
 * What is left over is the difference between the balances at two month ends (leftover), the same numbers as on Account.
 * planLines shows a future month by origin, each row calculated as in model/timeline.js.
 */
const ONLY_THIS_MONTH = 'this month only';
/** Already debited earlier but counts for a later month (see early in model/timeline.js) */
function alreadyPaid(k) {
  const live = projectMonthEnd(),
    early = live ? live.early : isClosed(CUR) ? shiftItems(CUR).filter(i => !i.late) : [];
  return early.filter(
    e =>
      e.m === k &&
      (!state.loans.some(l => e.name === `Loan instalment ${l.name}`) ||
        state.loans.some(
          l => e.name === `Loan instalment ${l.name}` && (k <= (l.asOf || CUR) || simulateLoan(l).some(r => r.k === k)),
        )),
  );
}
const byAmount = (a, b) => Math.abs(b.a) - Math.abs(a.a);
/** A planned one-off of an item or category, shown on its own; a is the part above the stage */
function outlierRow(id, name, k, a) {
  const outlier = planOf(id).outliers.find(o => o.m === k);
  return {
    g: `out-${id}`,
    t: esc(oneOffNote(outlier) || name),
    s: `${outlier.note ? `${esc(name)}, ` : ''}${ONLY_THIS_MONTH}`,
    a,
    act: `data-act="plan" data-c="${id}"`,
  };
}
/** Without contract amounts, what an item plans above its stage is a one-off */
function aboveStage(item, k) {
  if (contractBased(item)) return 0;
  const outlier = planOf(item.id).outliers.find(o => o.m === k);
  return outlier ? outlier.a - stageFor(item.id, k) : 0;
}
/** One contract due in the month; direction: 1 for income, -1 for expenses, a: what remains after the one-off */
function contractRow(item, due, a) {
  const v = due.v && contractOf(item, due.v),
    every = v ? +v.every || 1 : 1;
  const s = [
    v && v.name !== item.name ? esc(item.name) : '',
    every > 1 ? RHYTHM[every] || `every ${every} months` : '',
    v && v.occ ? 'occasional' : '',
  ]
    .filter(Boolean)
    .join(', ');
  const act = v ? `data-act="contract" data-p="${item.id}" data-v="${v.id}"` : `data-act="plan" data-c="${item.id}"`;
  return { t: esc(due.name), s, a, every, isRare: every > 1, act };
}
/** Income, contracts and saving: one row per due contract; one-offs above the stage are added to oneOffs */
function itemGroups(k, oneOffs) {
  const due = fixedPayments(k).filter(z => !z.l);
  return [
    ['in', 'Income', 1],
    ['fix', 'Contracts', -1],
    ['save', 'Saving', -1],
  ].map(([g, t, direction]) => {
    const sub = [];
    state.items
      .filter(item => item.g === g)
      .forEach(item => {
        const above = aboveStage(item, k),
          oneOff = above > 0.5 ? above : 0;
        if (oneOff) oneOffs.push(outlierRow(item.id, item.name, k, direction * oneOff));
        let toRemove = oneOff;
        due
          .filter(z => z.p === item.id)
          .forEach(z => {
            const taken = Math.min(toRemove, Math.abs(z.a));
            toRemove -= taken;
            sub.push(contractRow(item, z, z.a - direction * taken));
          });
      });
    return { g, t, sub };
  });
}
/** Loan instalments; extra repayments are added to oneOffs */
function loanGroup(k, oneOffs) {
  const sub = [];
  state.loans.forEach(l => {
    const sim = simulateLoan(l),
      r = k <= (l.asOf || CUR) ? { rate: l.rate, extra: 0 } : sim.find(z => z.k === k);
    if (!r) return;
    const last = sim.length && sim[sim.length - 1].k === k,
      act = `data-act="loan" data-l="${l.id}"`;
    sub.push({ t: esc(l.name), s: last ? 'last instalment, then paid off' : '', a: -r.rate, ending: last, act });
    if (r.extra > 0.004)
      oneOffs.push({ g: `extra-${l.id}`, t: `Extra repayment ${esc(l.name)}`, s: ONLY_THIS_MONTH, a: -r.extra, act });
  });
  return { g: 'loan', t: 'Loan instalments', sub };
}
/** The budget of each category as far as it isn’t booked for the month yet; one-offs are added to oneOffs */
function budgetGroup(k, booked, oneOffs) {
  const sub = active().map(c => {
    const planned = planFor(c.id, k),
      level = stageFor(c.id, k),
      outlier = planOf(c.id).outliers.find(o => o.m === k),
      open = Math.max(0, planned - (booked[c.id] || 0));
    const above = outlier ? Math.min(open, Math.max(0, planned - level)) : 0,
      oneOff = above > 0.5 ? above : 0;
    if (oneOff) oneOffs.push(outlierRow(c.id, c.name, k, -oneOff));
    let s = booked[c.id] ? `${e0(booked[c.id])} already booked` : '';
    if (outlier && planned < level - 0.5) s = `less this month, otherwise ${e0(level)}`;
    return { t: esc(c.name), s, a: -(open - oneOff), act: `data-act="plan" data-c="${c.id}"` };
  });
  return { g: 'var', t: 'Budget', sub };
}
/** Sum and subtext of a group, items by amount. Rare ones are named first: they explain how other months differ */
function summariseGroup(group) {
  const sub = group.sub.filter(x => Math.abs(x.a) >= 0.005);
  const names = sub
    .slice()
    .sort((a, b) => !!b.isRare - !!a.isRare || byAmount(a, b))
    .map(x => x.t);
  const ending = group.g === 'loan' ? sub.filter(x => x.ending).map(x => `${x.t}: last instalment`) : [];
  let s = joinWithAnd(names);
  if (ending.length) s = ending.join(', ');
  else if (names.length > 3) s = `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return { ...group, s, a: sub.reduce((total, x) => total + x.a, 0), sub: sub.sort(byAmount) };
}
/** What appears on its own: pot transfers, bookings and upcoming expenses of the month, amounts paid earlier */
function singleRows(k, unassigned, upcoming) {
  const transfers = potMoves(k).map(t => ({
    g: `transfer-${t.id}`,
    t: esc(t.n),
    s: t.a > 0 ? 'from current account into pot' : 'from pot to current account',
    a: -t.a,
    act: `data-act="pot" data-p="${t.pot}"`,
  }));
  const booked = unassigned.map(t => ({
    g: `tx-${t.id}`,
    t: esc(t.n || catName(t.c)),
    s: `already booked on ${formatLongDay(t.d)}`,
    a: -t.a,
    act: `data-act="edit" data-id="${t.id}"`,
  }));
  const expected = upcoming.map(v => ({
    g: `vm-${v.id}`,
    t: esc(upcomingLabel(v)),
    s: `expected on ${formatLongDay(v.d)}`,
    a: -v.a,
    act: `data-act="vmopen" data-id="${v.id}"`,
  }));
  const early = alreadyPaid(k).map((e, i) => ({
    g: `early-${i}`,
    t: esc(e.name),
    s: `already in ${monthName(monthKey(e.d))} ${e.a > 0 ? '(debited)' : '(received)'}`,
    a: e.a,
    act: '',
  }));
  return transfers.concat(booked, expected, early);
}
/**
 * Rows {g: key, t: name, a: amount from the account’s point of view, s: subtext, act: target, sub: single items to
 * expand} of the month monthsAhead months from now
 */
function planLines(monthsAhead) {
  const k = addM(CUR, monthsAhead),
    oneOffs = [];
  const unassigned = state.tx.filter(t => monthKey(t.d) === k && !t.from && (!t.k || t.k === KIND.unassigned)),
    upcoming = openUpcomingEntries().filter(v => upcomingMonth(v) === k);
  const groups = itemGroups(k, oneOffs);
  groups.splice(2, 0, loanGroup(k, oneOffs));
  groups.push(budgetGroup(k, unassigned.length || upcoming.length ? spentBy(k, true) : {}, oneOffs));
  return groups
    .map(summariseGroup)
    .filter(group => group.sub.length)
    .concat(oneOffs.sort(byAmount), singleRows(k, unassigned, upcoming));
}
const FLOW = [
  ['fix', 'Contracts', 'lilac', 'data-act="fixedCosts"'],
  ['loan', 'Loans', 'rose', 'data-act="debt"'],
  ['save', 'Saving', 'mint', 'data-act="fixedCosts"'],
  ['var', 'Everyday', 'butter', 'data-act="monthView" data-v=""'],
  ['transfer', 'Transfers and other', 'grey', ''],
];
const SPECIAL_SHOWN = 3;
/** Collects the amounts of a month in cents. inflow: income rows, g: per group, special: single one-off expenses */
function collector() {
  const sums = { inflow: [], g: { fix: 0, loan: 0, save: 0, var: 0, transfer: 0 }, special: [] };
  sums.incoming = (name, v, act = '') => {
    if (!v) return;
    const x = sums.inflow.find(z => z.name === name && z.act === act);
    if (x) x.c += v;
    else sums.inflow.push({ name, c: v, act });
  };
  // Expense v (cents) in group g; a reversed sign is income
  sums.outgoing = (g, v) => {
    if (v >= 0) sums.g[g] += v;
    else sums.incoming('Refunds', -v);
  };
  // Taken out of group g and shown on its own
  sums.separately = (g, name, v, act) => {
    const n = Math.min(v, sums.g[g]);
    if (n <= 0) return;
    sums.g[g] -= n;
    sums.special.push({ name, c: n, act });
  };
  return sums;
}
/**
 * Future month: from the calculation rows. One-time items and contracts that come at most twice a year are one-off
 * expenses from TIMELINE_ONE_OFF; smaller ones stay in their group.
 */
function flowPlan(sums, k) {
  const isLarge = v => v >= TIMELINE_ONE_OFF * 100,
    early = alreadyPaid(k),
    deferred = [];
  const homeGroup = id => (isCat(id) ? 'var' : (itemOf(id) || {}).g === 'save' ? 'save' : 'fix');
  planLines(monthsBetween(CUR, k)).forEach(z => {
    if (z.sub) {
      z.sub.forEach(x => {
        const v = toCents(x.a);
        if (z.g === 'in') {
          if (v > 0) sums.incoming(x.t, v, x.act);
          else sums.g.transfer -= v;
        } else if (v > 0) sums.incoming('Refunds', v);
        else if (z.g === 'fix' && x.every >= 6 && isLarge(-v)) sums.special.push({ name: x.t, c: -v, act: x.act });
        else sums.g[z.g] -= v;
      });
      return;
    }
    const type = z.g.split('-')[0],
      v = toCents(z.a);
    // Already flowed earlier: it doesn’t count again in its group (below, once all groups are there)
    if (type === 'early') deferred.push(early[+z.g.slice(6)]);
    else if (v > 0) sums.incoming(type === 'transfer' ? 'From the pot' : z.t, v, z.act);
    else if (type === 'transfer') sums.g.save -= v;
    else if (isLarge(-v)) sums.special.push({ name: z.t, c: -v, act: z.act });
    else sums.g[type === 'extra' ? 'loan' : type === 'out' ? homeGroup(z.g.slice(4)) : 'var'] -= v;
  });
  deferred.forEach(e => {
    let v = toCents(e.a);
    if (v < 0) {
      sums.inflow.forEach(x => {
        const n = Math.min(x.c, -v);
        x.c -= n;
        v += n;
      });
      sums.g.transfer -= v;
      return;
    }
    const x = state.items.find(p => (p.contracts || []).some(w => w.name === e.name));
    const g = state.loans.some(l => e.name === `Loan instalment ${l.name}`)
      ? 'loan'
      : x && x.g === 'save'
        ? 'save'
        : 'fix';
    const n = Math.min(sums.g[g], v);
    sums.g[g] -= n;
    sums.incoming('Paid earlier', v - n);
  });
}
/** Current and past month: from the base calculation. Everyday money is spent plus open budget. */
function flowActual(sums, k) {
  const figures = model(k),
    threshold = TIMELINE_ONE_OFF * 100;
  figures.lines.inc.forEach(p => sums.incoming(esc(p.name), toCents(p.v), `data-act="plan" data-c="${p.id}"`));
  figures.lines.fix.forEach(p => sums.outgoing(p.id === LOAN_ITEM ? 'loan' : 'fix', toCents(p.v)));
  figures.lines.save.forEach(p => sums.outgoing('save', toCents(p.v)));
  sums.outgoing('var', toCents(figures.varEff));
  // What was planned above the stage and really got that high
  active().forEach(c => {
    const o = planOf(c.id).outliers.find(z => z.m === k);
    if (!o) return;
    const level = stageFor(c.id, k),
      n = toCents(
        Math.min(planFor(c.id, k) - level, (figures.spent[c.id] || 0) + (figures.openByCategory[c.id] || 0) - level),
      );
    if (n >= threshold)
      sums.separately('var', esc(oneOffNote(o) || c.name), n, `data-act="category" data-c="${c.id}" data-m="${k}"`);
  });
  const due = fixedPayments(k);
  figures.lines.fix.forEach(p => {
    const z = itemOf(p.id);
    if (!z) return;
    let rest = toCents(p.v);
    const separately = (name, v, act) => {
      const n = Math.min(v, rest);
      rest -= n;
      sums.separately('fix', name, n, act);
    };
    due
      .filter(f => f.p === p.id && f.v)
      .forEach(f => {
        const v = contractOf(z, f.v);
        if (v && +v.every >= 6 && toCents(-f.a) >= threshold)
          separately(esc(f.name), toCents(-f.a), `data-act="contract" data-p="${p.id}" data-v="${v.id}"`);
      });
    const o = !contractBased(z) && planOf(p.id).outliers.find(a => a.m === k),
      n = o ? toCents(o.a - stageFor(p.id, k)) : 0;
    if (n >= threshold) separately(esc(oneOffNote(o) || z.name), n, `data-act="plan" data-c="${p.id}"`);
  });
  state.loans.forEach(l => {
    const r = k > (l.asOf || CUR) && simulateLoan(l).find(z => z.k === k),
      n = r ? toCents(r.extra) : 0;
    if (n >= threshold)
      sums.separately('loan', `Extra repayment ${esc(l.name)}`, n, `data-act="loan" data-l="${l.id}"`);
  });
}
/** null: there is no data for the month. name and sub are ready-made HTML. */
export function flowData(k, timeline = buildTimeline()) {
  const left = leftover(k, timeline);
  if (left == null) return null;
  const sums = collector(),
    rest = toCents(left);
  if (k > CUR) flowPlan(sums, k);
  else flowActual(sums, k);
  const total = () =>
    sums.inflow.reduce((s, x) => s + x.c, 0) -
    Object.values(sums.g).reduce((s, v) => s + v, 0) -
    sums.special.reduce((s, x) => s + x.c, 0);
  // What the groups don’t explain (transfers, shifted items) is shown separately from €1; the largest group absorbs
  // rounding cents
  const unexplained = rest - total(),
    largest = Object.keys(sums.g).sort((a, b) => sums.g[b] - sums.g[a])[0];
  if (unexplained >= 100) sums.incoming('Transfers and other', unexplained);
  else if (unexplained <= -100) sums.g.transfer -= unexplained;
  else if (sums.g[largest] >= unexplained && sums.g[largest] > 0) sums.g[largest] -= unexplained;
  else if (unexplained > 0) sums.incoming('Transfers and other', unexplained);
  else sums.g.transfer -= unexplained;
  const when = `only in ${monthLabel(k)}`,
    bySize = sums.special.sort((a, b) => b.c - a.c),
    others = bySize.slice(SPECIAL_SHOWN);
  const special = bySize
    .slice(0, SPECIAL_SHOWN)
    .concat(others.length ? [{ name: 'Other one-off expenses', c: others.reduce((s, x) => s + x.c, 0), act: '' }] : [])
    .map(x => ({ g: 'special', name: x.name, tone: 'peach', a: x.c / 100, sub: when, act: x.act }));
  const bands = FLOW.filter(([id]) => sums.g[id] > 0)
    .map(([id, name, shade, act]) => ({ g: id, name, tone: shade, a: sums.g[id] / 100, sub: '', act }))
    .concat(special);
  const inflow = sums.inflow.filter(x => x.c > 0).map(x => ({ name: x.name, a: x.c / 100, act: x.act }));
  return {
    incoming: inflow.reduce((s, x) => s + toCents(x.a), 0) / 100,
    drawn: Math.max(0, -rest) / 100,
    groupList: bands,
    rest: rest / 100,
    inflow,
  };
}
/* ---------- The flow chart ---------- */
/*
 * On the left what comes in (and what the account adds), on the right the groups. Bands are as tall as their share, at
 * least 4 px. The labels are full-width buttons, each at least 44 px tall, so the bands move apart.
 */
function flowGraphic(flow, k) {
  const targets = flow.groupList.concat(
    flow.rest > 0 ? [{ g: 'rest', name: 'Left over', tone: 'blue', a: flow.rest, sub: '', act: '' }] : [],
  );
  const total = targets.reduce((svg, x) => svg + x.a, 0);
  if (!(total > 0)) return '';
  const width = chartWidth(),
    leftX = 20,
    barWidth = 8,
    rightX = Math.round((168 * Math.min(width, 440)) / 402),
    labelX = rightX + 20,
    middle = (leftX + barWidth + rightX) / 2;
  let y = 0,
    before = null;
  targets.forEach(e => {
    e.h = Math.max(4, (e.a / total) * 300);
    // Two lines if the name doesn’t fit next to the amount: the width at 16 px from the one measured at 13 px
    const space = width - 20 - labelX - textWidth(formatWhole(e.a), true) * 1.07 - 10,
      rows = (textWidth(e.name.replace(/&#?\w+;/g, 'x')) * 16) / 13 > space ? 2 : 1;
    e.boxHeight = Math.max(44, rows * 19 + (e.sub ? 17 : 0) + 6);
    e.y = Math.max(
      y,
      before ? before.y + before.h / 2 + (before.boxHeight + e.boxHeight) / 2 - e.h / 2 : e.boxHeight / 2 - e.h / 2,
    );
    y = e.y + e.h + 11;
    before = e;
  });
  const height = Math.ceil(Math.max(before.y + before.h, before.y + before.h / 2 + before.boxHeight / 2)),
    totalSum = targets.reduce((svg, e) => svg + e.h, 0);
  const top = targets[0].y + (before.y + before.h - targets[0].y - totalSum) / 2,
    incomeHeight = (totalSum * flow.incoming) / total,
    f = v => v.toFixed(1);
  let svg = '',
    sourceY = top,
    buttons = '';
  if (flow.incoming > 0)
    svg += svgE('rect', { x: leftX, y: top, width: barWidth, height: incomeHeight, rx: 4, fill: 'var(--ink)' });
  if (flow.drawn > 0)
    svg += svgE('rect', {
      x: leftX,
      y: top + incomeHeight + (incomeHeight ? 2 : 0),
      width: barWidth,
      height: Math.max(4, totalSum - incomeHeight - (incomeHeight ? 2 : 0)),
      rx: 4,
      fill: 'var(--muted)',
    });
  targets.forEach(e => {
    const rest = e.g === 'rest',
      area = rest ? 'var(--blue)' : `var(--${e.tone === 'grey' ? 'fill2' : `${e.tone}-1`})`;
    svg +=
      svgE('path', {
        class: 'band',
        'data-g': e.g,
        d: `M${leftX + barWidth} ${f(sourceY)}C${middle} ${f(sourceY)} ${middle} ${f(e.y)} ${rightX} ${f(e.y)}V${f(e.y + e.h)}C${middle} ${f(e.y + e.h)} ${middle} ${f(sourceY + e.h)} ${leftX + barWidth} ${f(sourceY + e.h)}Z`,
        fill: area,
      }) +
      svgE('rect', {
        x: rightX,
        y: e.y,
        width: barWidth,
        height: e.h,
        rx: Math.min(4, e.h / 2),
        fill: rest ? 'var(--curve)' : `var(--${e.tone === 'grey' ? 'muted' : `${e.tone}-2`})`,
      });
    sourceY += e.h;
    const tag = e.act ? 'button' : 'div',
      styleAttr = `style="top:${f(e.y + e.h / 2 - e.boxHeight / 2)}px;height:${e.boxHeight}px;padding-left:${labelX}px"`;
    buttons += `<${tag} class="fz${rest ? ' blue' : e.g === 'special' ? ' bold' : ''}" data-g="${e.g}" data-a="${e.a}" ${styleAttr}${e.act ? ` ${e.act} aria-label="${e.name}: ${e0(e.a)}${e.sub ? `, ${e.sub}` : ''}"` : ''}><span class="fn"><i>${e.name}</i>${e.sub ? `<small>${e.sub}</small>` : ''}</span><b>${formatWhole(e.a)}</b></${tag}>`;
  });
  const isPast = k < CUR,
    inflow = `${e0(flow.incoming)} ${isPast ? 'came' : 'comes'} in`,
    fromAccount = `${e0(flow.drawn)} ${isPast ? 'came' : 'comes'} from the account`;
  return `<div class="flow"><p class="flow-in">${flow.incoming > 0 ? inflow : fromAccount}${flow.incoming > 0 && flow.drawn > 0 ? `<span><i></i>${fromAccount}</span>` : ''}</p>
    <div class="chart"><svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">${svg}</svg>${buttons}</div></div>`;
}
/* ---------- The page ---------- */
/** Keys of the expanded rows */
export const PLAN_OPEN = new Set();
/** Entering the page anew shows everything collapsed */
window.addEventListener('hashchange', e => {
  if (/#month\/flow$/.test(e.newURL)) PLAN_OPEN.clear();
});
const chevron = isUp =>
  `<span class="chev" style="display:inline-flex${isUp ? ';transform:rotate(180deg)' : ''}">${ico('down', 18, 2)}</span>`;
/** Indented row below an expanded one */
const subRow = o => listRow({ ...o, leading: '<span class="glyph"></span>' });
/** Cash flow of month k in four parts for monthPage: big number, sentence, flow chart, everything below */
export function flowPart(k) {
  const timeline = buildTimeline(),
    flow = flowData(k, timeline),
    planSection = `<section id="items">${planItems()}</section>`;
  if (!flow)
    return {
      headline: '–',
      sentence: 'There’s no data for this month.',
      upper: '',
      lowerPart: `<section id="plan-month"></section>${planSection}`,
    };
  const rest = Math.round(flow.rest),
    monthsAhead = monthsBetween(CUR, k),
    end = monthsAhead > 0 ? timeline.balanceAtMonthEnd(monthsAhead) : endBalance(k),
    label = monthLabel(k);
  const special = flow.groupList.filter(g => g.g === 'special').reduce((s, g) => s + g.a, 0);
  let sentence = `left over in ${label}.`;
  if (rest < 0) sentence = `more out than in during ${label}.`;
  else if (k >= CUR && Math.round(special)) sentence = `left over after ${e0(special)} of one-off expenses.`;
  return {
    headline: rest < 0 && end < -0.5 ? `<span class="warn">${heroNumber(flow.rest)}</span>` : heroNumber(flow.rest),
    sentence,
    upper: flowGraphic(flow, k),
    lowerPart: `<section id="plan-month">${planCalculation(k, flow, end)}</section>${planSection}`,
  };
}
/** Icon and tone of a calculation row, by its key */
function lineTile(g) {
  const [type, ...rest] = g.split('-'),
    id = rest.join('-');
  if (type === 'out')
    return { sym: isCat(id) ? categoryIcon(id) : itemIcon(itemOf(id) || { name: '', g: 'fix' }), tone: 'peach' };
  const [sym, shade] = {
    in: ['incoming', 'blue'],
    fix: ['receipt', 'lilac'],
    loan: ['loan', 'rose'],
    extra: ['loan', 'rose'],
    save: ['piggyBank', 'mint'],
    var: ['tag', 'butter'],
    transfer: ['reallocate', ''],
    special: ['calendar', 'peach'],
    tx: ['receipt', ''],
    vm: ['calendar', ''],
    early: ['clock', ''],
  }[type];
  return { sym, tone: shade };
}
/**
 * The full calculation of the month. In the future each row with its items to expand, otherwise the groups from
 * flowData.
 */
function planCalculation(k, flow, end) {
  const rest = flow.rest,
    isShort = Math.round(rest) < 0,
    voluntary = sum(state.loans.flatMap(l => l.extras.filter(x => x.m === k).map(x => x.a)));
  let rows,
    withCents = false;
  if (k > CUR) {
    // All rows in whole euros as long as they still add up to the amount below, otherwise with cents
    const lines = planLines(monthsBetween(CUR, k));
    withCents = lines.reduce((s, z) => s + Math.round(z.a), 0) !== Math.round(rest);
    const amount = a => (withCents ? signed2(toCents(a) / 100) : signed0(a)),
      itemAmount = a => (Math.abs(a - Math.round(a)) > 0.004 ? signed2(a) : signed0(a));
    rows = lines
      .map(z => {
        const data = ` data-a="${toCents(z.a) / 100}"`;
        if (!z.sub) {
          const r = listRow({
            t: z.t,
            s: z.s,
            v: amount(z.a),
            cls: z.a > 0 ? 'plus' : '',
            a: z.act ? z.act + data : '',
            ...lineTile(z.g),
          });
          return z.act ? r : r.replace('class="row with-icon"', `class="row with-icon"${data}`);
        }
        const open = PLAN_OPEN.has(z.g);
        return (
          listRow({
            t: z.t,
            s: open ? '' : z.s,
            v: amount(z.a) + chevron(open),
            cls: z.a > 0 ? 'plus' : '',
            a: `data-act="pmExpand" data-g="${z.g}" aria-expanded="${open}"${data}`,
            noChevron: true,
            ...lineTile(z.g),
          }) +
          (open
            ? `<div data-sub="${z.g}">${z.sub.map(x => subRow({ t: x.t, s: x.s, v: itemAmount(x.a), cls: x.a > 0 ? 'plus' : '', a: `${x.act} data-a="${toCents(x.a) / 100}"` })).join('')}</div>`
            : '')
        );
      })
      .join('');
  } else {
    const entries = [{ g: 'in', name: 'Income', a: flow.incoming, act: '' }].concat(
      flow.groupList.map(x => ({ ...x, a: -x.a })),
    );
    withCents = entries.reduce((s, z) => s + Math.round(z.a), 0) !== Math.round(rest);
    rows = entries
      .map(z => {
        const r = listRow({
          t: z.name,
          s: z.sub || '',
          v: withCents ? signed2(z.a) : signed0(z.a),
          cls: z.a > 0 ? 'plus' : '',
          a: z.act ? `${z.act} data-a="${z.a}"` : '',
          ...lineTile(z.g),
        });
        return z.act ? r : r.replace('class="row with-icon"', `class="row with-icon" data-a="${z.a}"`);
      })
      .join('');
  }
  return `<h2>${monthYear(k)}</h2>${rows}
  <div class="row sum" data-a="${rest}"><span class="grow">${isShort ? 'Shortfall' : 'Left over'}</span><span class="amt${isShort ? ' warn' : ''}">${withCents ? e2(Math.abs(rest)) : e0(Math.abs(rest))}</span></div>
  ${listRow({ t: `Balance at end of ${monthName(k)}`, v: e0(end), cls: end < -0.5 ? 'warn' : '' })}
  ${k > CUR && voluntary > 0.005 ? `<p class="hint">Noted voluntarily: ${e0(voluntary)} extra repayment. It only counts once the month arrives.</p>` : ''}
  <div class="btn-row">${k < CUR ? '' : `<button class="btn" data-act="monthplan" data-m="${k}">Plan ${monthName(k)}</button>`}<button class="btn" data-act="year" data-y="${yearFor(k)}">Year ${yearFor(k)}</button></div>`;
}
/* ---------- Your plan: per group the total for next month, expanded per item ---------- */
/** In words, how the plan of an item or category behaves over the next twelve months */
function planWords(id) {
  const next = addM(CUR, 1),
    months = range(next, addM(CUR, 12)),
    item = !isCat(id) && itemOf(id),
    words = [];
  if (isCat(id) && isYearly(id)) return `${e0(toYearly(stageFor(id, next)))} a year`;
  const n = item ? (item.contracts || []).length : 0;
  if (n) words.push(n === 1 ? '1 contract' : `${n} contracts`);
  // For contracts only what runs monthly counts: rare payments are not a new level
  const stages = months.map(k => stageFor(id, k)),
    i = stages.findIndex(v => Math.abs(v - stages[0]) > 0.005);
  if (i > 0) words.push(`from ${monthLabel(months[i])} ${euroAmount(stages[i])}`);
  if (!contractBased(item)) {
    const o = planOf(id)
      .outliers.filter(z => months.includes(z.m))
      .sort((a, b) => a.m.localeCompare(b.m));
    if (o.length === 1) words.push(`in ${monthLabel(o[0].m)} ${euroAmount(o[0].a)}`);
    else if (o.length) words.push(`${o.length} one-offs`);
  }
  if (i > 0 && !n) words.unshift(euroAmount(stages[0]));
  return words.join(', ') || (stages[0] > 0.004 ? 'same every month' : 'nothing planned');
}
const inYear = id => range(addM(CUR, 1), addM(CUR, 12)).some(k => Math.abs(planFor(id, k)) >= 0.5);
const PLAN_GROUPS = [
  ['in', 'Income', 'items'],
  ['fix', 'Contracts', 'items'],
  ['save', 'Saving', 'items'],
  ['var', 'Budgets', 'categories'],
];
function planItems() {
  const next = addM(CUR, 1),
    amount = id => euroAmount(Math.round(planFor(id, next) * 100) / 100);
  const groups = PLAN_GROUPS.map(([g, name, word]) => {
    const entries = g === 'var' ? active() : state.items.filter(p => p.g === g),
      open = PLAN_OPEN.has(`p-${g}`);
    const total = entries.reduce((s, x) => s + planFor(x.id, next), 0),
      n = entries.length;
    let html = listRow({
      t: name,
      s: `${n} ${n === 1 ? (g === 'var' ? 'category' : 'item') : word}`,
      v: e0(total) + chevron(open),
      a: `data-act="acc" data-g="${g}" aria-expanded="${open}"`,
      noChevron: true,
      ...lineTile(g),
    });
    if (open) {
      const used = entries.filter(x => inYear(x.id)),
        empty = entries.filter(x => !inYear(x.id)),
        without = itemsWithoutContract().filter(x => x.g === g);
      html +=
        used
          .map(x =>
            listRow({
              t: esc(x.name),
              s: planWords(x.id),
              v: amount(x.id),
              a: `data-act="plan" data-c="${x.id}"`,
              sym: g === 'var' ? categoryIcon(x.id) : itemIcon(x),
              tone: g === 'var' ? tone(x.id) : '',
            }),
          )
          .join('') +
        (empty.length
          ? `<p class="hint">No amount in the next 12 months:</p><div class="cat-grid">${empty.map(x => `<button class="chip" data-act="plan" data-c="${x.id}">${esc(x.name)}</button>`).join('')}</div>`
          : '') +
        (without.length ? noContractHint() : '');
    }
    return html;
  }).join('');
  const savings = savingsRate(),
    cur = savings.rows.find(r => r.plan),
    rate = savings.avg ?? (cur ? cur.rate : null);
  return `<h2>Your plan</h2><p class="hint">The amounts apply in ${monthLabel(next)}.</p>${groups}
  ${listRow({ t: 'Reserve', s: 'always stays in the current account', v: e0(state.reserve), a: 'data-act="reserve"', sym: 'shield' })}
  ${rate == null ? '' : listRow({ t: 'Savings rate', s: savings.avg != null ? 'How much of your income you save' : `in ${monthName(CUR)} as planned`, v: pct(rate), a: 'data-act="savingsRate"', sym: 'trend' })}`;
}
/* ---------- Savings rate (sheet) ---------- */
export function openSavingsRate() {
  const savings = savingsRate();
  if (!savings.rows.length) return;
  const cur = savings.rows.find(r => r.plan),
    last = savings.rows[savings.rows.length - 1].k;
  setDraft({ type: 'info', fresh: openSavingsRate });
  showSheet(`${head('Savings rate')}
  <h2 class="statement">${savings.avg != null ? `On average, ${pct(savings.avg)} of your income goes into savings` : `In ${monthName(CUR)}, as planned, ${pct(cur.rate)} of your income goes into savings`}</h2>
  <p class="lede">The savings rate is the share of your income that goes into savings.${cur ? ` The light column is ${monthName(CUR)} as planned.` : ''}</p>
  ${chartFrame(
    190,
    columns({
      rows: savings.rows.map(r => ({ k: r.k, v: r.rate * 100, plan: r.plan })),
      selected: last,
      label: r => (r.k === last ? pct(r.v / 100) : ''),
      refLine: savings.avg != null ? { v: savings.avg * 100, t: `Average ${pct(savings.avg)}` } : null,
    }),
    { aria: `Savings rate from ${monthYear(savings.rows[0].k)} to ${monthYear(last)}` },
  )}
  ${savings.rows
    .slice()
    .reverse()
    .map(r =>
      listRow({ t: monthYear(r.k), s: `${e0(r.save)} of ${e0(r.inc)}${r.plan ? ', as planned' : ''}`, v: pct(r.rate) }),
    )
    .join('')}
  <p class="hint">${savings.n ? 'Closed months count according to the bank. Months without transactions are left out.' : 'No month has been closed according to the bank yet.'}</p>`);
}

/** Expands or collapses a row; focus stays on it */
function togglePlanRow(key, selector) {
  if (PLAN_OPEN.has(key)) PLAN_OPEN.delete(key);
  else PLAN_OPEN.add(key);
  rerender();
  const b = view.querySelector(selector);
  if (b) b.focus({ preventScroll: true });
}

registerActions({
  acc(b) {
    togglePlanRow(`p-${b.dataset.g}`, `#items [data-act="acc"][data-g="${b.dataset.g}"]`);
  },
  pmExpand(b) {
    togglePlanRow(b.dataset.g, `#plan-month [data-act="pmExpand"][data-g="${b.dataset.g}"]`);
  },
  savingsRate() {
    openSavingsRate();
  },
});
