/**
 * Categories, items with their contracts, and plans: what is planned for a month, what was spent, budgets per year, and
 * contract payments that differ from the plan.
 */
import {
  addM,
  CUR,
  DAY,
  DAYS_THIS_MONTH,
  dParse,
  dueDate,
  monthKey,
  monthName,
  monthsBetween,
  monthYear,
  range,
} from '../core/dates.js';
import { e0, e2 } from '../core/numbers.js';
import { DEFAULT_CATEGORY_NAMES, state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { esc } from '../core/text.js';
import { upcomingByCat } from './upcoming.js';

/* ---------- Categories, items, contracts ---------- */
export const catOf = id =>
  state.cats.find(c => c.id === id) || { id, name: DEFAULT_CATEGORY_NAMES[id] || id, icon: 'tag', archived: true };
/** Sensitive categories are only given to the AI and Claude as monthly totals */
export const isSensitive = id => !!catOf(id).sens;
export const catName = id => catOf(id).name;
export const active = () => state.cats.filter(c => !c.archived);
export const itemOf = id => state.items.find(p => p.id === id);
export const planOf = id => state.plans[id] || (itemOf(id) || {}).plan;
export const isCat = id => !!state.plans[id];
export const itemName = id => (isCat(id) ? catName(id) : itemOf(id).name);
/** Is the contract due in month k by its rhythm? This decides which month a payment counts for (assignMonth). */
export const isDue = (v, k) =>
  k >= (v.anchor || '2000-01') &&
  (!v.end || k <= v.end) &&
  monthsBetween(v.anchor || '2000-01', k) % (+v.every || 1) === 0;
export const isSkipped = (v, k) => (v.skip || []).includes(k);
/** Planned and expected in month k: due and not skipped */
export const isExpected = (v, k) => isDue(v, k) && !isSkipped(v, k);
export const contractBased = x => !!x && (x.contracts || []).some(v => +v.a > 0);
/**
 * Later stage: if exactly one contract of the item carries an amount and it runs monthly, then from a stage that lies
 * after its start the stage amount applies (a pay rise in the plan). End, “Not this month” and rhythm stay those of the
 * contract. A stage of €0 or less is only a leftover from before contracts and replaces nothing; stopping is done with
 * “Ends” on the contract. Same as model.py (later_stage, contract_amount).
 */
export const stageContract = x => {
  const vs = ((x && x.contracts) || []).filter(v => +v.a > 0);
  return vs.length === 1 && (+vs[0].every || 1) === 1 ? vs[0] : null;
};
export const laterStages = x => {
  const v = stageContract(x);
  return v && v.anchor
    ? ((x.plan || {}).stages || [])
        .filter(s => s.from > v.anchor && s.a > 0)
        .sort((a, b) => a.from.localeCompare(b.from))
    : [];
};
const laterStage = (x, k) =>
  laterStages(x)
    .filter(s => s.from <= k)
    .pop() || null;
/** Amount of contract v in month k */
export const contractAmount = (x, v, k) => {
  const s = +v.a > 0 ? laterStage(x, k) : null;
  return s ? s.a : +v.a;
};
/** New contract amount from month to: stages begun by then are dropped, otherwise it would have no effect */
export function dropBegun(x, v, to) {
  if (stageContract(x) !== v || !v.anchor) return;
  x.plan.stages = x.plan.stages.filter(s => !(s.from > v.anchor && s.from <= to));
}
/**
 * The contract amounts of an item in month k. monthlyOnly: the level from the monthly contracts, ignoring skipped
 * months; a skipped month then shows as a one-off.
 */
export const contractSum = (x, k, monthlyOnly) =>
  (x.contracts || [])
    .filter(v => +v.a > 0 && (monthlyOnly ? isDue(v, k) && (+v.every || 1) === 1 : isExpected(v, k)))
    .reduce((s, v) => s + contractAmount(x, v, k), 0);
export const RHYTHM = { 1: 'monthly', 3: 'quarterly', 6: 'half-yearly', 12: 'yearly' };
/**
 * Which month does a payment count for? Fixed by hand (t.for, “Already arrived”), otherwise the month whose due date
 * is closest; this also covers payments shortly before the start of a month.
 */
export function assignMonth(t, v) {
  if (t.for && isDue(v, t.for)) return t.for;
  const booked = monthKey(t.d),
    months = [addM(booked, -1), booked, addM(booked, 1), addM(booked, 2)].filter(m => isDue(v, m));
  if (!months.length) return booked;
  const gap = m => Math.abs(dParse(dueDate(v, m)) - dParse(t.d));
  return months.sort((a, b) => gap(a) - gap(b))[0];
}
/** The stage of a plan that applies in month k, or undefined */
const stageAt = (plan, k) =>
  plan.stages
    .filter(s => s.from <= k)
    .sort((a, b) => a.from.localeCompare(b.from))
    .pop();
/** The planned amount of category or item c in month k */
export function planFor(c, k) {
  if (!isCat(c)) {
    const x = itemOf(c);
    if (contractBased(x)) return contractSum(x, k);
  }
  const p = planOf(c);
  if (!p) return 0;
  const oneOff = p.outliers.find(x => x.m === k);
  if (oneOff) return oneOff.a;
  const stage = stageAt(p, k);
  return stage ? stage.a : 0;
}
/** The regular level in month k, without one-offs: the monthly contracts, otherwise the stage */
export const stageFor = (c, k) => {
  if (!isCat(c) && contractBased(itemOf(c))) return contractSum(itemOf(c), k, true);
  const stage = stageAt(planOf(c), k);
  return stage ? stage.a : 0;
};
export const planMonth = k => Object.fromEntries(active().map(c => [c.id, planFor(c.id, k)]));
export const isClosed = k => state.actual[k] != null;
/**
 * Spending per category in month k; open upcoming expenses count as if already booked (see upcoming.js).
 * gross: spending only (a > 0), without subtracting refunds
 */
export function spentBy(k, gross) {
  const spent = Object.fromEntries(active().map(c => [c.id, 0]));
  state.tx.forEach(t => {
    if (monthKey(t.d) === k && !t.from && !t.k) spent[t.c] = (spent[t.c] || 0) + (gross ? Math.max(0, t.a) : t.a);
  });
  Object.entries(upcomingByCat(k)).forEach(([c, a]) => (spent[c] = (spent[c] || 0) + a));
  return spent;
}

/* ---------- Budget per year (category flag yearly) ----------
   The plan stays monthly; a stage is one twelfth of the yearly amount, so buffer, forecast, plan grid, stages,
   one-offs and month planning work unchanged. Input and display are yearly amounts. */
export const isYearly = id => !!catOf(id).yearly;
/** The first month with transactions; cached until the next render or until the transactions change */
let dataStartCache = null;
export function dataStart() {
  if (dataStartCache && dataStartCache.tx === state.tx && dataStartCache.n === state.tx.length)
    return dataStartCache.month;
  let first = '';
  state.tx.forEach(t => {
    const m = monthKey(t.d);
    if (!first || m < first) first = m;
  });
  dataStartCache = { tx: state.tx, n: state.tx.length, month: first || CUR };
  return dataStartCache.month;
}
export const resetDataStart = () => {
  dataStartCache = null;
};
export const toMonthly = yearly => Math.round((yearly / 12) * 100) / 100;
/** 12 × one twelfth, rounded to whole euros when only cent rounding is in between (€1,000 / 12 = €83.33) */
export const toYearly = monthly => {
  const v = Math.round(monthly * 1200) / 100;
  return Math.abs(v - Math.round(v)) < 0.13 ? Math.round(v) : v;
};
/** The months of k’s year period: from January or from the first month with transactions (reset), to December */
export function yearSpan(k) {
  const y = k.slice(0, 4),
    first = dataStart();
  let from = first > `${y}-01` ? first : `${y}-01`;
  if (from > k) from = `${y}-01`;
  return range(from, `${y}-12`);
}
/**
 * State of a yearly budget within the year up to month k (at most today). by(m) returns the spending of a month
 * (spentBy), so several categories don’t recompute it. pace is the elapsed share of the period. Tight means: more than
 * 90 % used and more than fits the point in the year. No linear projection: large single purchases are normal here.
 */
export function yearInfo(id, k, by = spentBy) {
  const months = yearSpan(k),
    upTo = k < CUR ? k : CUR,
    elapsed = months.filter(m => m <= upTo),
    running = upTo === CUR && !isClosed(CUR);
  const budget = months.reduce((s, m) => s + planFor(id, m), 0),
    spent = elapsed.reduce((s, m) => s + (by(m)[id] || 0), 0);
  // Twelfths are rounded to cents (€1,000 → €83.33): spending exactly the yearly amount can be off by up to half a
  // cent per month. That counts as exactly on target, not as overspent.
  const tolerance = 0.005 * months.length,
    counted = Math.abs(spent - budget) <= tolerance ? budget : spent;
  const passed = elapsed.length - (running && elapsed.length ? 1 - DAY / DAYS_THIS_MONTH : 0),
    pace = passed / months.length;
  const share = budget > 0 ? counted / budget : counted > 0 ? 2 : 0,
    over = counted > budget;
  // switched mid-year (yearlyFrom): until then the monthly plans count; monthlyUntil is their last month
  const yearlyFrom = catOf(id).yearlyFrom,
    switched = yearlyFrom && yearlyFrom > months[0] && yearlyFrom <= months[months.length - 1],
    monthlyUntil = switched ? addM(yearlyFrom, -1) : null;
  return {
    from: months[0],
    budget,
    spent,
    left: budget - counted,
    share,
    pace,
    over,
    monthlyUntil,
    tight: !over && budget > 0 && share > 0.9 && share > pace,
  };
}

/* ---------- Updating the plan: contract payments that differ from the plan ---------- */
/** A difference below €2 or 1 % is not worth a suggestion */
const planTolerance = a => Math.max(2, Math.abs(a) * 0.01);
export const euroAmount = v => (Math.abs(v % 1) > 0.004 ? e2(v) : e0(v));
/** The stage amount of an item or category in month k, ignoring one-offs and contracts */
export const stageAmount = (id, k) => {
  const stage = stageAt(planOf(id) || { stages: [] }, k);
  return stage ? stage.a : 0;
};
/**
 * For each contract the latest payment (this or last month). If it differs from the plan and also from what is planned
 * from then on, the app suggests adjusting the plan. Items with “Amount varies” (var) and occasional contracts are left
 * out; so are contracts without an amount when the item has several of those (then the plan can’t be assigned).
 * Returns a Map transaction id → suggestion.
 */
export function planChanges() {
  const out = new Map(),
    ok = state.anomOk || {},
    since = addM(CUR, -1);
  state.items.forEach(x => {
    if (x.var) return;
    const contracts = x.contracts || [],
      hasAmounts = contractBased(x),
      withoutAmount = contracts.filter(w => !+w.a).length;
    contracts.forEach(v => {
      if (v.occ || (!+v.a && (hasAmounts || withoutAmount !== 1))) return;
      const hits = state.tx.filter(t => t.p === x.id && t.v === v.id && t.k !== KIND.ignored);
      if (!hits.length) return;
      const last = hits.slice().sort((a, b) => b.d.localeCompare(a.d))[0],
        m = assignMonth(last, v);
      if (m < since || ok[last.id]) return;
      const paid = hits.filter(t => assignMonth(t, v) === m).reduce((s, t) => s + Math.abs(t.a), 0),
        actual = Math.round(paid * 100) / 100;
      const planned = +v.a ? contractAmount(x, v, m) : planFor(x.id, m);
      const next = range(addM(m, 1), addM(m, 13)).find(k => isExpected(v, k)) || addM(m, 1);
      const ahead = +v.a ? contractAmount(x, v, next) : stageAmount(x.id, next);
      if (Math.abs(actual - planned) < planTolerance(planned) || Math.abs(actual - ahead) < planTolerance(ahead))
        return;
      const from = m < CUR ? CUR : m,
        isIncome = x.g === 'in';
      let stages;
      if (!+v.a)
        stages = planOf(x.id)
          .stages.slice()
          .sort((a, b) => a.from.localeCompare(b.from));
      else stages = stageContract(x) === v ? laterStages(x) : [];
      out.set(last.id, {
        type: 'plan',
        t: last,
        x,
        v,
        actual,
        planned,
        from,
        later: stages.find(s => s.from > from) || null,
        isIncome,
        text: `${esc(v.name || x.name)}: ${euroAmount(actual)} instead of ${euroAmount(planned)}${isIncome ? '' : ' planned'}`,
      });
    });
  });
  return out;
}
/** Accept a difference: a fixed contract amount is set anew, otherwise a stage from the month of the payment */
export function adoptPlanChange(change) {
  const { x, v, t, actual, from, later } = change;
  if (+v.a) {
    v.a = actual;
    dropBegun(x, v, from);
  } else {
    const p = planOf(x.id);
    p.stages = p.stages.filter(s => s.from !== from).concat({ from, a: actual });
  }
  state.anomOk[t.id] = true;
  const then = later ? `, from ${monthYear(later.from)} then ${e0(later.a)}` : '';
  return `${v.name || x.name}: from ${monthName(from)} ${euroAmount(actual)} in the plan${then}`;
}
export const tripName = id => (state.trips.find(r => r.id === id) || { name: 'Trip' }).name;
