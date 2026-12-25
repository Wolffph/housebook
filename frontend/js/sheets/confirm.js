/**
 * Turns suggestions from the bank into transactions: the single confirmation, the savings instalments confirmed
 * automatically and the “safe” ones confirmed with one tap.
 */
import { monthKey } from '../core/dates.js';
import { e0, e2 } from '../core/numbers.js';
import { newId, state, subcategoryFor } from '../core/state.js';
import { KIND, LOAN_ITEM, ORIGIN, SOURCE } from '../core/stored.js';
import { assignMonth, catName, itemOf } from '../model/items.js';
import { loanOf } from '../model/loans.js';
import { merchantOf } from '../model/matching.js';
import {
  contractOf,
  manualTwin,
  pendingCategory,
  pendingKind,
  salarySplit,
  savingsDone,
  savingsPlan,
  splitText,
} from '../model/pending.js';
import { potFor, potOf } from '../model/pots.js';
import { upcomingForPending, upcomingLabel } from '../model/upcoming.js';
import { rerender } from '../router.js';
import { reopenOnUndo, checkNext, openChooser } from './sorting.js';
import { Store } from '../sync/store.js';
import { check, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/** The notice about instalments confirmed automatically, waiting to be shown by unlockUI */
export let autoMessage = '';
export const setAutoMessage = value => (autoMessage = value);
/**
 * If a saving instalment arrives with the planned amount, the app books it into the pot without asking. Differences
 * stay as suggestions. Returns how many were confirmed.
 */
export function autoSavings() {
  const ok = state.pending.filter(p => {
    if (pendingKind(p) !== 'save') return false;
    const saving = savingsPlan(p);
    return saving && saving.same && !savingsDone(p, saving);
  });
  ok.forEach(p => confirmPending(p.id, { quiet: true }));
  // Show the notice only after unlocking (unlockUI), otherwise it sits behind the lock screen
  if (ok.length)
    autoMessage =
      ok.length === 1
        ? `${e0(ok[0].a)} moved automatically to ${potOf(potFor(ok[0].p)).name}`
        : `${ok.length} savings instalments moved automatically`;
  return ok.length;
}
/** Id of the part booked to the rest item when a salary is split */
export const restId = id => `${id.slice(0, 62)}-r`;

/*
 * One builder per kind of suggestion. Each gets the suggestion, the transaction fields taken over from it (base) and
 * what overrides the suggestion, and returns {t, message, part?} – or opens the chooser and returns null.
 */

/** A variable expense or a refund in a category */
function categoryBooking(p, base, kind, overrides) {
  const c = overrides.c || pendingCategory(p);
  if (!c) {
    openChooser(p, 'cat');
    return null;
  }
  const t = { ...base, c, a: kind === KIND.credit ? -p.a : p.a };
  const sub = subcategoryFor(c, p.n) || (c === p.c && p.sub);
  if (sub) t.sub = sub;
  const message =
    kind === KIND.credit ? `${e2(p.a)} as a refund under ${catName(c)}` : `${e2(p.a)} booked under ${catName(c)}`;
  return { t, message };
}
/**
 * A payment on a fixed, saving or income item. Salary with rest option: fixed pay to the contract’s item, the rest as
 * a part (of) to the rest item. A saving item with a pot moves the money there.
 */
function itemBooking(p, base, kind, overrides) {
  let item = itemOf(overrides.p || p.p),
    contractId = overrides.v || (overrides.p ? '' : p.v);
  if (!item) {
    openChooser(p, kind === 'in' ? 'in' : 'fix');
    return null;
  }
  const salary =
    item.g === 'in' && salarySplit({ ...p, p: item.id, v: contractId }, p.a, !!(overrides.p || overrides.v));
  if (salary) {
    item = salary.x;
    contractId = salary.v ? salary.v.id : '';
  }
  const t = { ...base, c: item.id, k: item.g === 'in' ? 'in' : 'fix', p: item.id };
  if (contractId) t.v = contractId;
  let part = null;
  if (salary && salary.rest) {
    t.a = salary.fix;
    t.ta = p.a;
    const restItem = salary.y.id;
    part = {
      id: restId(p.id),
      d: p.d,
      a: salary.rest,
      n: base.n,
      c: restItem,
      k: 'in',
      p: restItem,
      s: SOURCE.part,
      of: p.id,
    };
  }
  const pot = item.g === 'save' && potFor(item.id);
  const contract = contractOf(item, contractId);
  if (pot) {
    t.k = KIND.transfer;
    t.pot = pot;
    state.potTx.push({
      id: newId('q'),
      pot,
      d: p.d,
      a: p.a,
      n: item.name,
      k: 'template',
      txId: p.id,
      for: contract ? assignMonth(t, contract) : monthKey(p.d),
    });
    return { t, part, message: `${e0(p.a)} moved to ${potOf(pot).name}` };
  }
  const message = part
    ? `${salary.v.name} ticked off: ${splitText(salary.fix, item, salary.rest, salary.y)}`
    : `${item.name}${contract ? `, ${contract.name}` : ''} ticked off`;
  return { t, part, message };
}
function loanBooking(p, base, overrides) {
  const t = { ...base, c: LOAN_ITEM, k: 'fix', p: LOAN_ITEM, l: overrides.l || p.l };
  return { t, message: `Instalment: ${(loanOf(t.l) || { name: '' }).name} ticked off` };
}
/** A transfer between a pot and the current account, with its pot movement */
function potBooking(p, base, overrides) {
  const { pot } = overrides;
  if (!pot) {
    openChooser(p, 'pot');
    return null;
  }
  const t = { ...base, c: KIND.transfer, k: KIND.transfer, pot, dir: p.dir };
  state.potTx.push({
    id: newId('q'),
    pot,
    d: p.d,
    a: p.dir === 'in' ? -p.a : p.a,
    n: base.n,
    k: 'transfer',
    giro: true,
    txId: p.id,
  });
  const message =
    p.dir === 'in'
      ? `${e0(p.a)} from ${potOf(pot).name} to your current account`
      : `${e0(p.a)} moved to ${potOf(pot).name}`;
  return { t, message };
}
function bookingFor(p, base, kind, overrides) {
  switch (kind) {
    case KIND.refund:
      openChooser(p, 'cat');
      return null;
    case 'var':
    case KIND.credit:
      return categoryBooking(p, base, kind, overrides);
    case 'fix':
    case 'in':
    case 'save':
      return itemBooking(p, base, kind, overrides);
    case KIND.loan:
      return loanBooking(p, base, overrides);
    case 'pot':
      return potBooking(p, base, overrides);
    // A refund that is split right away: without a category until then; if you cancel, Account reminds you
    case KIND.unassigned:
      return {
        t: { ...base, c: KIND.unassigned, k: KIND.unassigned, a: -p.a },
        message: `${e2(p.a)} booked as a refund`,
      };
    case KIND.ignored:
      return { t: { ...base, c: KIND.ignored, k: KIND.ignored }, message: `${p.n} ignored` };
  }
}
/** Store the transaction, and the salary part once the confirmation has arrived */
function storeConfirmed(p, t, part) {
  state.pending = state.pending.filter(x => x.id !== p.id);
  state.tx.push(t);
  // Write the part only once the confirmation has arrived; otherwise it would be on the server without the salary
  // transaction. Undone in the meantime (part no longer in state.tx): don’t write it
  const sent = Store.confirm(p, t);
  if (part) {
    state.tx.push(part);
    Promise.resolve(sent).then(ok => {
      if (ok && state.tx.includes(part)) Store.putTx(part);
    });
  }
}
/** Turn a suggestion into a transaction; overrides sets kind, category, pot or item; quiet: no notice, no redraw */
export function confirmPending(id, overrides = {}) {
  const p = state.pending.find(x => x.id === id);
  if (!p) return;
  const kind = overrides.k || pendingKind(p);
  // Name changed while sorting (check.name): it goes into the transaction, the link to the bank (ref) stays
  const name = (check && check.id === id && kind !== KIND.ignored && (check.name || '').trim()) || p.n;
  const base = { id: p.id, d: p.d, a: p.a, n: name, s: 'bank', ref: p.ref, src: p.src },
    upcoming = upcomingForPending(p.id);
  const booking = bookingFor(p, base, kind, overrides);
  if (!booking) return;
  const { t, part } = booking;
  let { message } = booking;
  storeConfirmed(p, t, part);
  // Confirmed as an expense: the matching upcoming expense is done
  const settlesUpcoming = upcoming && !t.k && t.a > 0;
  if (settlesUpcoming) {
    state.upcoming = state.upcoming.filter(v => v.id !== upcoming.id);
    message += `, upcoming expense ${upcomingLabel(upcoming)} done`;
  }
  if (t.k === KIND.transfer || overrides.saveProfile || settlesUpcoming) Store.saveProfile();
  if (overrides.quiet) return;
  // The sheet stays open after confirming and shows the next transaction
  const sorting = check;
  if (!sorting) closeSheet();
  toast(message);
  rerender();
  if (sorting) {
    checkNext(sorting);
    reopenOnUndo(sorting.id);
  }
}
/**
 * Safe suggestions: recognised by a rule, as last time or from the contract, and without an open question (category,
 * pot, already recorded by hand, saving instalment with a different amount). One tap confirms them; AI suggestions
 * don’t qualify.
 */
const SAFE_SRC = new Set([ORIGIN.rule, ORIGIN.history, ORIGIN.contract]);
export function safePending() {
  return state.pending.filter(p => {
    if (!SAFE_SRC.has(p.src) || manualTwin(p)) return false;
    switch (pendingKind(p)) {
      // Category only from an upcoming expense (without a rule, unlike the suggestion): check first
      case 'var':
      case KIND.credit: {
        const upcoming = pendingKind(p) === 'var' && upcomingForPending(p.id);
        return !!pendingCategory(p) && !(upcoming && !state.rules[merchantOf(p.n)] && upcoming.c !== p.c);
      }
      // Payment on an orphaned (deleted) contract: only safe if a contract with rest option takes it over
      case 'fix':
      case 'in': {
        const x = itemOf(p.p);
        return !!x && (pendingKind(p) !== 'in' || !p.v || !!contractOf(x, p.v) || !!salarySplit(p));
      }
      case 'save': {
        const saving = savingsPlan(p);
        return !!itemOf(p.p) && (!saving || (saving.same && !savingsDone(p, saving)));
      }
      case KIND.loan:
        return true;
      default:
        return false;
    }
  });
}
export const safeLabel = n => `${n} ${n === 1 ? 'safe suggestion' : 'safe suggestions'}: confirm`;
