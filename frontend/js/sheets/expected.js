// The sheet of an expected contract payment: assign the transaction that arrived, skip the month or end it.

import {
  CUR,
  dueDate,
  formatLongDay,
  formatShortDate,
  monthKey,
  monthName,
  monthYear,
  ordinal,
  TODAY,
} from '../core/dates.js';
import { e2 } from '../core/numbers.js';
import { newId, state } from '../core/state.js';
import { SOURCE } from '../core/stored.js';
import { esc } from '../core/text.js';
import { contractAmount, contractBased, isDue, isSkipped, itemOf, planFor, RHYTHM } from '../model/items.js';
import { expectedAmount, paymentFor, matchContracts, matchTransactions } from '../model/matching.js';
import { contractOf } from '../model/pending.js';
import { potFor } from '../model/pots.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { listRow, txLabel, txTile } from '../ui/components.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { contractEndMonth } from './contracts.js';
import { rePostable, toItem } from './transactions.js';

/**
 * This month’s bank transactions that could be the expected expense: same direction, amount at most 25 % off,
 * not yet assigned to a contract (variable ones too, e.g. booked as groceries); closest amounts first
 */
const AMOUNT_TOLERANCE = 0.25;
function matchingTransactions(item, v) {
  const a = expectedAmount(item, v, CUR);
  if (item.g === 'in' || !a) return [];
  const assigned = matchTransactions();
  return state.tx
    .filter(
      t =>
        monthKey(t.d) === CUR &&
        (t.s === 'bank' || t.ref) &&
        rePostable(t) &&
        !assigned.has(t.id) &&
        Math.abs(t.a - a) <= Math.max(2, a * AMOUNT_TOLERANCE),
    )
    .sort((p, q) => Math.abs(p.a - a) - Math.abs(q.a - a) || q.d.localeCompare(p.d))
    .slice(0, 6);
}
export function openExpected(itemId, contractId) {
  const item = itemOf(itemId),
    v = contractOf(item, contractId);
  if (!v) return;
  const k = CUR,
    income = item.g === 'in',
    a = expectedAmount(item, v, k),
    due = dueDate(v, k),
    skipped = isSkipped(v, k) && isDue(v, k);
  const settled = matchContracts(
    item,
    state.tx.filter(t => !t.of),
    state.pending,
  );
  const paid = !!paymentFor(settled, v, k),
    endMonth = contractEndMonth(item, v),
    candidates = skipped || paid ? [] : matchingTransactions(item, v);
  setDraft({ type: 'exp', pid: itemId, vid: contractId });
  let when = `is expected on ${formatLongDay(due)}`;
  if (skipped) when = `isn’t coming in ${monthName(k)}`;
  else if (paid) when = `is already in for ${monthName(k)}`;
  else if (due < TODAY) when = `was due on ${formatLongDay(due)}`;
  const effect =
    contractBased(item) && +v.a ? 'out of the projection and plan' : 'out of the projection. The item’s plan stays';
  showSheet(`${head(esc(v.name))}
  <h2 class="statement">${a ? `${income ? '+' : '−'}${e2(a)} ` : `${esc(v.name)} `}${when}</h2>
  <p class="lede">${esc(item.name)}, ${RHYTHM[+v.every || 1] || `every ${v.every} months`} on the ${ordinal(v.day || 1)}.</p>
  ${
    skipped
      ? `<button class="btn primary" data-act="vunskip">Expect it after all</button>`
      : paid
        ? ''
        : `<h2>Already arrived?</h2>
  ${
    income
      ? '<p class="lede">You assign incoming payments when confirming the transaction.</p>'
      : candidates.length
        ? candidates
            .map(t =>
              listRow({
                t: esc(t.n),
                s: `${formatShortDate(t.d)}, ${esc(txLabel(t))}`,
                v: e2(t.a),
                a: `data-act="expassign" data-id="${t.id}"`,
                ...txTile(t),
              }),
            )
            .join('')
        : `<p class="lede">No matching bank transaction in ${monthName(k)}.</p>`
  }
  <button class="btn wide" data-act="vmark" data-p="${item.id}" data-v="${v.id}" data-m="${k}" style="margin-top:14px">Done without a transaction</button>
  <h2>Not coming?</h2>
  <button class="btn wide" data-act="vskip" style="margin-top:10px">Not this month</button>`
  }
  <button class="btn wide" data-act="vend" style="margin-top:8px">No longer coming</button>
  <p class="hint">${skipped ? '' : `“Not this month” takes the payment in ${monthName(k)} ${effect}. `}“No longer coming” ends the contract with ${monthYear(endMonth)}; earlier months stay.${paid || skipped ? '' : ' “Done without a transaction” ticks off the payment; the plan stays.'}</p>`);
}
const expectedContract = () => draft && draft.type === 'exp' && contractOf(itemOf(draft.pid), draft.vid);
/**
 * Already arrived: the transaction becomes this contract’s payment (t.v) for this month (t.for), as in the
 * transaction sheet. The month is stored on the transaction so a late payment doesn’t slip into the next month.
 */
function assignExpected(id) {
  const t = state.tx.find(q => q.id === id),
    v = expectedContract();
  if (!t || !v) return;
  const item = itemOf(draft.pid),
    message = toItem(t, item, v.id, CUR);
  toast(item.g === 'save' && potFor(item.id) ? message : `${t.n} now counts as ${v.name}`);
  closeSheet();
  rerender();
}
/** “Not this month” (skipped) or “expect after all”: keeps the month in the contract’s skip list */
function setSkipped(skipped) {
  const v = expectedContract();
  if (!v) return;
  const months = (v.skip || [])
    .filter(m => m !== CUR)
    .concat(skipped ? [CUR] : [])
    .sort();
  if (months.length) v.skip = months;
  else delete v.skip;
  Store.saveProfile();
  toast(skipped ? `${v.name} isn’t coming in ${monthName(CUR)}` : `${v.name} is expected again in ${monthName(CUR)}`);
  closeSheet();
  rerender();
}
/** No longer coming: the contract ends with the previous month or with the last month already paid */
function endContract() {
  const v = expectedContract();
  if (!v) return;
  const end = contractEndMonth(itemOf(draft.pid), v);
  v.end = end;
  if (v.skip) {
    v.skip = v.skip.filter(m => m <= end);
    if (!v.skip.length) delete v.skip;
  }
  Store.saveProfile();
  toast(`${v.name} ends with ${monthYear(end)}`);
  closeSheet();
  rerender();
}

/** Tick off an expected payment without a bank transaction: book it by hand for month `k` */
function markDone({ p: itemId, v: contractId, m: k }) {
  const item = itemOf(itemId),
    v = contractOf(item, contractId),
    d = dueDate(v, k) > TODAY ? TODAY : dueDate(v, k);
  const t = {
    id: newId('m'),
    d,
    a: contractAmount(item, v, k) || planFor(item.id, k),
    c: item.id,
    k: item.g === 'in' ? 'in' : 'fix',
    p: item.id,
    v: v.id,
    for: k,
    n: v.name,
    s: SOURCE.manual,
  };
  state.tx.push(t);
  Store.putTx(t);
  // Saving rate with a pot: the money is already in the pot, only the transfer to-do counts as done
  if (item.g === 'save' && potFor(item.id)) {
    state.potTx.push({
      id: newId('q'),
      pot: potFor(item.id),
      d,
      a: 0,
      n: `${item.name}, ticked off`,
      k: 'template',
      txId: t.id,
      for: k,
    });
    Store.saveProfile();
  }
  toast(`${v.name} for ${monthName(k)} ticked off`);
  if (draft && draft.type === 'exp') closeSheet();
  rerender();
}

registerActions({
  expopen: b => openExpected(b.dataset.p, b.dataset.v),
});
registerUndoable({
  vmark: b => markDone(b.dataset),
  expassign: b => assignExpected(b.dataset.id),
  vskip: () => setSkipped(true),
  vunskip: () => setSkipped(false),
  vend: () => endContract(),
});
