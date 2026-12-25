/**
 * The balance day by day, past and planned, and what builds on it: free money, “Can I?” and wealth. Calculation
 * only, no display. The month ends are those of the rest of the app (accountEnd, endBalance); this module adds on
 * which day the money flows. The backend has no daily timeline.
 */
import {
  addD,
  addM,
  CUR,
  daysInMonth,
  dParse,
  dueDate,
  isoDate,
  monthKey,
  monthsBetween,
  pad2,
  range,
  TODAY,
} from '../core/dates.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { joinWithAnd } from '../core/text.js';
import {
  accountEnd,
  balanceCache,
  endBalance,
  unusualCost,
  firstActual,
  lastClosed,
  model,
  projectMonthEnd,
  setBalanceCache,
  shiftItems,
} from './forecast.js';
import { active, isClosed, itemOf, planFor, planOf, spentBy, stageFor, stageAmount } from './items.js';
import { remainingDebtAt, interestRate, simulateLoan } from './loans.js';
import { fixedPayments, potMoves, loanDay } from './matching.js';
import { pendingCategory, pendingKind } from './pending.js';
import { livePots, netWorthAt, potBal, potBalAt, potFor } from './pots.js';
import { openUpcomingEntries, upcomingLabel, upcomingMonth } from './upcoming.js';

/** Days of history the line shows */
const TIMELINE_BACK = 21;
/** Months for which free money has to last */
export const TIMELINE_MONTHS = 12;
/** Months the timeline calculates ahead */
export const TIMELINE_AHEAD = 60;
/** From this amount a one-off of a category appears as its own payment in the line instead of in the budget */
export const TIMELINE_ONE_OFF = 250;
/** Note of a one-off from “Can I?” */
export const PURCHASE = 'Planned purchase';
/** Profiles may carry the note in German */
export const isPurchaseNote = n => n === PURCHASE || n === 'Geplanter Kauf';
/** Note of a one-off as the app shows it: the names of its planned purchases, if they have any, replace PURCHASE */
export const oneOffNote = oneOff => {
  if (!isPurchaseNote(oneOff.note)) return oneOff.note;
  const names = (oneOff.purchases || []).map(z => z.n).filter(Boolean);
  return names.length ? joinWithAnd(names) : PURCHASE;
};
/**
 * Prices are estimates: a transaction may differ this much from the planned purchase, and the budget may fall this
 * much short for it
 */
const PURCHASE_LEEWAY = 0.25;
/**
 * Spending weight per weekday (Sunday = 0) from the variable spending of the last 13 weeks. Large single purchases
 * count capped, and half is spread evenly so that a few days don’t distort the line. With too little data all days
 * are equal.
 */
function weekdayWeights() {
  const equal = [1, 1, 1, 1, 1, 1, 1],
    from = addD(TODAY, -91);
  const tx = state.tx.filter(t => t.d >= from && t.d < TODAY && !t.from && !t.k && t.a > 0);
  if (tx.length < 25) return equal;
  const capAt = (3 * tx.reduce((s, t) => s + t.a, 0)) / tx.length;
  const perWeekday = [0, 0, 0, 0, 0, 0, 0];
  tx.forEach(t => {
    perWeekday[dParse(t.d).getDay()] += Math.min(t.a, capAt);
  });
  const average = perWeekday.reduce((a, b) => a + b, 0) / 7;
  return average > 0 ? perWeekday.map(v => 0.5 + (0.5 * v) / average) : equal;
}
/** Transactions, suggestions and upcoming expenses of category c in month k that could be a planned purchase of a */
export const purchaseMatches = (c, k, a) =>
  state.tx
    .filter(t => t.c === c && !t.k && !t.from && t.a > 0 && monthKey(t.d) === k)
    .concat(
      state.pending.filter(p => pendingKind(p) === 'var' && pendingCategory(p) === c && monthKey(p.d) === k),
      openUpcomingEntries().filter(v => v.c === c && upcomingMonth(v) === k),
    )
    .filter(t => Math.abs(t.a - a) <= PURCHASE_LEEWAY * a);
/**
 * Planned purchases of category c that are still to come in month k. A purchase is paid as soon as a match is there,
 * the closest amounts first. What was already there when it was planned (x) is a different expense.
 */
export function openPurchases(c, k) {
  const oneOff = planOf(c).outliers.find(x => x.m === k);
  const purchases = (oneOff && oneOff.purchases) || [];
  const paired = new Set();
  purchases
    .flatMap(z =>
      purchaseMatches(c, k, z.a)
        .filter(t => !(z.x || []).includes(t.id))
        .map(t => ({ z, t, gap: Math.abs(t.a - z.a) })),
    )
    .sort((p, q) => p.gap - q.gap)
    .forEach(({ z, t }) => {
      if (!paired.has(z) && !paired.has(t)) {
        paired.add(z);
        paired.add(t);
      }
    });
  return purchases.filter(z => !paired.has(z));
}

/* ---------- The timeline without loans ---------- */
/** All days the timeline covers, and the months from the current one with the index of their last day */
function buildCalendar() {
  const lastMonth = addM(CUR, TIMELINE_AHEAD),
    days = [],
    dayIndex = new Map();
  const first = dParse(addD(TODAY, -TIMELINE_BACK));
  for (const day = first; isoDate(day).slice(0, 7) <= lastMonth; day.setDate(day.getDate() + 1)) {
    const d = isoDate(day);
    dayIndex.set(d, days.length);
    days.push(d);
  }
  const months = range(CUR, lastMonth);
  const monthEnds = months.map(k => dayIndex.get(`${k}-${pad2(daysInMonth(k))}`));
  return { days, dayIndex, today: TIMELINE_BACK, months, monthEnds };
}
/** The calendar with what flows on each day (flows) and the payments behind it (payments) */
function emptySheet(calendar) {
  const flows = new Float64Array(calendar.days.length),
    payments = calendar.days.map(() => []),
    weights = weekdayWeights(),
    firstWeekday = dParse(calendar.days[0]).getDay();
  const weightOf = i => weights[(firstWeekday + i) % 7];
  const add = (i, payment) => {
    if (Math.abs(payment.a) < 0.005) return;
    flows[i] += payment.a;
    payments[i].push(payment);
  };
  // Takes an amount of the budget off the days from a to b, weighted by weekday
  const spread = (amount, a, b) => {
    if (!(amount > 0.004)) return;
    let total = 0;
    for (let i = a; i <= b; i++) total += weightOf(i);
    for (let i = a; i <= b; i++) flows[i] -= (amount * weightOf(i)) / total;
  };
  return { ...calendar, flows, payments, weightOf, add, spread };
}
/**
 * The open budget of month k (per category), over the days from a to b. Planned purchases go out on their day, as
 * far as the budget still covers them. A one-off above the stage goes out on the first day if it is at least
 * TIMELINE_ONE_OFF; in the current month it is spread over the days like the rest.
 */
function addBudget(sheet, k, a, b, openByCategory) {
  let rest = 0;
  active().forEach(c => {
    const oneOff = planOf(c.id).outliers.find(x => x.m === k),
      payment = { entryType: 'onceOnly', c: c.id, isRare: true };
    let open = openByCategory[c.id] || 0;
    // what the one-off contains besides its planned purchases
    const other = oneOff
      ? planFor(c.id, k) - stageFor(c.id, k) - (oneOff.purchases || []).reduce((s, z) => s + z.a, 0)
      : 0;
    openPurchases(c.id, k)
      .sort((x, y) => y.d - x.d)
      .forEach(z => {
        const amount = Math.min(z.a, open),
          i = sheet.dayIndex.get(dueDate({ day: z.d }, k));
        if (amount < z.a * (1 - PURCHASE_LEEWAY)) return;
        sheet.add(Math.max(a, i), {
          ...payment,
          name: z.n || (other < 0.5 && !isPurchaseNote(oneOff.note) && oneOff.note) || PURCHASE,
          a: -amount,
          monthOnly: i <= sheet.today,
        });
        open -= amount;
      });
    if (k > CUR && other >= TIMELINE_ONE_OFF && open >= other) {
      const name = (!isPurchaseNote(oneOff.note) && oneOff.note) || c.name;
      sheet.add(a, { ...payment, name, a: -other, monthOnly: true });
      open -= other;
    }
    rest += open;
  });
  sheet.spread(rest, a, b);
}
const PAYMENT_TYPE_OF_GROUP = { in: 'incoming', fix: 'fix', save: 'savings' };
const paymentType = itemId => PAYMENT_TYPE_OF_GROUP[(itemOf(itemId) || {}).g] || 'fix';
/** expectedDay: the day up to today on which an outstanding payment was due */
const overdueDay = d => (d <= TODAY ? d : undefined);
const upcomingPayment = v => ({
  name: upcomingLabel(v),
  a: -v.a,
  entryType: 'vm',
  c: v.c,
  id: v.id,
  expectedDay: overdueDay(v.d),
});
/**
 * What is still to come in the current month, at the earliest tomorrow, even on the last day: so today always shows
 * the balance according to the bank. Returns the loans from which something is still to come: id → {rate, extra},
 * see loanStillDue. Their payments are added later, in buildTimeline.
 */
function addCurrentMonth(sheet, projection) {
  const tomorrow = sheet.today + 1,
    monthEnd = sheet.monthEnds[0],
    lastDay = Math.max(monthEnd, tomorrow),
    arrivalIndex = d => Math.max(tomorrow, Math.min(monthEnd, sheet.dayIndex.get(d) ?? 0));
  const openLoans = new Map();
  const noteLoan = z => {
    const open = openLoans.get(z.l) || { rate: 0, extra: 0 };
    open[z.extra ? 'extra' : 'rate'] -= z.a;
    openLoans.set(z.l, open);
  };
  const addUpcoming = () =>
    openUpcomingEntries()
      .filter(v => upcomingMonth(v) === CUR)
      .forEach(v => sheet.add(arrivalIndex(v.d), upcomingPayment(v)));
  if (projection) {
    projection.expected.forEach(z => {
      if (z.l && monthKey(z.d) === CUR) noteLoan(z);
      else
        sheet.add(arrivalIndex(z.d), {
          name: z.name,
          a: z.a,
          entryType: z.l ? 'loan' : paymentType(z.p),
          p: z.p,
          v: z.v,
          l: z.l,
          expectedDay: overdueDay(z.d),
        });
    });
    addUpcoming();
    addBudget(sheet, CUR, tomorrow, lastDay, projection.openByCategory);
  } else if (!isClosed(CUR)) {
    fixedPayments(CUR).forEach(z => {
      if (z.d <= TODAY) return;
      if (z.l) noteLoan(z);
      else sheet.add(sheet.dayIndex.get(z.d), { name: z.name, a: z.a, entryType: paymentType(z.p), p: z.p, v: z.v });
    });
    addUpcoming();
    addBudget(sheet, CUR, tomorrow, lastDay, model(CUR).openByCategory);
  }
  return openLoans;
}
/** A fixed payment that doesn’t come every month, or differs from the usual amount of its item */
function isRarePayment(z, k) {
  const item = itemOf(z.p),
    v = z.v && (item.contracts || []).find(w => w.id === z.v);
  return v && +v.a > 0 ? (+v.every || 1) > 1 : Math.abs(planFor(z.p, k) - stageAmount(z.p, k)) > 0.5;
}
/**
 * The later months by plan: fixed payments, pot transfers, transactions already recorded, upcoming expenses and the
 * budget. Returns for each of their days its share of the month’s budget.
 */
function addLaterMonths(sheet) {
  const recorded = state.tx.filter(t => monthKey(t.d) > CUR && !t.from && (!t.k || t.k === KIND.unassigned)),
    upcoming = openUpcomingEntries().filter(v => upcomingMonth(v) > CUR),
    budgetShare = new Float64Array(sheet.days.length);
  sheet.months.forEach((k, q) => {
    if (!q) return;
    const a = sheet.monthEnds[q - 1] + 1,
      b = sheet.monthEnds[q];
    fixedPayments(k).forEach(z => {
      if (z.l) return;
      sheet.add(sheet.dayIndex.get(z.d), {
        name: z.name,
        a: z.a,
        entryType: paymentType(z.p),
        p: z.p,
        v: z.v,
        isRare: isRarePayment(z, k),
      });
    });
    potMoves(k).forEach(t => sheet.add(sheet.dayIndex.get(t.d), { name: t.n, a: -t.a, entryType: 'transfer' }));
    const tx = recorded.filter(t => monthKey(t.d) === k),
      noted = upcoming.filter(v => upcomingMonth(v) === k),
      spent = tx.length || noted.length ? spentBy(k, true) : {};
    tx.forEach(t => sheet.add(sheet.dayIndex.get(t.d), { name: t.n, a: -t.a, entryType: 'ledger' }));
    noted.forEach(v => sheet.add(sheet.dayIndex.get(v.d), upcomingPayment(v)));
    const openByCategory = Object.fromEntries(
      active().map(c => [c.id, Math.max(0, planFor(c.id, k) - (spent[c.id] || 0))]),
    );
    addBudget(sheet, k, a, b, openByCategory);
    let total = 0;
    for (let i = a; i <= b; i++) total += budgetShare[i] = sheet.weightOf(i);
    for (let i = a; i <= b; i++) budgetShare[i] /= total;
  });
  return budgetShare;
}
/**
 * What is already booked for a later month is in the bank balance and doesn’t flow again. Loan instalments are
 * returned ('loan id|month offset' → amount) and settled in buildTimeline, where the instalments are added.
 */
function removeEarlyPayments(sheet, early) {
  const { monthEnds, flows, payments } = sheet,
    earlyLoanPayments = new Map();
  early.forEach(e => {
    const q = monthsBetween(CUR, e.m);
    if (q < 1 || q > TIMELINE_AHEAD) return;
    const loan = state.loans.find(x => e.name === `Loan instalment ${x.name}`);
    if (loan) {
      earlyLoanPayments.set(`${loan.id}|${q}`, e.a);
      return;
    }
    const isSame = z => z.v && !z.expectedDay && z.name === e.name;
    let i = monthEnds[q - 1] + 1;
    for (let j = i; j <= monthEnds[q]; j++)
      if (payments[j].some(isSame)) {
        i = j;
        break;
      }
    const found = payments[i].findIndex(isSame);
    if (found >= 0) payments[i].splice(found, 1);
    flows[i] += e.a;
  });
  return earlyLoanPayments;
}
/**
 * Per month the day from which the money is there: that of the largest receipt after today, otherwise the last day
 * (today in the current month). An outstanding salary that was due on the last day of a month sits on the 1st: that
 * doesn’t count as the new month’s payday.
 */
function findPaydays({ today, months, monthEnds, payments }) {
  return months.map((k, q) => {
    let best = null,
      largest = 0;
    for (let i = q ? monthEnds[q - 1] + 1 : today + 1; i <= monthEnds[q]; i++)
      payments[i].forEach(z => {
        if (z.entryType === 'incoming' && z.a > largest && !(q && z.expectedDay)) {
          largest = z.a;
          best = i;
        }
      });
    return best ?? (q ? monthEnds[q] : today);
  });
}
/**
 * The balances of the days before today according to the bank: the last one reported, at most a week old. The line
 * starts at historyStart, after the last day without such a balance.
 */
function bankHistory(days, today) {
  const reported = state.bals.filter(b => b.d <= TODAY).sort((a, b) => a.d.localeCompare(b.d));
  const history = new Float64Array(today);
  let historyStart = today,
    next = 0,
    lastSeen = null;
  for (let i = 0; i < today; i++) {
    while (next < reported.length && reported[next].d <= days[i]) lastSeen = reported[next++];
    if (lastSeen && lastSeen.d >= addD(days[i], -7)) history[i] = lastSeen.total;
    else historyStart = Math.max(historyStart === today ? 0 : historyStart, i + 1);
  }
  if (historyStart === today && lastSeen && lastSeen.d >= addD(days[today - 1], -7) && history[0]) historyStart = 0;
  return { history, historyStart };
}
export let timelineCache = null;
export const setTimelineCache = value => (timelineCache = value);
/**
 * The timeline without loan payments, valid for all questions about the same snapshot (hence cached):
 * - days: the dates from TIMELINE_BACK days ago on; dayIndex: date → index into days; today: index of today
 * - months: 'YYYY-MM' from the current month on; monthEnds: index of the last day of each
 * - flows: per day what flows, as seen by the account; stillLeft: its sum over the current month
 * - payments: per day the payments behind flows {name, a, entryType, …}. p item, v contract, c category, l loan,
 *   id upcoming expense; isRare: not the usual monthly one; monthOnly: only the month is known, not the day;
 *   expectedDay: day up to today on which it was due, it then stands at tomorrow.
 *   entryType: incoming, fix, savings, onceOnly, ledger (recorded), vm (upcoming), transfer, loan
 * - budgetShare: per day of a later month its share of that month’s budget
 * - paydays: per month the day from which money is there (findPaydays)
 * - openLoans: loans from which something is still to come this month, id → {rate, extra}
 * - earlyLoanPayments: instalments of later months already debited, 'loan id|month offset' → amount
 * - balanceToday: according to the bank, without a bank balance calculated back from the month-end forecast
 * - history: balances of the days before today according to the bank; historyStart: first day that has one
 */
export function baseTimeline() {
  if (timelineCache && timelineCache.base) return timelineCache.base;
  const sheet = emptySheet(buildCalendar());
  const projection = projectMonthEnd();
  const openLoans = addCurrentMonth(sheet, projection);
  const stillLeft = sheet.flows.reduce((s, v) => s + v, 0);
  const budgetShare = addLaterMonths(sheet);
  const early = projection ? projection.early : isClosed(CUR) ? shiftItems(CUR).filter(i => !i.late) : [];
  const earlyLoanPayments = removeEarlyPayments(sheet, early);
  let balanceToday = projection
    ? projection.bank.total
    : (isClosed(CUR) ? state.actual[CUR] : accountEnd()) - stillLeft;
  // without a bank balance, what the loans still take this month hasn’t left either
  if (!projection)
    openLoans.forEach(o => {
      balanceToday += o.rate + o.extra;
    });
  const { days, dayIndex, today, months, monthEnds, flows, payments } = sheet;
  const base = {
    days,
    dayIndex,
    today,
    months,
    monthEnds,
    flows,
    payments,
    budgetShare,
    stillLeft,
    paydays: findPaydays(sheet),
    openLoans,
    earlyLoanPayments,
    balanceToday,
    ...bankHistory(days, today),
  };
  if (timelineCache) timelineCache.base = base;
  return base;
}

/* ---------- The timeline with loans ---------- */
/** Extra repayment already made in the current month */
export function repaid(loan, base) {
  const row = CUR > (loan.asOf || CUR) && simulateLoan(loan).find(x => x.k === CUR),
    open = base.openLoans.get(loan.id);
  return row ? Math.max(0, row.extra - (open ? open.extra : 0)) : 0;
}
/**
 * The timeline with the loans. Options:
 * - base: a baseTimeline() already at hand
 * - extras: hypothetical extra repayments per loan id instead of the stored ones ({} = none); all of them count
 * - payments: hypothetical payments {i, a, name} on day i
 * - monthlySpend: hypothetical expense {q, a} of a per month from the q-th month on, spread like the budget
 * Returns the base plus
 * - balances: balance at the end of each day (today: according to the bank; NaN before historyStart)
 * - balanceAtMonthEnd(q): at the end of the q-th month; on the last day of the current month what is then still
 *   outstanding counts too
 * - paymentsOn(i): all payments on day i
 * - remainingDebt[id][q]: at the end of the q-th month
 * - loanEnds[id]: month of the last instalment; debtFreeMonth: the latest of them
 * - interest: interest from this month on
 */
export function buildTimeline(options = {}) {
  const base = options.base || baseTimeline(),
    { monthEnds, months, today } = base,
    flows = Float64Array.from(base.flows),
    added = new Map(),
    remainingDebt = {},
    loanEnds = {};
  let interest = 0,
    debtFreeMonth = null,
    stillLeft = base.stillLeft;
  const add = (i, payment) => {
    flows[i] += payment.a;
    if (Math.abs(payment.a) >= 0.005) (added.get(i) || added.set(i, []).get(i)).push(payment);
  };
  state.loans.forEach(l => {
    const extras = options.extras ? options.extras[l.id] || [] : l.extras,
      rows = simulateLoan({ ...l, extras, all: !!options.extras }),
      rowOfMonth = new Map(rows.map(r => [r.k, r])),
      asOf = l.asOf || CUR,
      day = loanDay(l);
    const rateLeft = (base.openLoans.get(l.id) || { rate: 0 }).rate,
      alreadyRepaid = repaid(l, base);
    remainingDebt[l.id] = months.map(k => (k <= asOf ? l.bal : (rowOfMonth.get(k) || { bal: 0 }).bal));
    rows.forEach(r => {
      if (r.k >= CUR) interest += r.interest;
    });
    if (rows.length) {
      loanEnds[l.id] = rows[rows.length - 1].k;
      if (!debtFreeMonth || loanEnds[l.id] > debtFreeMonth) debtFreeMonth = loanEnds[l.id];
    }
    months.forEach((k, q) => {
      const r = k <= asOf ? { rate: l.rate, extra: 0 } : rowOfMonth.get(k);
      if (!r) return;
      const firstDay = q ? monthEnds[q - 1] + 1 : today + 1,
        due = dueDate({ day }, k),
        rateDay = Math.max(firstDay, base.dayIndex.get(due)),
        payday = Math.max(firstDay, base.paydays[q]);
      // current month: only what has not yet flowed of instalment and extra repayment
      const earlyAmount = base.earlyLoanPayments.get(`${l.id}|${q}`),
        rate = q ? r.rate : rateLeft,
        extra = q ? r.extra : r.extra - alreadyRepaid;
      if (!q) stillLeft -= rate + extra;
      if (earlyAmount != null) flows[rateDay] += earlyAmount - rate;
      else if (rate > 0)
        add(rateDay, {
          name: `Loan instalment ${l.name}`,
          a: -rate,
          entryType: 'loan',
          l: l.id,
          expectedDay: !q && due <= TODAY ? due : undefined,
        });
      // what was added to the plan for “today” (paidNow) goes out right away, the rest of an extra repayment on
      // payday
      const paidNow = extras.reduce((s, e) => s + ((e.m === k && e.paidNow) || 0), 0);
      const immediately = q || payday === firstDay ? 0 : Math.min(extra, Math.max(0, paidNow - alreadyRepaid));
      const repayment = { name: `Extra repayment ${l.name}`, entryType: 'extra', l: l.id };
      if (immediately > 0.004) add(firstDay, { ...repayment, a: -immediately, monthOnly: true });
      if (extra - immediately > 0.004) add(payday, { ...repayment, a: immediately - extra });
    });
  });
  let paidToday = 0;
  (options.payments || []).forEach(p => {
    add(p.i, { entryType: 'question', ...p });
    if (p.i === today) paidToday += p.a;
  });
  const spend = options.monthlySpend;
  if (spend) for (let i = monthEnds[spend.q - 1] + 1; i < flows.length; i++) flows[i] -= spend.a * base.budgetShare[i];
  const balances = new Float64Array(flows.length);
  for (let i = 0; i < today; i++) balances[i] = i >= base.historyStart ? base.history[i] : NaN;
  balances[today] = base.balanceToday + paidToday;
  for (let i = today + 1; i < balances.length; i++) balances[i] = balances[i - 1] + flows[i];
  return {
    ...base,
    balances,
    remainingDebt,
    loanEnds,
    debtFreeMonth,
    interest,
    balanceAtMonthEnd: q => (q || today < monthEnds[0] ? balances[monthEnds[q]] : balances[today] + stillLeft),
    paymentsOn: i => base.payments[i].concat(added.get(i) || []),
  };
}

/* ---------- Free money, tight spots, extra repayments ---------- */
/** Last day up to which money from day i has to last: the end of the twelfth month after it */
export function timelineEnd(timeline, i) {
  const q = Math.max(0, monthsBetween(CUR, monthKey(timeline.days[i])));
  return timeline.monthEnds[Math.min(TIMELINE_AHEAD, q + TIMELINE_MONTHS)];
}
/** Day with the lowest balance from day i on */
export function lowestDay(timeline, i, to = timelineEnd(timeline, i)) {
  const { balances } = timeline;
  let lowest = i;
  for (let j = i; j <= to; j++) if (balances[j] < balances[lowest] - 0.004) lowest = j;
  return lowest;
}
/**
 * Free on day i: what may go out without the balance falling below the reserve within twelve months; rounded down to
 * €10, can be negative
 */
export const freeAt = (timeline, i) =>
  Math.floor((timeline.balances[lowestDay(timeline, i)] - state.reserve + 0.005) / 10) * 10;
/**
 * The tight spot from tomorrow on, if the account falls below the reserve: i first day below zero (otherwise the
 * lowest day), k its month, v balance there, lowestDay, minus whether it goes below zero, shortfall what is missing to
 * the reserve on the lowest day. Null if it doesn’t.
 */
export function tightSpot(timeline) {
  const { balances } = timeline,
    from = Math.min(timeline.today + 1, balances.length - 1),
    to = timelineEnd(timeline, timeline.today),
    lowest = lowestDay(timeline, from, to);
  if (balances[lowest] >= state.reserve - 0.5) return null;
  let i = lowest;
  if (balances[lowest] < -0.5)
    for (let j = from; j <= to; j++)
      if (balances[j] < -0.5) {
        i = j;
        break;
      }
  return {
    i,
    k: monthKey(timeline.days[i]),
    v: balances[i],
    lowestDay: lowest,
    minus: balances[lowest] < -0.5,
    shortfall: state.reserve - balances[lowest],
  };
}
/**
 * What causes a tight spot: the largest unusual cost up to it, if it explains at least half of the gap; k is its month.
 * Null: no single cost is to blame.
 */
export function tightReason(spot) {
  const largest = range(CUR, spot.k)
    .map(k => ({ ...unusualCost(k), k }))
    .filter(x => x.a)
    .sort((x, y) => y.a - x.a)[0];
  return largest && largest.a >= spot.shortfall / 2 ? largest : null;
}
/** Loans still to pay, the most expensive first; at equal interest the smaller one, so its instalment frees up sooner */
export const loansByPriority = () =>
  state.loans
    .filter(l => l.bal > 0.005)
    .sort((a, b) => Math.round((interestRate(b) - interestRate(a)) * 100) || a.bal - b.bal);
/**
 * First month (counted from the current one) in which an extra repayment is possible: the month after the one for whose
 * end the remaining debt is known
 */
const firstRepaymentMonth = l => Math.max(0, monthsBetween(CUR, l.asOf || CUR) + 1);
/**
 * Splits an extra repayment of amount in the q-th month over the loans, for each at the earliest from its first
 * repayment month. Whatever is left once everything is paid off lapses.
 */
function distribute(timeline, q, amount) {
  let left = amount;
  return loansByPriority().flatMap(l => {
    const month = Math.max(q, firstRepaymentMonth(l)),
      part = Math.min(left, timeline.remainingDebt[l.id][Math.min(month, TIMELINE_AHEAD)]);
    if (!(part > 0.005)) return [];
    left -= part;
    return [{ l: l.id, m: timeline.months[month], q: month, a: Math.round(part * 100) / 100 }];
  });
}
/** The extra repayments per loan id, with the parts added */
function withParts(extras, parts) {
  const combined = { ...extras };
  parts.forEach(t => {
    combined[t.l] = (combined[t.l] || []).concat({ m: t.m, a: t.a, paidNow: t.paidNow && t.a });
  });
  return combined;
}
/** Balance of a pot on day i: today’s plus the saving rates that still flow into it by then */
export function potBalanceOn(id, i, timeline = buildTimeline()) {
  let balance = potBal(id);
  for (let j = timeline.today + 1; j <= i; j++)
    timeline.paymentsOn(j).forEach(e => {
      if (e.entryType === 'savings' && potFor(e.p) === id) balance -= e.a;
    });
  return Math.round(balance * 100) / 100;
}

/* ---------- “Can I?” ---------- */
/**
 * The days “Can I?” checks. Buying and repaying: today and the next paydays, repaying at the earliest once the
 * remaining debt of the most expensive loan is known. Monthly: the 1st of each month, where a plan stage also begins.
 */
export function affordDays(type) {
  const { today, monthEnds, paydays } = baseTimeline(),
    loan = type === 'repay' && loansByPriority()[0],
    q = Math.max(isClosed(CUR) ? 1 : 0, loan ? firstRepaymentMonth(loan) : 0);
  if (type === 'monthly') return monthEnds.slice(0, TIMELINE_MONTHS).map(i => i + 1);
  const days = new Set((q ? [] : [today]).concat(paydays.slice(q, q + TIMELINE_MONTHS + 1)));
  return [...days].slice(0, TIMELINE_MONTHS + 1);
}
/**
 * The timeline with the expense of a request (see canAfford) of amount a on day i, built the way adding it to the
 * plan would change it, otherwise the promise doesn’t hold
 */
function withExpense(request, i, a, base, before, savedExtras) {
  const month = Math.max(0, monthsBetween(CUR, monthKey(base.days[i])));
  if (request.entryType === 'monthly') {
    const after = buildTimeline({ base, monthlySpend: { q: month, a } });
    return { fromPot: 0, fromAccount: a, pieces: [], after };
  }
  if (request.entryType === 'repay') {
    // Paying today means the money is missing today already; in the planned line it goes out tomorrow at the earliest
    const pieces = distribute(before, month, a).map(t => ({ ...t, paidNow: i === base.today && !t.q })),
      paidToday = pieces.reduce((s, t) => s + (t.paidNow ? t.a : 0), 0);
    const payments = paidToday
      ? [
          { i, a: -paidToday },
          { i: i + 1, a: paidToday },
        ]
      : [];
    const after = buildTimeline({ base, extras: withParts(savedExtras, pieces), payments });
    return { pieces, fromAccount: a, fromPot: 0, after };
  }
  const fromPot = request.fromPot ? Math.min(a, Math.max(0, potBalanceOn(request.fromPot, i, before))) : 0,
    fromAccount = a - fromPot;
  const payments = fromAccount > 0.004 ? [{ i, a: -fromAccount }] : [];
  return { fromPot, fromAccount, pieces: [], after: buildTimeline({ base, payments }) };
}
/** No day in the twelve months from i falls below the reserve, and days that are below it anyway get no worse */
function keepsReserve(before, after, i) {
  for (let j = i, end = timelineEnd(before, i); j <= end; j++)
    if (after.balances[j] < Math.min(state.reserve, before.balances[j]) - 1) return false;
  return true;
}
/** The highest amount that works on day i, rounded down to €10. fits(i, a) says whether an amount works. */
function highestAmount(request, i, before, budgetShare, fits) {
  if (request.entryType === 'repay') {
    // binary search in steps of €10: low always works
    let low = 0,
      high = Math.floor(request.a / 10);
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(i, middle * 10)) low = middle;
      else high = middle - 1;
    }
    return low * 10;
  }
  const monthly = request.entryType === 'monthly';
  let room = Infinity,
    monthsPassed = 0;
  for (let j = i, end = timelineEnd(before, i); j <= end; j++) {
    monthsPassed += budgetShare[j];
    room = Math.min(room, (before.balances[j] - state.reserve) / (monthly ? monthsPassed : 1));
  }
  const fromPot =
    request.entryType === 'buy' && request.fromPot
      ? Math.max(0, Math.floor(potBalanceOn(request.fromPot, i, before) / 10) * 10)
      : 0;
  return Math.max(0, Math.floor(room / 10) * 10) + fromPot;
}
/**
 * “Can I?”. request: {entryType: 'buy' | 'monthly' | 'repay', a amount, i day from affordDays (without: as early as
 * possible), fromPot}. It works if, because of the expense, no day in the twelve months after it falls below the
 * reserve; so an early extra repayment that makes a later one smaller works too. Returns
 * - ok, i: whether it works on day i; earliestDay: the first day on which it works, otherwise null
 * - before, after: the timeline without and with it; lowestDay, lowestBalance: of the twelve months after
 * - pieces, interestSaved: the repayment per loan and the interest it saves (repay)
 * - fromPot, fromAccount: what the pot and the current account pay (buy)
 * - atMost: if it works on no day, the highest possible amount and its day {a, i}, otherwise null
 */
export function canAfford(request) {
  const base = baseTimeline(),
    before = buildTimeline({ base }),
    days = affordDays(request.entryType);
  // As in the timeline without the expense: future extra repayments are voluntary and don’t count
  const savedExtras = Object.fromEntries(state.loans.map(l => [l.id, l.extras.filter(x => x.m <= CUR)]));
  const simulate = (i, a) => withExpense(request, i, a, base, before, savedExtras);
  const fits = (i, a) => keepsReserve(before, simulate(i, a).after, i);
  const earliestDay = days.find(i => fits(i, request.a)) ?? null,
    i = request.i ?? earliestDay ?? days[days.length - 1],
    result = simulate(i, request.a),
    ok = keepsReserve(before, result.after, i),
    lowest = lowestDay(result.after, i);
  let atMost = null;
  if (!ok && earliestDay == null) {
    // Repaying recalculates on every attempt: today, the next and the last payday are enough there
    const candidates =
      request.entryType === 'repay' ? [days[0], days[1], days[days.length - 1]].filter(j => j != null) : days;
    candidates.forEach(j => {
      const a = highestAmount(request, j, before, base.budgetShare, fits);
      if (a > 0 && (!atMost || a > atMost.a)) atMost = { a, i: j };
    });
  }
  return {
    ok,
    i,
    earliestDay,
    before,
    after: result.after,
    lowestDay: lowest,
    lowestBalance: result.after.balances[lowest],
    pieces: result.pieces,
    interestSaved: before.interest - result.after.interest,
    fromPot: result.fromPot,
    fromAccount: result.fromAccount,
    atMost,
  };
}

/* ---------- What several pages calculate ---------- */
/** By how much the balance at the end of the q-th month differs from that of the month before */
export const monthChange = (timeline, q) => timeline.balanceAtMonthEnd(q) - timeline.balanceAtMonthEnd(q - 1);
/**
 * What is left on the account from month k: in the future from the timeline, otherwise the difference of the month-end
 * balances. Null without data: before the first closed previous month or further ahead than the timeline reaches.
 */
export function leftover(k, timeline = buildTimeline()) {
  const q = monthsBetween(CUR, k),
    previous = addM(k, -1);
  if (q > 0) return q > TIMELINE_AHEAD ? null : monthChange(timeline, q);
  return previous < firstActual() ? null : endBalance(k) - endBalance(previous);
}
/**
 * Free money today and on the next paydays, never below zero: the same numbers on Account, in “Can I?”, on the category
 * and for the reserve
 */
export const freeSeries = (timeline, n = 7) =>
  [...new Set([timeline.today, ...affordDays('buy')])]
    .slice(0, n)
    .map(i => ({ i, d: timeline.days[i], v: Math.max(0, freeAt(timeline, i)) }));
/**
 * Calculates as if something in the profile were different: apply() changes the state and returns the undo function.
 * The caches are fresh meanwhile and the old ones again afterwards.
 */
export function preview(apply, calculate) {
  const previousTimelines = timelineCache,
    previousBalances = balanceCache;
  let undo = null;
  timelineCache = {};
  setBalanceCache(new Map());
  try {
    undo = apply();
    return calculate();
  } finally {
    if (undo) undo();
    timelineCache = previousTimelines;
    setBalanceCache(previousBalances);
  }
}

/* ---------- Wealth: your money minus your debt ---------- */
/** Remaining debt today: that at the end of the month, plus what has not yet flowed of this month’s payments */
export function debtNow(loan, base) {
  const open = base.openLoans.get(loan.id),
    row = CUR > (loan.asOf || CUR) && simulateLoan(loan).find(x => x.k === CUR);
  return remainingDebtAt(loan, CUR) + (open && row ? open.extra + (open.rate > 0 ? row.til : 0) : 0);
}
/** Balance of a pot at the end of month k: booked for past months, from the current one with the planned saving rates */
export function potBalanceAtEnd(id, k) {
  const q = monthsBetween(CUR, k);
  if (q < 0) return potBalAt(id, k);
  const base = baseTimeline();
  const withoutLoans = { today: base.today, paymentsOn: i => base.payments[i] };
  let balance = potBalanceOn(id, base.monthEnds[Math.min(q, TIMELINE_AHEAD)], withoutLoans);
  // the timeline does not reach that far: from there on the saving rates by plan
  if (q > TIMELINE_AHEAD)
    state.items
      .filter(x => potFor(x.id) === id)
      .forEach(x => range(addM(CUR, TIMELINE_AHEAD + 1), k).forEach(month => (balance += planFor(x.id, month))));
  return balance;
}
/** The months before the current one and their net worth: the stored series, from the last closed month recalculated */
function pastWealth() {
  const closed = lastClosed(),
    stored = state.networth,
    months = [],
    values = [];
  if (stored)
    range(stored.start, closed).forEach((k, i) => {
      if (stored.values[i] != null && k < closed) {
        months.push(k);
        values.push(stored.values[i]);
      }
    });
  range(closed < CUR ? closed : addM(CUR, -1), addM(CUR, -1)).forEach(k => {
    months.push(k);
    values.push(netWorthAt(k));
  });
  return { months, values };
}
/**
 * Net worth over time, everything from one timeline. Pots count if they belong to wealth.
 * - today, byMonth[q] (end of the q-th month from the current one): {account, pots: [{p, v}], debt, total}
 * - months, values: the series for the chart, past months and then from the current one on; nowIndex is the current
 *   month, which has today’s balance
 */
export function wealth() {
  const timeline = buildTimeline(),
    pots = livePots().filter(p => p.nw),
    balancesNow = pots.map(p => potBal(p.id));
  const snapshot = (account, potBalances, debt) => ({
    account,
    pots: pots.map((p, n) => ({ p, v: Math.round(potBalances[n] * 100) / 100 })),
    debt,
    total: account + potBalances.reduce((s, v) => s + Math.round(v * 100) / 100, 0) - debt,
  });
  const today = snapshot(
    timeline.balances[timeline.today],
    balancesNow,
    state.loans.reduce((s, l) => s + debtNow(l, timeline), 0),
  );
  // walk through the days once, adding the saving rates to the pots
  const running = balancesNow.slice(),
    save = i =>
      timeline.paymentsOn(i).forEach(e => {
        const n = e.entryType === 'savings' ? pots.findIndex(p => p.id === potFor(e.p)) : -1;
        if (n >= 0) running[n] -= e.a;
      });
  let day = timeline.today + 1;
  const byMonth = timeline.monthEnds.map((end, q) => {
    for (; day <= end; day++) save(day);
    return snapshot(
      timeline.balanceAtMonthEnd(q),
      running,
      state.loans.reduce((s, l) => s + timeline.remainingDebt[l.id][q], 0),
    );
  });
  const past = pastWealth();
  return {
    today,
    byMonth,
    months: past.months.concat(range(CUR, addM(CUR, TIMELINE_AHEAD))),
    values: past.values.concat(
      today.total,
      byMonth.slice(1).map(x => x.total),
    ),
    nowIndex: past.months.length,
  };
}
