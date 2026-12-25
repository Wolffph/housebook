/**
 * Which payment pays what: transactions against contracts, loan instalments and pot withdrawals, and the fixed payments
 * of a month. The month rules are the same as in backend/shared/ledger/model.py.
 */
import { addM, CUR, daysFromDueDate, daysInMonth, dParse, dueDate, monthKey, pad2 } from '../core/dates.js';
import { medianOfSorted } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND, LOAN_ITEM } from '../core/stored.js';
import { firstActual } from './forecast.js';
import {
  assignMonth,
  contractAmount,
  contractBased,
  isDue,
  isSkipped,
  isExpected,
  isClosed,
  itemOf,
  planFor,
} from './items.js';
import { loanInstalments, simulateLoan } from './loans.js';
import { pendingKind } from './pending.js';

/**
 * Contract of a transaction: t.v, otherwise (item chosen by hand) the contract with a matching amount or the item’s
 * only one
 */
export function transactionContract(t) {
  const item = t.p && itemOf(t.p);
  if (!item) return null;
  const contracts = (item.contracts || []).filter(v => !v.occ);
  if (t.v) return contracts.find(v => v.id === t.v) || null;
  const sameAmount = contracts.filter(
    v => Math.abs(contractAmount(item, v, assignMonth(t, v)) - Math.abs(t.a)) < 0.005,
  );
  return sameAmount.length === 1 ? sameAmount[0] : contracts.length === 1 ? contracts[0] : null;
}
/** Order by date, then id */
export const byDateId = (a, b) =>
  a.d.localeCompare(b.d) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
/** By how much an amount may differ from the contract’s to pay it: 15 % */
const CONTRACT_TOL = 0.15;
/** How many days a payment may lie from the payday of a month to pay for it */
const CONTRACT_DAYS = 20;
/**
 * Which transaction pays which contract of an item, for which month? Same as model.py (match_contracts).
 * - Fixed assignment (t.v): that contract, month by assignMonth (t.for takes precedence over the rhythm).
 * - Otherwise, by date: the contract as in transactionContract (only an amount within CONTRACT_TOL of the contract’s
 *   looks for an open month, otherwise assignMonth), else the contract with the closest amount (at most CONTRACT_TOL
 *   off, on a tie the closer payday).
 * - Month of such a loose transaction: only months still open in which the contract is due and whose payday is at
 *   most CONTRACT_DAYS away. If the payment was already due in the booking month, it counts for that month (late:
 *   electricity on 20 Nov for 1 Nov, rent on 16 Nov for November); otherwise the closest payday. So a back payment in
 *   November does not hit the broadcasting fee in December, ended or not due contracts take no loose transaction, and
 *   a month before the reset without transactions (open, but not the booking month) does not attract a November
 *   payment. Without such a month, a transaction with a matching amount counts by assignMonth.
 * - extra (open suggestions) come after the transactions, so transactions count the same everywhere
 *   (matchTransactions).
 * Returns a Map transaction → {v, m}; transactions without a contract are missing from it.
 */
export function matchContracts(item, txs, extra) {
  const contracts = item.contracts || [],
    out = new Map();
  const isTaken = (v, m) => {
    for (const e of out.values()) if (e.v === v && e.m === m) return true;
    return false;
  };
  const openMonth = (t, v) => {
    const booked = monthKey(t.d),
      months = [addM(booked, -1), booked, addM(booked, 1), addM(booked, 2)].filter(
        m => isDue(v, m) && daysFromDueDate(t, v, m) <= CONTRACT_DAYS && !isTaken(v, m),
      );
    return (
      months.find(m => m === booked && dueDate(v, m) <= t.d) ||
      months.sort((a, b) => daysFromDueDate(t, v, a) - daysFromDueDate(t, v, b))[0] ||
      null
    );
  };
  // only a matching amount looks for an open month; a special payment besides the salary stays with assignMonth
  const amountGap = (t, v, m) => Math.abs(Math.abs(t.a) - contractAmount(item, v, m));
  const fits = (t, v, m) => +v.a > 0 && amountGap(t, v, m) <= contractAmount(item, v, m) * CONTRACT_TOL + 0.005;
  const assign = list => {
    const loose = [];
    list.forEach(t => {
      if (t.p !== item.id) return;
      const fixed = t.v && contracts.find(w => w.id === t.v);
      if (fixed) out.set(t, { v: fixed, m: assignMonth(t, fixed) });
      else loose.push(t);
    });
    loose.sort(byDateId).forEach(t => {
      const v = transactionContract(t);
      if (v) {
        const m = openMonth(t, v);
        out.set(t, { v, m: (m && fits(t, v, m) && m) || assignMonth(t, v) });
        return;
      }
      const closest = contracts
        .filter(w => !w.occ && +w.a > 0)
        .map(w => ({ v: w, m: openMonth(t, w) }))
        .filter(match => match.m && fits(t, match.v, match.m))
        .sort(
          (x, y) =>
            amountGap(t, x.v, x.m) - amountGap(t, y.v, y.m) ||
            daysFromDueDate(t, x.v, x.m) - daysFromDueDate(t, y.v, y.m),
        )[0];
      if (closest) out.set(t, closest);
    });
  };
  assign(txs);
  if (extra) assign(extra);
  return out;
}

/* ---------- Loan instalments ---------- */
/**
 * Loan instalments have no contract and count in the booking month. Weekend exception: an instalment on the 1st to
 * 5th counts for the previous month if the loan’s other instalments mostly come at month end (median day 25 or later,
 * at least two) and the previous month has no instalment yet, not even one that was itself moved there (instalment on
 * 1 December, extra repayment on 3 December: only the instalment counts for November).
 */
function shiftedLoanMonth(history, t, otherDays) {
  const booked = monthKey(t.d),
    day = +t.d.slice(8, 10),
    previous = addM(booked, -1);
  const moves = day <= 5 && otherDays.length >= 2 && medianOfSorted(otherDays) >= 25 && !history.months.has(previous);
  return moves ? previous : booked;
}
/**
 * The month of every booked instalment, in date order per loan; same as loan_months in model.py. monthOf: transaction id
 * → month; loans: per loan id the booking days and the occupied months, so that loanMonth can also place suggestions.
 */
function assignLoanMonths(txs) {
  const byLoan = new Map(),
    monthOf = new Map(),
    loans = new Map();
  txs.forEach(t => {
    if (t.l && !t.of) {
      if (!byLoan.has(t.l)) byLoan.set(t.l, []);
      byLoan.get(t.l).push(t);
    }
  });
  byLoan.forEach((rows, loanId) => {
    rows.sort(byDateId);
    const days = rows.map(t => +t.d.slice(8, 10)).sort((a, b) => a - b),
      history = { days, months: new Set() };
    rows.forEach(t => {
      const otherDays = days.slice();
      otherDays.splice(otherDays.indexOf(+t.d.slice(8, 10)), 1);
      const m = shiftedLoanMonth(history, t, otherDays);
      history.months.add(m);
      monthOf.set(t.id, m);
    });
    loans.set(loanId, history);
  });
  return { monthOf, loans };
}
let matchCache = null;
/**
 * The assignment of all transactions (without suggestions) by id, {v, m}; recomputed as soon as transactions or
 * contracts change. Loan instalments are in it with v = null.
 */
export function matchTransactions() {
  const signature =
    state.tx
      .map(t =>
        t.p || t.l ? `${t.id}|${t.p}|${t.v || ''}|${t.l || ''}|${t.d}|${t.a}|${t.for || ''}|${t.fm || ''}` : '',
      )
      .join(';') + JSON.stringify(state.items.map(x => (x.contracts ? [x.contracts, (x.plan || {}).stages] : 0)));
  if (matchCache && matchCache.signature === signature) return matchCache.matches;
  // parts (of, such as the remainder of a split salary) are not separate payments and pay no contract
  const matches = new Map(),
    own = state.tx.filter(t => !t.of);
  state.items.forEach(x => matchContracts(x, own).forEach((e, t) => matches.set(t.id, e)));
  const loanMonths = assignLoanMonths(own);
  loanMonths.monthOf.forEach((m, id) => matches.set(id, { v: null, m }));
  matchCache = { signature, matches, loanMonths };
  return matches;
}
/** The days of the month on which a loan’s instalments were booked, sorted; as of the last matchTransactions() */
export const loanBookingDays = id => (matchCache.loanMonths.loans.get(id) || {}).days;
/** Month of a loan instalment; a suggestion (not in state.tx) is checked against the instalments already booked */
export function loanMonth(t) {
  matchTransactions();
  const { monthOf, loans } = matchCache.loanMonths;
  const booked = monthOf.get(t.id);
  if (booked) return booked;
  const history = loans.get(t.l);
  return history ? shiftedLoanMonth(history, t, history.days) : monthKey(t.d);
}

/* ---------- Month of a transaction, actual amounts ---------- */
/**
 * The month a transaction counts for: contract payments by matchContracts (rent for November booked on 1 December
 * because of a weekend counts in November), loan instalments by loanMonth, otherwise the booking month. A part (of)
 * counts in the month of the transaction it belongs to; a transaction not (yet) in state.tx is assigned on its own
 * (like transaction_month in the backend). matches: from matchTransactions, fetch once per loop.
 */
export const transactionMonth = (t, matches = matchTransactions()) => {
  const parent = t.of && state.tx.find(x => x.id === t.of);
  if (parent && parent.p) return transactionMonth(parent, matches);
  const match =
    matches.get(t.id) || (t.p && itemOf(t.p) && !state.tx.includes(t) && matchContracts(itemOf(t.p), [t]).get(t));
  return match ? match.m : t.l ? loanMonth(t) : monthKey(t.d);
};
/**
 * Expected amount of a contract in month m: its amount, otherwise the item’s plan if it is the only one without an
 * amount
 */
export const expectedAmount = (item, v, m) => {
  const contracts = item.contracts || [];
  const onlyOpenEnded = contracts.filter(w => !+w.a).length === 1 && !contractBased(item);
  return contractAmount(item, v, m) || (onlyOpenEnded ? planFor(item.id, m) : 0);
};
/** The transaction that pays contract v for month m (from a matchContracts result), otherwise null */
export const paymentFor = (matches, v, m) => {
  for (const [t, e] of matches) if (e.v === v && e.m === m) return t;
  return null;
};
/**
 * Actual of an item in month k according to confirmed transactions. The group comes from the item, not from t.k:
 * saving items without a pot are booked as 'fix', with a pot as 'umb'. Loan instalments hang on the loan (t.l).
 */
export function actualForItem(id, k) {
  const matches = matchTransactions();
  return state.tx
    .filter(t => (id === LOAN_ITEM ? t.l : t.p === id) && transactionMonth(t, matches) === k)
    .reduce((s, t) => s + Math.abs(t.a), 0);
}
/**
 * Closed months take income, fixed costs and saving according to the bank, but only if the month has item transactions
 * of its own (income, fixed cost, saving rate or loan instalment). Then an item without a transaction counts as 0: the
 * money did not flow. Without any item transaction the month stays on plan, otherwise it would show only zeros: the
 * start month with a bank balance (before the first bank sync) and months where only variable spending was recorded.
 * The first closed month is the opening balance before the bank sync, transactions are missing there: it stays on plan.
 */
export const followsBank = k => {
  if (!isClosed(k) || k <= firstActual()) return false;
  const matches = matchTransactions();
  return state.tx.some(t => t.p && transactionMonth(t, matches) === k);
};
/**
 * Income, fixed and saving lines of month k {id, name, v}. planOnly: plan values only, for places that deliberately
 * show the plan (planTarget, upcoming payments).
 */
export function budgetLines(k, planOnly) {
  const actual = !planOnly && followsBank(k);
  const valueOf = id => (actual ? actualForItem(id, k) : id === LOAN_ITEM ? loanInstalments(k) : planFor(id, k));
  const linesOf = group =>
    state.items.filter(p => p.g === group).map(p => ({ id: p.id, name: p.name, v: valueOf(p.id) }));
  return {
    inc: linesOf('in'),
    fix: linesOf('fix').concat({ id: LOAN_ITEM, name: 'Loan instalments', v: valueOf(LOAN_ITEM) }),
    save: linesOf('save'),
  };
}

/* ---------- Transfers between pots and current account ---------- */
/** How many days apart a withdrawal and its credit may be */
const TWIN_DAYS = 5;
/** Among how many of the nearest withdrawals a combination for one credit is searched */
const TWIN_MAX = 8;
/** Full amount of a transaction: a split one, fully distributed, stands at €0 itself and keeps it in ta */
const fullAmount = t => (t.ta != null ? t.ta : t.a);
const daysApart = (t, q) => Math.abs(Math.round((dParse(t.d) - dParse(q.d)) / 864e5));
/**
 * The withdrawals out of near that add up to the credit t: at least two, as few and as close in days as possible, or
 * null
 */
function bestCombination(t, near) {
  let best = null;
  const search = (i, chosen, sum, days) => {
    const better =
      !best || chosen.length < best.chosen.length || (chosen.length === best.chosen.length && days < best.days);
    if (chosen.length > 1 && Math.abs(sum - fullAmount(t)) < 0.005 && better) best = { chosen, days };
    for (let j = i; j < near.length; j++)
      search(j + 1, chosen.concat(near[j]), sum + near[j].a, days + daysApart(t, near[j]));
  };
  search(0, [], 0, 0);
  return best && best.chosen;
}
/**
 * Withdrawals from a pot whose money is already booked as a credit (refund in a category, same amount, at most
 * TWIN_DAYS apart): the same movement, it counts only via the transaction. A withdrawal with its own bank transaction
 * (txId) is never counted twice anyway. Each credit cancels one withdrawal or several that add up to its amount (two
 * pots emptied, one transfer): single ones first, then combinations among the nearest TWIN_MAX. Same as model.py
 * (pot_withdrawal_twins).
 * withPending: also credits still waiting as suggestions (only for planTarget with a bank balance; the backend computes
 * without).
 */
export function potWithdrawalTwins(withPending) {
  const twins = new Set(),
    withdrawals = state.potTx.filter(q => q.k === 'transfer' && q.giro && !q.txId && q.a < 0);
  if (!withdrawals.length) return twins;
  const suggested = withPending
    ? state.pending
        .filter(p => [KIND.credit, KIND.refund].includes(pendingKind(p)))
        .map(p => ({ id: p.id, d: p.d, a: -p.a }))
    : [];
  const credits = state.tx
      .filter(t => fullAmount(t) < 0 && !t.of && !t.from && (!t.k || t.k === KIND.unassigned))
      .concat(suggested),
    used = new Set();
  withdrawals.sort(byDateId).forEach(q => {
    const credit = credits
      .filter(t => !used.has(t) && Math.abs(fullAmount(t) - q.a) < 0.005 && daysApart(t, q) <= TWIN_DAYS)
      .sort((a, b) => daysApart(a, q) - daysApart(b, q) || byDateId(a, b))[0];
    if (credit) {
      used.add(credit);
      twins.add(q);
    }
  });
  credits
    .filter(t => !used.has(t))
    .sort(byDateId)
    .forEach(t => {
      const near = withdrawals
        .filter(q => !twins.has(q) && daysApart(t, q) <= TWIN_DAYS)
        .sort((a, b) => daysApart(t, a) - daysApart(t, b) || byDateId(a, b))
        .slice(0, TWIN_MAX);
      const combination = bestCombination(t, near);
      if (combination) combination.forEach(q => twins.add(q));
    });
  return twins;
}
/** Transfers between pots and current account in month k, without those already booked as a credit */
export function potMoves(k, withPending) {
  const moves = state.potTx.filter(t => t.k === 'transfer' && t.giro && monthKey(t.d) === k);
  if (!moves.length) return moves;
  const twins = potWithdrawalTwins(withPending);
  return moves.filter(t => !twins.has(t));
}
export const potTransfers = (k, withPending) => potMoves(k, withPending).reduce((a, t) => a - t.a, 0);

/* ---------- Merchants and rules ---------- */
export const merchantOf = n => (n || '').trim().split(/[ ,]/)[0] || '';
/** Per merchant of the booked expenses: how often, and the category (own rule first, else the most frequent) */
export function learnedMerchants() {
  const merchants = new Map();
  state.tx.forEach(t => {
    const m = merchantOf(t.n);
    if (!m || t.a < 0 || t.k) return;
    const e = merchants.get(m) || { n: m, c: {}, count: 0 };
    e.c[t.c] = (e.c[t.c] || 0) + 1;
    e.count++;
    merchants.set(m, e);
  });
  return [...merchants.values()].map(e => ({
    n: e.n,
    count: e.count,
    cat: state.rules[e.n] || Object.entries(e.c).sort((a, b) => b[1] - a[1])[0][0],
  }));
}

/* ---------- Fixed payments of a month ---------- */
/**
 * All fixed payments of a month, each on its day: contracts (dueDate, amount as expectedAmount), items without a
 * matching contract on the item’s day, loan instalments and extra repayments. a from the account’s point of view,
 * income positive. The total equals that of budgetLines(k, true) for every month. notExpected: counts in the plan but
 * is not expected (occasional or “Not this month”).
 */
export function fixedPayments(k) {
  const out = [],
    onDay = d => `${k}-${pad2(Math.min(daysInMonth(k), Math.max(1, d)))}`;
  state.items.forEach(x => {
    const sign = x.g === 'in' ? 1 : -1,
      contracts = x.contracts || [];
    const payment = (v, a) =>
      out.push({
        d: dueDate(v, k),
        name: v.name || x.name,
        a: sign * a,
        p: x.id,
        v: v.id,
        ...(v.occ || isSkipped(v, k) ? { notExpected: true } : {}),
      });
    if (contractBased(x)) {
      contracts.filter(v => +v.a > 0 && isExpected(v, k)).forEach(v => payment(v, expectedAmount(x, v, k)));
      return;
    }
    const a = planFor(x.id, k);
    if (!a) return;
    if (contracts.length === 1 && isDue(contracts[0], k)) payment(contracts[0], a);
    else out.push({ d: onDay(x.day || 1), name: x.name, a: sign * a, p: x.id });
  });
  state.loans.forEach(l => {
    const r = k <= (l.asOf || CUR) ? { rate: l.rate, extra: 0 } : simulateLoan(l).find(z => z.k === k);
    if (!r) return;
    const d = onDay(loanDay(l));
    out.push({ d, name: `Loan instalment ${l.name}`, a: -r.rate, p: LOAN_ITEM, l: l.id });
    if (r.extra > 0)
      out.push({ d, name: `Extra repayment ${l.name}`, a: -r.extra, p: LOAN_ITEM, l: l.id, extra: true });
  });
  return out.sort((a, b) => a.d.localeCompare(b.d));
}
/** Usual day of the instalment; 31 (month end) if the loan mostly books at month end or nothing is booked yet */
export function loanDay(l) {
  matchTransactions();
  const days = loanBookingDays(l.id),
    median = days ? medianOfSorted(days) : 31;
  return median >= 25 ? 31 : Math.round(median);
}
/**
 * A contract’s keyword as in the bank sync: alternatives separated by | or comma, all words of one alternative appear
 * in the name
 */
export const contractHits = (pattern, name) => {
  const haystack = (name || '').toLowerCase();
  return (pattern || '').split(/[|,]/).some(alternative => {
    const words = alternative.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length && words.every(word => haystack.includes(word));
  });
};
