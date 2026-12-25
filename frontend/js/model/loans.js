/**
 * Loans: the schedule of instalments, interest and extra repayments, and what follows from it. Same calculation as in
 * backend/shared/ledger/model.py.
 */
import { addM, CUR } from '../core/dates.js';
import { state } from '../core/state.js';
import { matchTransactions, transactionMonth } from './matching.js';

/**
 * What is still due for a loan in month k {rate, extra}. Instalment and extra repayment come separately or in one
 * transaction: without a planned extra repayment any payment is enough as the instalment; otherwise the month’s sum
 * counts, and the repayment is only there once more than the instalment has flowed. Only partly repaid: the remainder
 * is still due. matches: matchTransactions(); seen: transactions and suggestions.
 */
export function loanStillDue(l, k, matches = matchTransactions(), seen = state.tx.concat(state.pending)) {
  const r = k <= (l.asOf || CUR) ? { rate: l.rate, extra: 0 } : simulateLoan(l).find(z => z.k === k);
  if (!r) return { rate: 0, extra: 0 };
  const paid = seen
      .filter(t => t.l === l.id && transactionMonth(t, matches) === k)
      .reduce((s, t) => s + Math.abs(t.a), 0),
    rest = r.rate + r.extra - paid;
  if (!paid) return { rate: r.rate, extra: r.extra };
  if (!(r.extra > 0) || rest < 0.5) return { rate: 0, extra: 0 };
  return paid >= r.extra - 0.5 && paid > r.rate + 0.5
    ? { rate: rest, extra: 0 }
    : { rate: 0, extra: Math.min(r.extra, rest) };
}
export const loanOf = id => state.loans.find(l => l.id === id);
/**
 * Annuity: the monthly interest follows from instalment (rate), repayment (til) and remaining debt (bal) at the
 * snapshot, so it stays the same over the term and the repayment grows. rate == til is interest-free. Without repayment
 * or with repayment above the instalment the app calculates without interest. Same as model.py
 * (monthly_interest_rate, simulate_loan).
 */
const isAnnuity = l => l.til > 0 && l.til <= l.rate;
const monthlyInterest = l => (isAnnuity(l) && l.bal > 0 ? (l.rate - l.til) / l.bal : 0);
/** Annual interest rate in percent */
export const interestRate = l => monthlyInterest(l) * 1200;
/**
 * The schedule, one row per month {k, rate, til, interest, extra, bal}: rate is the instalment actually due
 * (til + interest), the last one only the remainder plus interest. Extra repayments are voluntary: a future one counts
 * in no forecast until its month arrives. With l.all all of them count, for what is shown on the loan itself
 * (debt-free, loan sheet) and for hypothetical extra repayments.
 */
export function simulateLoan(l) {
  const rows = [],
    interestRatePerMonth = monthlyInterest(l);
  let balance = l.bal,
    k = addM(l.asOf || CUR, 1);
  while (balance > 0.005 && k <= '2045-12') {
    const interest = balance * interestRatePerMonth;
    let til,
      rate = l.rate;
    if (isAnnuity(l)) {
      til = balance <= l.rate - interest + 0.005 ? balance : l.rate - interest;
      rate = til + interest;
    } else til = Math.min(Math.max(0, l.til), balance);
    balance -= til;
    const extra = Math.min(
      balance,
      l.extras.filter(x => x.m === k && (l.all || x.m <= CUR)).reduce((s, x) => s + x.a, 0),
    );
    balance -= extra;
    rows.push({ k, rate, til, interest, extra, bal: Math.max(0, balance) });
    k = addM(k, 1);
  }
  return rows;
}
export const payoffMonth = l => {
  const rows = simulateLoan({ ...l, all: true });
  return rows.length ? rows[rows.length - 1].k : l.asOf || CUR;
};
/** Remaining debt at the end of month k */
export const remainingDebtAt = (l, k) => {
  if (k <= (l.asOf || CUR)) return l.bal;
  const r = simulateLoan(l).find(x => x.k === k);
  return r ? r.bal : 0;
};
/** Instalments and extra repayments of all loans in month k */
export function loanInstalments(k) {
  return state.loans.reduce((s, l) => {
    if (k <= (l.asOf || CUR)) return s + l.rate;
    const r = simulateLoan(l).find(x => x.k === k);
    return s + (r ? r.rate + r.extra : 0);
  }, 0);
}
/** Extra repayments of all loans in month k, at most up to the respective remaining debt */
export const extraRepayment = k =>
  state.loans.reduce((s, l) => s + ((simulateLoan(l).find(x => x.k === k) || {}).extra || 0), 0);
