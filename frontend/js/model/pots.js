/** Pots: their balances, the saving items that fill them and the net worth they are part of. */
import { addD, CUR, daysInMonth, dueDate, monthKey, pad2, TODAY } from '../core/dates.js';
import { POTS, state } from '../core/state.js';
import { endBalance } from './forecast.js';
import { assignMonth, isExpected, itemOf } from './items.js';
import { remainingDebtAt } from './loans.js';
import { potBalanceAtEnd } from './timeline.js';

/** Booked balance of a pot at the end of month k */
export const potBalAt = (id, k) =>
  state.potTx.filter(t => t.pot === id && monthKey(t.d) <= k).reduce((a, t) => a + t.a, 0);
/** Net worth at month end for the year table: account + pots that count towards wealth − remaining debts */
export const netWorthAt = k =>
  endBalance(k) +
  POTS.filter(p => p.nw && !p.archived).reduce((s, p) => s + potBalanceAtEnd(p.id, k), 0) -
  state.loans.reduce((s, l) => s + remainingDebtAt(l, k), 0);
export const potOf = id => POTS.find(p => p.id === id) || { id, name: 'Deleted pot', icon: 'case', archived: true };
export const livePots = () => POTS.filter(p => !p.archived);
/** Saving item that flows into a (still existing) pot */
export const potFor = itemId => {
  const item = itemOf(itemId),
    pot = item && item.pot && POTS.find(q => q.id === item.pot && !q.archived);
  return pot ? pot.id : null;
};
export const potBal = id => state.potTx.filter(t => t.pot === id).reduce((a, t) => a + t.a, 0);
export const potEntries = id =>
  state.potTx
    .filter(t => t.pot === id && Math.abs(t.a) > 0.004)
    .sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id));
/**
 * With a standing order (contract) the bank transaction itself moves the money into the pot. The to-do only appears if
 * it is still missing five days after the due date. If there is already a suggestion from the bank sync, it replaces
 * the to-do. True while the app is still waiting.
 */
export function savingsWaiting(id) {
  const item = itemOf(id),
    contracts = (item.contracts || []).filter(v => isExpected(v, CUR));
  const suggestedMonth = p => {
    const v = p.v && contracts.find(w => w.id === p.v);
    return v ? assignMonth(p, v) : monthKey(p.d);
  };
  if (state.pending.some(p => p.p === id && suggestedMonth(p) === CUR)) return true;
  // if the waiting period ends in the following month, only the due date counts, so the to-do still appears in the month
  const monthEnd = `${CUR}-${pad2(daysInMonth(CUR))}`;
  return contracts.some(v => {
    const due = dueDate(v, CUR),
      until = addD(due, 5);
    return (until > monthEnd ? due : until) >= TODAY;
  });
}
export const accountName = id => (id ? potOf(id).name : 'Current account');
