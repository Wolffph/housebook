/**
 * Contracts of items: create and change them, items without a contract, recurring transactions that look like one.
 */
import { addM, CUR, monthKey, monthName, monthYear, ordinal, oneTo, TODAY } from '../core/dates.js';
import { inputAmount, e0, e2, mean, parseAmount } from '../core/numbers.js';
import { newId, state } from '../core/state.js';
import { joinWithAnd, esc } from '../core/text.js';
import { catName, dropBegun, euroAmount, itemOf, planFor, RHYTHM, stageContract } from '../model/items.js';
import { contractHits, matchContracts } from '../model/matching.js';
import { contractOf, keywordKey, restTarget } from '../model/pending.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerChanges, registerUndoable } from '../ui/actions.js';
import { listRow, monthOptions } from '../ui/components.js';
import { ico } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { confirmPending } from './confirm.js';
import { openFixedCosts } from './fixed-costs.js';
import { openPlan, TWO_COLUMNS } from './plan.js';

/* ---------- Contracts of an item ---------- */
export function openContract(itemId, contractId, prefill) {
  const item = itemOf(itemId),
    v = contractOf(item, contractId) || {};
  setDraft({
    type: 'contract',
    pid: itemId,
    vid: contractId || null,
    pending: (prefill && prefill.pending) || null,
    name: v.name || (prefill && prefill.name) || '',
    a: v.a != null ? inputAmount(v.a) : prefill && prefill.a ? inputAmount(prefill.a) : '',
    every: +v.every || 1,
    anchor: v.anchor || (prefill && prefill.anchor) || CUR,
    day: +v.day || (prefill && prefill.day) || 1,
    match: v.match || (prefill && prefill.match) || '',
    occ: !!v.occ,
    end: v.end || '',
    back: (prefill && prefill.back) || null,
    rest: v.rest || '',
    dropped: [],
    newFrom: '',
    newAmount: '',
  });
  renderContract();
}
/** The contract sheet, drawn from the draft */
function renderContract() {
  const item = itemOf(draft.pid),
    inc = item.g === 'in';
  showSheet(`${head(draft.vid ? 'Edit contract' : 'New contract')}
  <p class="lede">Belongs to the item ${esc(item.name)}.</p>
  <label><span class="flabel">Name</span><input class="field" id="vname" value="${esc(draft.name)}" placeholder="e.g. Rent"></label>
  <div class="two"><label><span class="flabel">Amount in €${inc ? ' (optional)' : ''}</span><input class="field" id="va" inputmode="decimal" value="${esc(draft.a)}" placeholder="${inc ? 'as planned' : 'e.g. 45'}"></label>
  <label><span class="flabel">Booked on</span><select class="field" id="vday">${oneTo(31)
    .map(d => `<option value="${d}" ${d === draft.day ? 'selected' : ''}>${ordinal(d)}</option>`)
    .join('')}</select></label></div>
  <span class="flabel">Frequency</span>
  <div class="seg-ctl" role="group" aria-label="Frequency">${[1, 3, 12].map(n => `<button data-act="vevery" data-n="${n}" aria-pressed="${draft.every === n}">${RHYTHM[n]}</button>`).join('')}</div>
  <div class="two" style="${TWO_COLUMNS}"><label><span class="flabel">${draft.every === 1 ? 'From' : 'Next payment in'}</span><select class="field" id="vanchor">${monthOptions(addM(CUR, -12), addM(CUR, 12), draft.anchor)}</select></label>
  <label><span class="flabel">Ends</span><select class="field" id="vend"><option value="">no end date</option>${monthOptions(CUR, addM(CUR, 60), draft.end)}</select></label></div>
  <label><span class="flabel">Recognise by</span><input class="field" id="vmatch" value="${esc(draft.match)}" placeholder="e.g. sportpass, fitnessclub"></label>
  <p class="hint">Keywords from payee or payment reference, separated by commas. Several words without a comma must all occur.</p>
  ${laterField(item)}
  ${inc ? restField(item) : `<label class="check"><input type="checkbox" id="vocc" ${draft.occ ? 'checked' : ''}><span>Occasional, no warning if missing in a month</span></label>`}
  <button class="btn primary" style="margin-top:14px" data-act="vsave">${draft.pending ? 'Create contract and tick off' : 'Save contract'}</button>
  ${draft.vid ? '<button class="btn danger" data-act="vdel">Delete contract</button>' : ''}`);
}
/**
 * “New amount from” (see stageContract): only for the single contract with an amount that runs monthly. Deleting and
 * adding only take effect with “Save contract”.
 */
function laterField(item) {
  const old = contractOf(item, draft.vid);
  if (!old || !(+old.a > 0) || draft.every !== 1 || item.contracts.some(v => v !== old && +v.a > 0)) return '';
  const later = (item.plan.stages || [])
    .filter(s => s.from > draft.anchor && s.a > 0 && !draft.dropped.includes(s.from))
    .sort((a, b) => a.from.localeCompare(b.from));
  const from = addM(draft.anchor > CUR ? draft.anchor : CUR, 1);
  return `${later.length ? `<span class="flabel">Later amounts</span>${later.map(s => `<div class="row"><span class="grow"><span class="t1">from ${monthYear(s.from)}</span></span><span class="amt">${euroAmount(s.a)}</span><button class="x" data-act="vstagedel" data-k="${s.from}" aria-label="Delete amount from ${monthYear(s.from)}">${ico('x', 18, 2)}</button></div>`).join('')}` : ''}
  <div class="two" style="${TWO_COLUMNS}"><label><span class="flabel">New amount from</span><select class="field" id="v-new-from">${monthOptions(from, addM(from, 35), draft.newFrom || from)}</select></label>
  <label><span class="flabel">Amount in €</span><input class="field" id="v-new-amount" inputmode="decimal" placeholder="leave empty" value="${esc(draft.newAmount)}"></label></div>`;
}
/**
 * Split salary: choice of the rest item, only for income. A contract on the rest item with the same keyword would then
 * be redundant: notice with a button to delete it, never silently.
 */
function restField(item) {
  const others = state.items.filter(y => y.g === 'in' && y.id !== item.id);
  if (!others.length) return '';
  const restItem = draft.rest && itemOf(draft.rest),
    key = keywordKey(draft.match),
    duplicate = restItem && key && (restItem.contracts || []).find(w => keywordKey(w.match) === key);
  return `<label><span class="flabel">Split</span><select class="field" id="vrest"><option value="">All to ${esc(item.name)}</option>${others.map(z => `<option value="${z.id}" ${z.id === draft.rest ? 'selected' : ''}>Fixed pay as planned, rest as ${esc(z.name)}</option>`).join('')}</select></label>
  ${restItem ? `<p class="hint">Fixed pay is ${draft.a.trim() ? 'the amount above' : `the plan of ${esc(item.name)} in the payment month; in ${monthName(CUR)} ${e0(planFor(item.id, CUR))}`}. The app books anything above that as ${esc(restItem.name)}. You can change this in the transaction’s window.</p>` : ''}
  ${duplicate ? `<p class="hint warn">The contract “${esc(duplicate.name)}” on ${esc(restItem.name)} recognises the same transfer and is therefore redundant.</p><button class="btn wide" data-act="vrestdel" data-p="${restItem.id}" data-v="${duplicate.id}">Delete “${esc(duplicate.name)}”</button>` : ''}`;
}
/** Keep what is typed in the fields in the draft, before the sheet is redrawn or saved */
function readContract() {
  const field = id => document.getElementById(id);
  draft.name = field('vname').value.trim();
  draft.a = field('va').value;
  draft.day = +field('vday').value;
  draft.anchor = field('vanchor').value;
  draft.end = field('vend').value;
  draft.match = field('vmatch').value.trim();
  if (field('vocc')) draft.occ = field('vocc').checked;
  if (field('vrest')) draft.rest = field('vrest').value;
  if (field('v-new-amount')) {
    draft.newFrom = field('v-new-from').value;
    draft.newAmount = field('v-new-amount').value;
  }
}
function saveContract() {
  readContract();
  const item = itemOf(draft.pid);
  if (!draft.name) {
    toast('Give the contract a name');
    return;
  }
  const a = draft.a.trim() ? parseAmount(draft.a) : null;
  const v = {
    id: draft.vid || newId('v'),
    name: draft.name,
    a,
    day: draft.day,
    every: draft.every,
    anchor: draft.anchor,
    match: draft.match.toLowerCase(),
  };
  if (draft.end) v.end = draft.end;
  if (draft.occ) v.occ = true;
  if (item.g === 'in' && restTarget(item, { rest: draft.rest })) v.rest = draft.rest;
  const old = contractOf(item, draft.vid);
  if (old && old.skip) v.skip = old.skip; // “Not this month” survives editing
  item.contracts = (item.contracts || []).filter(y => y.id !== v.id).concat(v);
  if (a > 0 && (!old || +old.a !== a)) dropBegun(item, v, CUR);
  if (stageContract(item) === v) {
    const next = parseAmount(draft.newAmount),
      removed = draft.dropped.concat(next > 0 ? draft.newFrom : []);
    item.plan.stages = item.plan.stages
      .filter(s => !(s.from > v.anchor && removed.includes(s.from)))
      .concat(next > 0 && draft.newFrom > v.anchor ? { from: draft.newFrom, a: next } : []);
  }
  const pendingId = draft.pending,
    message = `${item.name}: ${v.name}${a ? ` ${e2(a)} ${RHYTHM[v.every]}` : ''}`;
  Store.saveProfile();
  if (pendingId)
    confirmPending(pendingId, { k: item.g === 'in' ? 'in' : 'fix', p: item.id, v: v.id, saveProfile: true });
  else {
    const back = draft.back;
    toast(message);
    (back || closeSheet)();
    rerender();
  }
}
/* ---------- Assigning fixed costs properly: items without a contract, recurring expenses ---------- */
/** Fixed and saving items with a plan but without a contract: the bank sync can’t recognise their payments */
export const itemsWithoutContract = () =>
  state.items.filter(
    x =>
      (x.g === 'fix' || x.g === 'save') &&
      !(x.contracts || []).length &&
      !state.dismissed[`ov:${x.id}`] &&
      (planFor(x.id, CUR) > 0 || planFor(x.id, addM(CUR, 1)) > 0),
  );
export function noContractHint() {
  const items = itemsWithoutContract();
  if (!items.length) return '';
  return listRow({
    t: items.length === 1 ? 'One item without a contract' : `${items.length} items without a contract`,
    s: `${esc(joinWithAnd(items.map(x => x.name)))}. The bank sync doesn’t recognise ${items.length === 1 ? 'the payment' : 'these payments'}`,
    a: 'data-act="without-contract"',
    sym: 'warn',
  });
}
export function openWithoutContract() {
  const items = itemsWithoutContract();
  if (!items.length) {
    closeSheet();
    return;
  }
  setDraft({ type: 'ov' });
  showSheet(`${head('No contract')}
  <h2 class="statement">${items.length === 1 ? 'One item has' : `${items.length} items have`} no contract</h2>
  <p class="lede">Without a contract the bank sync doesn’t recognise these payments; you assign them yourself. With one, it ticks them off. If an item has several payments, add them all: its plan then becomes the sum of the contracts.</p>
  ${items
    .map(
      x => `<h2>${esc(x.name)}</h2><p class="lede">${x.g === 'save' ? 'Saving' : 'Fixed costs'}, planned: ${e0(planFor(x.id, CUR) || planFor(x.id, addM(CUR, 1)))} a month.</p>
  <div class="btn-row"><button class="btn" data-act="contract" data-p="${x.id}">Create contract</button><button class="btn" data-act="skip-contract" data-p="${x.id}">Doesn’t need one</button></div>`,
    )
    .join('')}`);
}
/** Merchant as full name, lower case, without separators: behind “PayPal” or “Amazon” are many different payments */
const fullMerchant = n => (n || '').toLowerCase().replace(/[,|]/g, ' ').replace(/\s+/g, ' ').trim();
/**
 * Recurring variable expenses: same merchant once in each of three consecutive months, amounts at most 5 % apart, not
 * recognised by any contract and not dismissed. Checks the three months up to today, otherwise up to the previous one.
 */
export function recurring() {
  const byMerchant = new Map();
  state.tx
    .filter(t => !t.k && !t.from && !t.of && t.a > 0 && t.d <= TODAY)
    .forEach(t => {
      const m = fullMerchant(t.n);
      if (m) (byMerchant.get(m) || byMerchant.set(m, []).get(m)).push(t);
    });
  const covered = n => state.items.some(x => (x.contracts || []).some(v => v.match && contractHits(v.match, n)));
  const found = [];
  byMerchant.forEach((list, m) => {
    if (state.dismissed[`wk:${m}`]) return;
    for (const end of [CUR, addM(CUR, -1)]) {
      const months = [addM(end, -2), addM(end, -1), end],
        perMonth = months.map(k => list.filter(t => monthKey(t.d) === k));
      if (!perMonth.every(x => x.length === 1)) continue;
      const amounts = perMonth.map(x => x[0].a),
        last = perMonth[2][0];
      if (Math.max(...amounts) - Math.min(...amounts) > Math.min(...amounts) * 0.05 + 0.005 || covered(last.n)) break;
      found.push({
        m,
        name: last.n,
        a: last.a,
        avg: mean(amounts),
        cat: last.c,
        ks: months,
        day: +last.d.slice(8, 10),
        bookedThisMonth: list.some(t => monthKey(t.d) === CUR),
      });
      break;
    }
  });
  return found.sort((a, b) => b.avg - a.avg);
}
function openRecurring(m) {
  const recurrence = recurring().find(x => x.m === m);
  if (!recurrence) return;
  setDraft({ type: 'wk', m });
  showSheet(`${head('Comes every month')}
  <h2 class="statement">${esc(recurrence.name)} comes every month, about ${e0(recurrence.avg)}</h2>
  <p class="lede">Booked in ${joinWithAnd(recurrence.ks.map(monthName))}, each time under ${esc(catName(recurrence.cat))}. As a contract, the payment belongs to an item, and the bank sync ticks it off from now on. Earlier transactions stay under ${esc(catName(recurrence.cat))}.</p>
  <span class="flabel">Which item is it for?</span>
  <div class="cat-grid" style="margin-top:0" role="group" aria-label="Item">${state.items
    .filter(x => x.g === 'fix' || x.g === 'save')
    .map(
      x =>
        `<button class="chip" data-act="wkpost" data-p="${x.id}" data-m="${esc(recurrence.m)}">${esc(x.name)}</button>`,
    )
    .join('')}</div>
  <p class="hint">The contract then opens for checking. If the item had no contract with an amount yet, its plan then becomes the sum of the contracts. You change the budget of ${esc(catName(recurrence.cat))} under Month.</p>
  <button class="btn wide" data-act="wkno" data-m="${esc(recurrence.m)}" style="margin-top:8px">Not a contract, stop asking</button>`);
}
/**
 * Contract with prefilled values; if the current month is already booked as variable spending, the contract only
 * applies from the next month
 */
function recurringContract(itemId, m) {
  const recurrence = recurring().find(x => x.m === m);
  if (!recurrence) return;
  openContract(itemId, null, {
    name: recurrence.name,
    a: recurrence.a,
    day: recurrence.day,
    match: recurrence.m,
    anchor: recurrence.bookedThisMonth ? addM(CUR, 1) : CUR,
  });
}
/* ---------- Expected payments ---------- */
/**
 * Month a contract ends with on “No longer coming”: the previous month, otherwise the latest month that already has a
 * payment (paid this month or already for a later one). So no payment is left dangling.
 */
export function contractEndMonth(x, v) {
  const ms = [
    ...matchContracts(
      x,
      state.tx.filter(t => !t.of),
      state.pending,
    ).values(),
  ]
    .filter(e => e.v === v && e.m >= CUR)
    .map(e => e.m)
    .sort();
  return ms.length ? ms[ms.length - 1] : addM(CUR, -1);
}

/** Open a contract and remember which sheet to return to */
function openContractFromSheet(itemId, contractId) {
  const month = draft && draft.k;
  const back =
    draft &&
    { plan: () => openPlan(itemId), fixedCosts: () => openFixedCosts(month), ov: openWithoutContract }[draft.type];
  setDraft(null);
  openContract(itemId, contractId, { back });
}
function deleteContract() {
  const item = itemOf(draft.pid),
    v = contractOf(item, draft.vid);
  item.contracts = item.contracts.filter(y => y.id !== draft.vid);
  Store.saveProfile();
  toast(`${v.name} deleted`);
  (draft.back || closeSheet)();
  rerender();
}
/** The redundant contract on the rest item of a split salary */
function deleteRestContract(button) {
  readContract();
  const restItem = itemOf(button.dataset.p),
    v = contractOf(restItem, button.dataset.v);
  if (!v) return;
  restItem.contracts = restItem.contracts.filter(y => y !== v);
  Store.saveProfile();
  toast(`${v.name} at ${restItem.name} deleted`);
  renderContract();
}

registerActions({
  contract: b => openContractFromSheet(b.dataset.p, b.dataset.v || null),
  'without-contract': () => openWithoutContract(),
  wkopen: b => openRecurring(b.dataset.m),
  wkpost: b => recurringContract(b.dataset.p, b.dataset.m),
  vevery(b) {
    readContract();
    draft.every = +b.dataset.n;
    renderContract();
  },
  vstagedel(b) {
    readContract();
    draft.dropped.push(b.dataset.k);
    renderContract();
  },
});
registerUndoable({
  'skip-contract'(b) {
    const item = itemOf(b.dataset.p);
    state.dismissed[`ov:${item.id}`] = true;
    Store.saveProfile();
    toast(`${item.name} needs no contract`);
    openWithoutContract();
    rerender();
  },
  wkno(b) {
    const recurrence = recurring().find(x => x.m === b.dataset.m);
    state.dismissed[`wk:${b.dataset.m}`] = true;
    Store.saveProfile();
    toast(`${recurrence ? recurrence.name : 'Merchant'}: not a contract`);
    closeSheet();
    rerender();
  },
  vsave: () => saveContract(),
  vdel: () => deleteContract(),
  vrestdel: b => deleteRestContract(b),
});
registerChanges({
  // Splitting a salary: redraw the notes on the rest
  vrest() {
    readContract();
    renderContract();
  },
});
