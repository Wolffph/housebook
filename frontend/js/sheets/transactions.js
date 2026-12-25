/** Sheets of a booked transaction: edit name, category, trip or split, move it to a fixed item, delete it */
import { dLong, monthKey } from '../core/dates.js';
import { e0, e2 } from '../core/numbers.js';
import { newId, state, subcategoryFor } from '../core/state.js';
import { KIND, SOURCE } from '../core/stored.js';
import { esc } from '../core/text.js';
import { ANOM, ANOM_LABEL } from '../model/anomalies.js';
import { active, adoptPlanChange, assignMonth, catName, catOf, isCat, itemOf, tripName } from '../model/items.js';
import { merchantOf, transactionContract } from '../model/matching.js';
import { contractOf } from '../model/pending.js';
import { potFor, potOf } from '../model/pots.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { categoryChip, listRow, chipGroup } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { closeSheet, draft, footer, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { merchantLink } from './merchants.js';
import { openTxInfo } from './sorting.js';
import { openSplit, partsOf, isSplittable } from './splitting.js';
import { tripChips } from './trips.js';

/** Tap a transaction: amount and date are fixed; name, category, trip and split can be changed */
export function openBooking(id) {
  const t = state.tx.find(x => x.id === id);
  if (!t) return;
  const assigned = rePostable(t) && t.p ? t.p : null;
  setDraft({
    type: 'booking',
    id,
    note: t.n,
    cat: t.k === KIND.unassigned || assigned ? null : t.c,
    sub: t.sub || '',
    item: assigned,
    trip: t.trip || null,
  });
  openBankEdit(t, ANOM.get(id));
}
/**
 * Can it be turned into a fixed cost or saving instalment (and back)? Only expenses without a split, variable or
 * already on a fixed or saving item.
 */
export const rePostable = t =>
  t.a > 0 &&
  !t.of &&
  !t.from &&
  !partsOf(t.id).length &&
  (!t.k ||
    t.k === KIND.unassigned ||
    ((t.k === 'fix' || t.k === KIND.transfer) && !!t.p && !!itemOf(t.p) && itemOf(t.p).g !== 'in'));
/** Detach from an item, including the transfer into the pot; true if the pot movements changed */
function dropItem(t) {
  ['k', 'p', 'v', 'pot', 'for'].forEach(f => delete t[f]);
  const n = state.potTx.length;
  state.potTx = state.potTx.filter(q => q.txId !== t.id);
  return state.potTx.length !== n;
}
/**
 * Assign a transaction to a fixed or saving item, like a confirmed suggestion (confirmPending); saving items with a
 * pot move money. Contract: the chosen one (contractId), otherwise as in the calculation (only one, or with a matching
 * amount), so a payment counts in its contract’s month; forMonth fixes the month on the transaction. Saves the
 * transaction and, if needed, the profile; returns the notice text.
 */
export function toItem(t, item, contractId, forMonth) {
  const pot = item.g === 'save' && potFor(item.id);
  let moved = dropItem(t),
    done = false;
  delete t.sub;
  delete t.trip;
  Object.assign(t, { c: item.id, k: pot ? KIND.transfer : 'fix', p: item.id });
  if (forMonth) t.for = forMonth;
  const v = contractOf(item, contractId) || transactionContract(t);
  if (v) t.v = v.id;
  if (pot) {
    t.pot = pot;
    const m = v ? assignMonth(t, v) : monthKey(t.d);
    // Already moved for pot and month (to-do or standing order): no second movement
    done = state.potTx.some(q => q.k === 'template' && q.pot === pot && (q.for || monthKey(q.d)) === m);
    if (!done) {
      state.potTx.push({ id: newId('q'), pot, d: t.d, a: t.a, n: item.name, k: 'template', txId: t.id, for: m });
      moved = true;
    }
  }
  if (moved) Store.saveProfile();
  Store.putTx(t, t.d);
  return pot
    ? done
      ? `Counts towards ${item.name}, already moved to ${potOf(pot).name}`
      : `${e0(t.a)} moved to ${potOf(pot).name}`
    : `Now counts towards ${item.name}`;
}
/** Name and amount large, as when confirming; incoming payments with + in money colour */
export const bookingHeader = (name, a, inc) =>
  `<div class="ledger"><span>${esc(name)}</span><span class="headline${inc ? ' plus' : ''}">${inc ? '+' : ''}${e2(Math.abs(a))}</span></div>`;
export const origin = t =>
  t.s === SOURCE.manual ? 'entered by hand' : t.s === 'applepay' ? 'via Apple Pay' : 'via bank sync';
/** Hint on a transaction (anomalies): fine, or with a new amount adjust the plan */
const anomBlock = anomaly =>
  anomaly
    ? `<div class="anom"><strong>${ANOM_LABEL[anomaly.type]}</strong><p>${anomaly.text}</p>
  <div class="btn-row">${anomaly.type === 'plan' ? `<button class="btn" data-act="planadopt" data-id="${draft.id}">Adjust plan</button>` : ''}<button class="btn" data-act="anomok" data-id="${draft.id}">It’s fine</button></div></div>`
    : '';
/** Rare actions on a transaction as rows: merchant, rule, delete */
function bookingLines(t, act) {
  const m = merchantOf(t.n);
  return `${m && !t.k && t.a > 0 ? listRow({ t: `Always like this for ${esc(m)}`, s: 'Rule for future transactions', a: `data-act="rule" data-m="${esc(m)}"` }) : ''}
  ${merchantLink(t)}
  <button class="btn danger" data-act="${act}" data-id="${t.id}">Delete transaction</button>`;
}
/**
 * Edit a bank transaction: amount and date come from the bank; name, category, trip and split can be changed. The
 * common thing (category) is at the top, Save stays at the bottom, rare actions below. No keyboard.
 */
function openBankEdit(t, anomaly) {
  const fix = state.items.filter(x => x.g === 'fix' || x.g === 'save');
  showSheet(`${head('Transaction')}
  ${anomBlock(anomaly)}
  ${bookingHeader(draft.note || t.n, t.a, t.a < 0)}
  <p class="sentence">${dLong(t.d)}, ${origin(t)}${t.ta != null ? `, split from ${e2(Math.abs(t.ta))}` : ''}${t.a < 0 ? ', a refund' : ''}.</p>
  ${chipGroup(
    'Category',
    active()
      .map(c => categoryChip(c, 'bcat'))
      .join(''),
  )}
  <div id="bsubw"></div>
  <p class="hint" id="hint"></p>
  <label><span class="flabel">Name</span><input class="field" id="note" value="${esc(draft.note)}" autocomplete="off"></label>
  <div id="btripw">
  <span class="flabel">Trip</span>
  <div class="dates" style="margin-top:0" role="group" aria-label="Trip" id="tripchips">${tripChips()}</div>
  <input class="field" id="tripnew" placeholder="New trip, e.g. Austria cabin" autocomplete="off" style="margin-top:8px" aria-label="New trip">
  </div>
  ${
    rePostable(t) && fix.length
      ? `<span class="flabel">Part of fixed costs or saving?</span>
  ${chipGroup('Fixed cost or saving instalment', fix.map(x => `<button class="chip" data-act="bpost" data-p="${x.id}">${esc(x.name)}</button>`).join(''), 'margin-top:0')}`
      : ''
  }
  <div style="margin-top:16px">${isSplittable(draft.id) ? listRow({ t: partsOf(draft.id).length ? 'Change split' : 'Split across categories', a: `data-act="split" data-id="${draft.id}"` }) : ''}
  ${bookingLines(t, 'bdelete')}</div>
  ${footer('<button class="btn primary" id="save" data-act="bsave">Save</button>')}`);
  updateBooking();
}
function updateBooking() {
  sheetEl.querySelectorAll('[data-act="bcat"]').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === draft.cat));
  sheetEl
    .querySelectorAll('[data-act="bpost"]')
    .forEach(b => b.setAttribute('aria-pressed', b.dataset.p === draft.item));
  const tripBlock = document.getElementById('btripw');
  if (tripBlock) tripBlock.style.display = draft.item ? 'none' : '';
  // Subcategory by hand; preset by keyword, “None” leaves it out
  const subs = (!draft.item && draft.cat && isCat(draft.cat) && catOf(draft.cat).subs) || [],
    subBox = document.getElementById('bsubw');
  if (draft.sub && !subs.some(x => x.id === draft.sub)) draft.sub = '';
  if (subBox)
    subBox.innerHTML = subs.length
      ? `<span class="flabel">Subcategory</span>${chipGroup('Subcategory', `<button class="chip" data-act="bsub" data-s="" aria-pressed="${!draft.sub}">None</button>${subs.map(x => `<button class="chip" data-act="bsub" data-s="${x.id}" aria-pressed="${draft.sub === x.id}">${esc(x.name)}</button>`).join('')}`, 'margin-top:0')}`
      : '';
  const x = draft.item && itemOf(draft.item),
    pot = x && x.g === 'save' && potFor(x.id);
  document.getElementById('hint').textContent = x
    ? `${
        pot
          ? `${x.name} goes to ${potOf(pot).name}, not into the budget.`
          : `Counts towards ${x.g === 'save' ? 'saving' : 'fixed costs'} as ${x.name}, not towards the budget.`
      } With a contract on the item, the bank sync will recognise such payments in future.`
    : draft.trip
      ? `Counts towards the trip “${tripName(draft.trip)}” and still towards your monthly budget.`
      : '';
  document.getElementById('save').disabled = !(draft.cat || draft.item);
}
/** The new trip typed into the sheet, if any, becomes the draft’s trip */
function addTypedTrip() {
  const typed = (document.getElementById('tripnew') || {}).value || '';
  if (!typed.trim()) return;
  const trip = { id: newId('r'), name: typed.trim().slice(0, 60) };
  state.trips.push(trip);
  draft.trip = trip.id;
  Store.saveProfile();
}
function finishSaving(message) {
  toast(message);
  closeSheet();
  rerender();
}
/** Only the name changed: kind and pot movement stay */
function saveName(t) {
  t.n = draft.note.trim() || t.n;
  Store.putTx(t, t.d);
  finishSaving('Change saved');
}
/** Keep the transaction in its category: split parts follow its trip */
function saveCategory(t) {
  t.c = draft.cat;
  t.n = draft.note.trim() || catName(draft.cat);
  // A choice by hand wins, otherwise by keyword as before (also after renaming)
  const subs = catOf(t.c).subs || [];
  if (draft.subMan) {
    if (draft.sub && subs.some(x => x.id === draft.sub)) t.sub = draft.sub;
    else delete t.sub;
  } else {
    if (t.sub && !subs.some(x => x.id === t.sub)) delete t.sub;
    const sub = subcategoryFor(t.c, t.n);
    if (sub) t.sub = sub;
  }
  [t, ...partsOf(t.id).filter(x => x.k !== KIND.unassigned)].forEach(x => {
    if (draft.trip) x.trip = draft.trip;
    else delete x.trip;
    Store.putTx(x, x.d);
  });
  finishSaving(draft.trip ? `Saved, counts towards the trip “${tripName(draft.trip)}”` : 'Change saved');
}
export function saveBooking() {
  const t = state.tx.find(x => x.id === draft.id);
  if (!t) return;
  addTypedTrip();
  if (draft.item) {
    const item = itemOf(draft.item);
    // Item unchanged (e.g. a ticked-off saving instalment): only take the name
    if (t.p === item.id) {
      saveName(t);
      return;
    }
    t.n = draft.note.trim() || t.n;
    finishSaving(toItem(t, item));
    return;
  }
  // Category chosen: detach from the item. Other transactions with a kind (income, loan, transfer) keep it
  if (rePostable(t) && isCat(draft.cat)) {
    if (dropItem(t)) Store.saveProfile();
  } else if (t.k === KIND.unassigned) delete t.k;
  if (t.k && !isCat(draft.cat)) saveName(t);
  else saveCategory(t);
}

/** With its split parts and its pot booking */
function deleteTransaction(id) {
  const removed = state.tx.filter(t => t.id === id || t.of === id),
    hadPot = state.potTx.some(p => p.txId === id);
  state.tx = state.tx.filter(t => !removed.includes(t));
  state.potTx = state.potTx.filter(p => p.txId !== id);
  removed.forEach(t => Store.delTx(t));
  if (hadPot) Store.saveProfile();
  closeSheet();
  toast('Transaction deleted');
  rerender();
}

/** Edit a transaction: a split part opens the split of the whole */
function editTransaction(id) {
  const t = state.tx.find(x => x.id === id);
  if (t && t.of) openSplit(t.of);
  else openBooking(id);
}
/** A transaction tapped in a list: the sheet that fits it */
function openTransaction(id) {
  const t = state.tx.find(x => x.id === id),
    whole = t && t.of && state.tx.find(x => x.id === t.of);
  if (whole && whole.k === 'in') openTxInfo(whole.id);
  else if (t && (t.k === KIND.unassigned || rePostable(t)) && !t.of) openBooking(id);
  else if (t && t.of) openSplit(t.of);
  else openTxInfo(id);
}

registerActions({
  bcat(b) {
    if (draft.cat !== b.dataset.c) {
      draft.cat = b.dataset.c;
      draft.sub = subcategoryFor(draft.cat, (document.getElementById('note') || {}).value || '') || '';
      draft.subMan = false;
    }
    draft.item = null;
    updateBooking();
  },
  bsub(b) {
    draft.sub = b.dataset.s;
    draft.subMan = true;
    updateBooking();
  },
  bpost(b) {
    draft.item = b.dataset.p;
    draft.cat = null;
    updateBooking();
  },
  btrip(b) {
    draft.trip = b.dataset.t || null;
    const field = document.getElementById('tripnew');
    if (field) field.value = '';
    document.getElementById('tripchips').innerHTML = tripChips();
    updateBooking();
  },
  edit: b => editTransaction(b.dataset.id),
  txk: b => openTransaction(b.dataset.id),
  planadopt(b) {
    const anomaly = ANOM.get(b.dataset.id);
    if (!anomaly || anomaly.type !== 'plan') return;
    toast(adoptPlanChange(anomaly));
    Store.saveProfile();
    closeSheet();
    rerender();
  },
});
registerUndoable({
  bdelete: () => deleteTransaction(draft.id),
  txkdel: b => deleteTransaction(b.dataset.id),
  anomok(b) {
    state.anomOk[b.dataset.id] = true;
    Store.saveProfile();
    closeSheet();
    toast('Notice hidden');
    rerender();
  },
});
registerInputs({
  note(f) {
    draft.note = f.value;
  },
});
