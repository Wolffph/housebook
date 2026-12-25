/**
 * Figures per month: the basic month model, the balance at month end (actual, forecast and planned), the projection
 * from the bank balance and the comparison with the plan. Same calculations as in backend/shared/ledger/model.py.
 */
import {
  addD,
  addM,
  CUR,
  DAYS_THIS_MONTH,
  daysInMonth,
  dShort,
  dueDate,
  isoDate,
  monthKey,
  pad2,
  range,
  TODAY,
} from '../core/dates.js';
import { medianOfSorted, sum } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND, LOAN_ITEM } from '../core/stored.js';
import {
  active,
  catName,
  contractBased,
  isExpected,
  isClosed,
  isYearly,
  itemOf,
  planFor,
  planMonth,
  planOf,
  spentBy,
  stageAmount,
} from './items.js';
import { extraRepayment, loanOf, loanStillDue, simulateLoan } from './loans.js';
import {
  actualForItem,
  followsBank,
  byDateId,
  expectedAmount,
  paymentFor,
  potTransfers,
  budgetLines,
  loanMonth,
  matchContracts,
  matchTransactions,
  loanBookingDays,
  transactionMonth,
} from './matching.js';
import { pendingCategory, pendingKind, salarySplit } from './pending.js';
import { upcomingSum } from './upcoming.js';

/**
 * The basic calculation of a month. Closed: income, fixed costs and saving according to the bank (see followsBank),
 * variable spending as booked. Current and future months: plan; variable is what was spent plus the open budget per
 * category. A refund is saved, not new money to spend, and an overspent category does not cancel another’s open
 * budget. A past month that is not closed yet has no open budget any more. planOnly: plan values for the lines.
 */
export function model(k, planOnly) {
  const lines = budgetLines(k, planOnly),
    plan = planMonth(k),
    spent = spentBy(k);
  const total = rows => rows.reduce((s, x) => s + x.v, 0);
  const income = total(lines.inc),
    fix = total(lines.fix),
    save = total(lines.save),
    planVar = sum(plan),
    spentVar = sum(spent);
  const grossSpent = spentBy(k, true),
    done = isClosed(k) || k < CUR;
  const openByCategory = Object.fromEntries(
    Object.keys(plan).map(c => [c, done ? 0 : Math.max(0, plan[c] - grossSpent[c])]),
  );
  const open = sum(openByCategory),
    varEff = spentVar + open;
  return {
    lines,
    plan,
    spent,
    grossSpent,
    openByCategory,
    fix,
    save,
    planVar,
    spentVar,
    varEff,
    open,
    income,
    buffer: income - fix - save - varEff,
  };
}
export const firstActual = () => Object.keys(state.actual).sort()[0] || CUR;
export const lastClosed = () => {
  const months = Object.keys(state.actual)
    .filter(k => k < CUR)
    .sort();
  return months.length ? months[months.length - 1] : addM(CUR, -1);
};
/**
 * Open suggestions as they will look once confirmed: a salary with the remainder option hangs on the fixed pay
 * contract, wherever the suggestion was (salarySplit); rest names the remainder item and its amount. By date, so
 * that with two transfers the second only takes what the first leaves of the fixed pay. Others stay as they are.
 */
function pendingAsConfirmed() {
  const done = [];
  state.pending
    .slice()
    .sort(byDateId)
    .forEach(p => {
      const item = itemOf(p.p),
        split = item && item.g === 'in' && !p.l ? salarySplit(p, p.a, false, done) : null;
      done.push(
        split
          ? {
              ...p,
              p: split.x.id,
              v: split.v ? split.v.id : '',
              ...(split.rest ? { a: split.fix, ta: p.a, rest: { p: split.y.id, a: split.rest } } : {}),
            }
          : p,
      );
    });
  return done;
}
/**
 * Returns a function (item, contract, month) that says whether that payment is already there, booked or as a
 * suggestion; without a contract: whether the item without contracts has one. It is the only place that decides what
 * the projection still expects. The remainder of a split salary (part of a transaction, or rest of a suggestion) is
 * not a separate payment for matchContracts; in its salary’s month it pays the contract of the remainder item, with
 * several open ones the one with the closest amount.
 */
function paidChecker() {
  const matches = matchTransactions(),
    own = state.tx.filter(t => !t.of),
    pending = pendingAsConfirmed(),
    matchesByItem = new Map(state.items.map(p => [p.id, matchContracts(p, own, pending)]));
  const suggestionMonth = q => (matchesByItem.get(q.p).get(q) || { m: monthKey(q.d) }).m;
  const remainders = state.tx
    .filter(t => t.of && t.p)
    .map(t => ({ p: t.p, a: Math.abs(t.a), m: transactionMonth(t, matches) }))
    .concat(pending.filter(q => q.rest).map(q => ({ ...q.rest, m: suggestionMonth(q) })));
  return (p, v, m) => {
    const ofItem = remainders.filter(r => r.p === p.id && r.m === m);
    if (!v)
      return (
        !!ofItem.length ||
        own.some(t => t.p === p.id && transactionMonth(t, matches) === m) ||
        pending.some(q => q.p === p.id && suggestionMonth(q) === m)
      );
    const itemMatches = matchesByItem.get(p.id);
    if (paymentFor(itemMatches, v, m)) return true;
    const free = ofItem.length
      ? p.contracts.filter(w => !w.occ && isExpected(w, m) && !paymentFor(itemMatches, w, m))
      : [];
    // each remainder takes the open contract with the closest amount
    return ofItem.some(r => {
      if (!free.length) return false;
      const gap = w => Math.abs(r.a - expectedAmount(p, w, m));
      const closest = free.slice().sort((a, b) => gap(a) - gap(b))[0];
      free.splice(free.indexOf(closest), 1);
      return closest === v;
    });
  };
}
/**
 * Payments that flowed in a neighbouring month. The bank balance at the end of k does not include what counts for k
 * (or earlier) but left only after k (November rent on 1 Dec, late), but does include what already left in k for a
 * later month (electricity for 1 Dec on 30 Nov). a: effect on the balance at the end of k (late with its sign, income
 * positive; early the other way round). A split salary with the full receipt (ta), its parts (of) not separately, loan
 * instalments included. Open suggestions count via the same assignment as in projectMonthEnd (matchContracts).
 */
export function shiftItems(k) {
  const matches = matchTransactions(),
    out = [];
  const add = (t, m, name, item) => {
    const booked = monthKey(t.d),
      a = (item && item.g === 'in' ? 1 : -1) * Math.abs(t.ta != null ? t.ta : t.a);
    if (m <= k && k < booked) out.push({ name, d: t.d, m, a, late: true });
    else if (booked <= k && k < m) out.push({ name, d: t.d, m, a: -a, late: false });
  };
  const loanName = t => `Loan instalment ${(loanOf(t.l) || { name: '' }).name}`.trim();
  state.tx.forEach(t => {
    if (t.of || !(t.p || t.l)) return;
    const e = matches.get(t.id);
    if (!e) return;
    add(t, e.m, e.v ? e.v.name : t.l ? loanName(t) : t.n, itemOf(t.p));
  });
  if (state.pending.length) {
    const own = state.tx.filter(t => !t.of),
      pending = pendingAsConfirmed();
    state.items.forEach(x =>
      matchContracts(x, own, pending).forEach((e, t) => {
        if (!state.tx.includes(t)) add(t, e.m, e.v.name, x);
      }),
    );
    state.pending.forEach(p => {
      if (p.l) add(p, loanMonth(p), loanName(p), null);
    });
  }
  return out;
}
export const shift = k => shiftItems(k).reduce((s, i) => s + i.a, 0);
export let balanceCache = null;
export const setBalanceCache = value => (balanceCache = value);
/**
 * Balance at the end of month k: closed months according to the bank, otherwise calculated. Every payment counts in
 * the month in which it leaves, so the plan matches what the bank shows at month end; if it left in the following
 * month (weekend) or already in the previous one, shift assigns it to the month it counts for. The current month ends
 * at the projection from the bank balance (projectMonthEnd), so the next month starts there; without a bank balance at
 * the forecast by plan. The backend doesn’t know the bank balance and stays with the forecast.
 */
export function endBalance(k) {
  if (balanceCache && balanceCache.has(k)) return balanceCache.get(k);
  const v = isClosed(k)
    ? state.actual[k] + shift(k)
    : ((k === CUR && projectMonthEnd()) || { end: k <= firstActual() ? 0 : forecast(k) }).end;
  if (balanceCache) balanceCache.set(k, v);
  return v;
}
/** Older advances and refunds without a category: they move the account but don’t count towards the budget */
export const unassignedNet = k =>
  state.tx.filter(t => t.k === KIND.unassigned && monthKey(t.d) === k).reduce((s, t) => s + t.a, 0);
export function forecast(k) {
  const x = model(k);
  return endBalance(addM(k, -1)) + x.income - x.fix - x.save - x.varEff + potTransfers(k) - unassignedNet(k);
}
/**
 * The planned balance at the end of k, re-based monthly: real balance at the end of the previous month plus this
 * month’s plan, with the planned instead of the spent variable budget; income, fixed costs and saving also by plan.
 * Null without a previous month (first closed month). With a bank balance, a credit from a pot is already in the real
 * figure as a suggestion, so it cancels the withdrawal here too.
 */
export function planTarget(k) {
  if (addM(k, -1) < firstActual()) return null;
  const x = model(k, true),
    withBank = isClosed(k) || (k === CUR && !!projectMonthEnd());
  return endBalance(addM(k, -1)) + x.income - x.fix - x.save - x.planVar + potTransfers(k, withBank) - unassignedNet(k);
}
/**
 * What is on the account at the end of the current month. Unlike endBalance(CUR), without what already left for a later
 * month: that really is missing from the account. Without a bank balance the forecast by plan, once closed the balance
 * according to the bank.
 */
export function accountEnd() {
  const projection = projectMonthEnd();
  return projection ? projection.account : isClosed(CUR) ? state.actual[CUR] : forecast(CUR);
}

/* ---------- What makes a month unusually expensive (tightReason in timeline.js) ---------- */
/**
 * The largest unusual cost of month k as {name, a, entryType, id}, or null: the extra repayments together (id: the loan
 * with the largest), a contract that doesn’t run monthly, or a one-off of a category or item above the usual. A
 * one-off is compared only by its part above the stage.
 */
export function unusualCost(k) {
  const found = [],
    add = (excess, name, a, entryType, id) => {
      if (excess > 0.005) found.push({ excess, cost: { name, a, entryType, id } });
    };
  const repayments = state.loans
    .map(l => ({ id: l.id, a: (simulateLoan(l).find(r => r.k === k) || {}).extra || 0 }))
    .sort((a, b) => b.a - a.a);
  if (repayments.length)
    add(extraRepayment(k), 'Extra repayments', extraRepayment(k), 'extraRepayment', repayments[0].id);
  state.items
    .filter(x => x.g !== 'in')
    .forEach(x =>
      (x.contracts || [])
        .filter(v => (+v.every || 1) !== 1 && isExpected(v, k))
        .forEach(v => {
          const a = expectedAmount(x, v, k);
          add(a, v.name || x.name, a, 'contract', x.id);
        }),
    );
  const addOneOff = (id, name) => {
    const o = planOf(id).outliers.find(z => z.m === k);
    if (o) add(o.a - stageAmount(id, k), name, o.a, 'oneOff', id);
  };
  active().forEach(c => addOneOff(c.id, c.name));
  state.items.filter(x => x.g !== 'in' && !contractBased(x)).forEach(x => addOneOff(x.id, x.name));
  return found.length ? found.sort((a, b) => b.excess - a.excess)[0].cost : null;
}

/* ---------- Comparison with the plan ---------- */
/** From this amount a difference counts as notable; below it is rounding or small stuff */
export const DIFF_MIN = 5;
/**
 * Open suggestions of month k as they would count once confirmed (month via the same assignment as shiftItems, a salary
 * with remainder split):
 * - cats: per active category {out spent, back refunded}
 * - items: per item id (or LOAN_ITEM) the amount
 * - loose: the effect on the account of the n suggestions that belong to no category and no item yet
 */
export function pendingEffect(k) {
  const cats = {},
    items = {},
    activeIds = new Set(active().map(c => c.id)),
    out = { cats, items, loose: 0, n: 0 };
  if (!state.pending.length) return out;
  const own = state.tx.filter(t => !t.of),
    contractMonths = new Map(),
    pending = pendingAsConfirmed();
  state.items.forEach(x => matchContracts(x, own, pending).forEach((e, t) => contractMonths.set(t, e.m)));
  const addItem = (id, a) => {
    items[id] = (items[id] || 0) + Math.abs(a);
  };
  pending.forEach(p => {
    const kind = pendingKind(p),
      item = itemOf(p.p);
    if ((p.l ? loanMonth(p) : contractMonths.get(p) || monthKey(p.d)) !== k) return;
    if (p.l) {
      addItem(LOAN_ITEM, p.a);
      return;
    }
    if (item) {
      addItem(item.id, p.a);
      if (p.rest) addItem(p.rest.p, p.rest.a);
      return;
    }
    const c = kind === 'var' || kind === KIND.credit ? pendingCategory(p) : '';
    if (!activeIds.has(c)) {
      out.loose += p.dir === 'in' ? p.a : -p.a;
      out.n++;
      return;
    }
    const sums = (cats[c] = cats[c] || { out: 0, back: 0 });
    if (kind === 'var' && p.a > 0) sums.out += p.a;
    else sums.back += Math.abs(p.a);
  });
  return out;
}
/** The current month can’t be compared while the previous month isn’t closed: the real starting figure is missing */
export const compareWaits = () => !isClosed(addM(CUR, -1)) && planTarget(CUR) != null;
/** Rows per category: plan against spending including suggestions plus open budget, and the budgets still open */
function categoryRows(x, suggested, projection) {
  const rows = [],
    open = [];
  Object.keys(x.spent).forEach(id => {
    const pending = suggested.cats[id] || { out: 0, back: 0 },
      plan = x.plan[id] || 0,
      out = x.grossSpent[id] + pending.out,
      back = x.grossSpent[id] - x.spent[id] + pending.back,
      actual = out - back;
    const stillOpen = (projection ? projection.openByCategory : x.openByCategory)[id] || 0,
      category = { id, name: catName(id), plan, actual };
    rows.push({
      type: 'cat',
      ...category,
      effect: plan - actual - stillOpen,
      out,
      back,
      open: stillOpen,
      yearly: isYearly(id),
    });
    if (stillOpen >= 0.005) open.push({ ...category, a: stillOpen });
  });
  return { rows, open };
}
/** Rows per item: what is booked, suggested and still expected against the plan */
function itemRows(k, suggested, projection) {
  const lines = budgetLines(k, true),
    rows = [];
  [
    ['inc', 1, 'Income'],
    ['fix', -1, 'Fixed costs'],
    ['save', -1, 'Saving'],
  ].forEach(([group, sign, label]) =>
    lines[group].forEach(p => {
      const expected = projection
          ? projection.expected.filter(i => i.p === p.id).reduce((s, i) => s + Math.abs(i.a), 0)
          : 0,
        actual = actualForItem(p.id, k) + (suggested.items[p.id] || 0) + expected;
      rows.push({
        type: 'items',
        id: p.id,
        name: p.name,
        label,
        plan: p.v,
        actual,
        effect: sign * (actual - p.v),
        open: expected,
      });
    }),
  );
  return rows;
}
/**
 * How does month k compare with planTarget? real is endBalance (the projection while running), dev = real − target,
 * plus means better. rows explains dev: effect is the effect on the account, all effects together give dev to the cent.
 * - cat: per category, see categoryRows. What is still open is no difference and is listed in open.
 * - items: income, fixed costs, saving, loan instalments, see itemRows. Without a bank balance or item transactions
 *   (followsBank) the month uses the plan, so there are none.
 * - pend: suggestions without a category. small: everything below DIFF_MIN together. rest: what else the bank shows.
 * Without a bank balance the forecast knows no suggestions, so the comparison leaves them out too. hasSuggestions: the
 * categories contain open suggestions. Null for future months, when there is no plan (first month), and for the current
 * month while it compareWaits.
 */
export function planCompare(k) {
  const target = k > CUR || (k === CUR && compareWaits()) ? null : planTarget(k);
  if (target == null) return null;
  const closed = isClosed(k),
    projection = !closed && k === CUR ? projectMonthEnd() : null,
    x = model(k),
    withBank = projection || closed;
  const suggested = withBank ? pendingEffect(k) : { cats: {}, items: {}, loose: 0, n: 0 },
    real = endBalance(k),
    dev = real - target;
  const { rows: all, open } = categoryRows(x, suggested, projection);
  if (projection || followsBank(k)) all.push(...itemRows(k, suggested, projection));
  if (suggested.n)
    all.push({
      type: 'pend',
      id: 'pend',
      name: 'Not confirmed yet',
      plan: 0,
      actual: -suggested.loose,
      effect: suggested.loose,
      n: suggested.n,
    });
  const rows = all.filter(r => Math.abs(r.effect) >= DIFF_MIN).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)),
    small = all.filter(r => Math.abs(r.effect) >= 0.005 && Math.abs(r.effect) < DIFF_MIN);
  if (small.length)
    rows.push({
      type: 'small',
      id: 'small',
      name: 'Smaller differences',
      effect: small.reduce((s, r) => s + r.effect, 0),
      n: small.length,
    });
  const rest = dev - rows.reduce((s, r) => s + r.effect, 0);
  if (Math.abs(rest) >= 0.005) rows.push({ type: 'rest', id: 'rest', name: 'Not in any item', effect: rest });
  return {
    target,
    real,
    dev,
    rows,
    open: open.sort((a, b) => b.a - a.a),
    openSum: open.reduce((s, o) => s + o.a, 0),
    hasSuggestions: Object.keys(suggested.cats).length > 0,
  };
}

/* ---------- Updating the plan ---------- */
/**
 * Income or fixed items whose plan comes from stages (not from contracts) and which, in their last three bank months
 * out of the last six, deviated from plan by at least DIFF_MIN in the same direction every time. Only months in which
 * the item is booked count: a missing payment is not a new amount. Suggested: the average according to the bank as a
 * stage from next month, only if the plan doesn’t already compute that there. Items with “Amount varies” get none
 * (like planChanges). If an own stage with a different amount than in the last bank month starts next month, someone
 * has replanned on purpose: then there is no suggestion that would replace it.
 */
export function planDrift() {
  const bankMonths = range(addM(CUR, -6), addM(CUR, -1)).filter(followsBank),
    next = addM(CUR, 1),
    out = [];
  state.items
    .filter(x => (x.g === 'in' || x.g === 'fix') && !x.var && !contractBased(x))
    .forEach(x => {
      const matches = matchTransactions(),
        ms = bankMonths.filter(k => state.tx.some(t => t.p === x.id && transactionMonth(t, matches) === k)).slice(-3);
      if (ms.length < 3) return;
      const actual = ms.map(k => actualForItem(x.id, k)),
        plan = ms.map(k => planFor(x.id, k)),
        differences = actual.map((v, i) => v - plan[i]);
      if (!differences.every(v => v >= DIFF_MIN) && !differences.every(v => v <= -DIFF_MIN)) return;
      const avg = Math.round((actual.reduce((s, v) => s + v, 0) / 3) * 100) / 100,
        cur = stageAmount(x.id, next);
      if (Math.abs(avg - cur) < DIFF_MIN) return;
      const own = planOf(x.id).stages.find(s => s.from === next);
      if (own && Math.abs(own.a - stageAmount(x.id, ms[2])) >= 0.005) return;
      const later =
        planOf(x.id)
          .stages.filter(s => s.from > next)
          .sort((a, b) => a.from.localeCompare(b.from))[0] || null;
      out.push({ x, ms, actual, plan, avg, cur, later });
    });
  return out;
}

/* ---------- Projection from the bank balance ---------- */
/** Balance according to the last bank sync */
export function bankNow() {
  const sync = state.sync,
    balances = sync && sync.balances ? Object.values(sync.balances) : [];
  if (!balances.length || !sync.at) return null;
  const at = new Date(sync.at * 1000),
    d = isoDate(at),
    total = balances.reduce((s, v) => s + v, 0);
  return { total, d, time: `${pad2(at.getHours())}:${pad2(at.getMinutes())}` };
}
/** A payment of the previous month still counts as outstanding if it was due in its last so many days */
const PREV_DAYS = 5;
/** Contract and item payments that are still missing; previousMonth is set while it isn’t closed */
function expectedItemPayments(previousMonth, bankDate) {
  const paid = paidChecker(),
    expected = [];
  state.items.forEach(p => {
    const sign = p.g === 'in' ? 1 : -1,
      contracts = p.contracts || [];
    if (contracts.length) {
      // Previous month’s payments without v: not tappable, the sheet behind it (openExpected) is for the current month
      contracts.forEach(v =>
        [previousMonth, CUR].forEach(m => {
          if (!m || !isExpected(v, m) || v.occ) return;
          const due = dueDate(v, m);
          if ((m !== CUR && +due.slice(8, 10) <= daysInMonth(m) - PREV_DAYS) || paid(p, v, m)) return;
          const a = expectedAmount(p, v, m);
          if (!a) return;
          expected.push({
            name: v.name,
            d: due,
            a: sign * a,
            late: due < bankDate,
            p: p.id,
            ...(m === CUR ? { v: v.id } : {}),
          });
        }),
      );
    } else {
      const a = planFor(p.id, CUR);
      if (!a || paid(p, null, CUR)) return;
      const d = `${CUR}-${pad2(Math.min(p.day || 1, DAYS_THIS_MONTH))}`;
      expected.push({ name: p.name, d, a: sign * a, late: d < bankDate, p: p.id });
    }
  });
  return expected;
}
/** Instalments and extra repayments that are still missing */
function expectedLoanPayments(previousMonth, matches, seen) {
  const expected = [];
  // previous month only if the loan books at month end, so an early booking would still be assigned to it
  const booksAtMonthEnd = l => {
    const days = loanBookingDays(l.id);
    return !!days && days.length >= 2 && medianOfSorted(days) >= 25;
  };
  state.loans.forEach(l =>
    [previousMonth, CUR].forEach(m => {
      if (!m || (m !== CUR && !booksAtMonthEnd(l))) return;
      const due = loanStillDue(l, m, matches, seen),
        payment = { d: `${m}-${pad2(daysInMonth(m))}`, late: m !== CUR, p: LOAN_ITEM, l: l.id };
      if (due.rate) expected.push({ name: `Loan instalment ${l.name}`, a: -due.rate, ...payment });
      if (due.extra) expected.push({ name: `Extra repayment ${l.name}`, a: -due.extra, extra: true, ...payment });
    }),
  );
  return expected;
}
/**
 * Projection for month end: the balance according to the bank now, plus what still comes in this month, minus what
 * still goes out (contracts on their payday, items without contracts, loan instalments), minus the open budget per
 * category. What is already booked or there as a suggestion (paidChecker) is in the balance and doesn’t count again.
 * While the previous month isn’t closed, what was due in its last PREV_DAYS days and is still missing is outstanding
 * too (rent on Saturday the 31st, booked on the 2nd): contracts and instalments of loans that book at month end.
 * Open upcoming expenses count as already debited: off the balance, but into spending. A suggestion of this month takes
 * the open budget of its category, one without a category takes none. Null without a bank balance from this month and
 * once the month is closed. Returns
 * - bank: bankNow(); expected: the payments still to come; early: debited now for a later month (shiftItems)
 * - openByCategory, open (its sum), upcoming
 * - end: balance at month end, early debits counted in their later month; account: what is really on the account
 * - plan: the forecast by plan
 */
export function projectMonthEnd() {
  const bank = bankNow();
  if (!bank || monthKey(bank.d) !== CUR || isClosed(CUR)) return null;
  const x = model(CUR),
    seen = state.tx.concat(state.pending),
    matches = matchTransactions(),
    previous = addM(CUR, -1),
    previousMonth = !isClosed(previous) && previous > firstActual() ? previous : null;
  const expected = expectedItemPayments(previousMonth, bank.d).concat(
    expectedLoanPayments(previousMonth, matches, seen),
  );
  const suggested = pendingEffect(CUR).cats,
    openByCategory = Object.fromEntries(
      Object.entries(x.openByCategory).map(([c, a]) => [c, Math.max(0, a - (suggested[c] ? suggested[c].out : 0))]),
    );
  const open = sum(openByCategory),
    upcoming = upcomingSum(CUR);
  // already debited for a later month (electricity with payday on the 1st, on the 30th)
  const early = shiftItems(CUR).filter(i => !i.late);
  const earlySum = early.reduce((s, i) => s + i.a, 0),
    end = bank.total - upcoming + earlySum + expected.reduce((s, i) => s + i.a, 0) - open;
  return {
    bank,
    expected: expected.sort((a, b) => a.d.localeCompare(b.d)),
    early,
    openByCategory,
    open,
    upcoming,
    end,
    account: end - earlySum,
    plan: forecast(CUR),
  };
}
export const bankWhen = b =>
  b.d === TODAY ? `today ${b.time}` : b.d === addD(TODAY, -1) ? `yesterday ${b.time}` : `${dShort(b.d)} ${b.time}`;
/** The last balance the bank reported in month k */
export const lastBal = k =>
  state.bals
    .filter(b => monthKey(b.d) === k)
    .sort((a, b) => a.d.localeCompare(b.d))
    .pop();
