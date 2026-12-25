// Splitting a transaction across categories, and the split of a salary between two income items.

import { inputAmount, e2, parseAmount } from '../core/numbers.js';
import { state, subcategoryFor } from '../core/state.js';
import { KIND, SOURCE } from '../core/stored.js';
import { esc } from '../core/text.js';
import { active, catName, catOf, itemOf } from '../model/items.js';
import { salarySplit, splitText } from '../model/pending.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { listRow } from '../ui/components.js';
import { ico } from '../ui/icons.js';
import { check, closeSheet, draft, footer, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { restId } from './confirm.js';
import { checkNext } from './sorting.js';
import { bookingHeader } from './transactions.js';

/** Expenses and refunds, also without a category; fully distributed (€0) ones can still be changed */
export const isSplittable = id => {
  const t = state.tx.find(x => x.id === id);
  return t && (!t.k || t.k === KIND.unassigned) && !t.of && !t.from && (t.a !== 0 || partsOf(id).length > 0);
};
/* ---------- split across categories ----------
   Spreads a bank transaction (e.g. cash) or a refund across several categories. The parts point to the transaction
   with “of”. The sheet calculates with positive amounts; draft.sign turns them negative again for refunds. */

export const partsOf = id => state.tx.filter(t => t.of === id);
/** The parts as entered in the sheet; one empty part to start with */
function draftParts(t, parts) {
  if (!parts.length) return [{ a: '', c: '', n: '' }];
  return parts.map(p => ({
    a: inputAmount(Math.abs(p.a)),
    c: p.k === KIND.unassigned ? '' : p.c,
    n: p.n === t.n ? '' : p.n,
  }));
}
const categoryOptions = selected =>
  active()
    .map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`)
    .join('');
export function openSplit(id) {
  const t = state.tx.find(x => x.id === id);
  if (!t) return;
  const parts = partsOf(id),
    whole = t.ta != null ? t.ta : t.a + parts.reduce((s, p) => s + p.a, 0),
    sign = whole < 0 ? -1 : 1,
    total = Math.abs(whole);
  setDraft({
    type: 'split',
    id,
    total,
    sign,
    rest: t.k === KIND.unassigned ? '' : t.c,
    parts: draftParts(t, parts),
  });
  // From confirming: leaving it out leads to the next transaction
  showSheet(`${check ? head('Split', 'Leave it', `data-act="verify" data-id="${check.queue[0] || ''}"`) : head('Split')}
  ${bookingHeader(t.n, total, sign < 0)}
  <p class="sentence">Spread ${sign < 0 ? 'the refund across the categories of the expenses' : 'the amount across categories'}. Whatever is left counts in the category below.</p>
  <div id="splits" style="margin-top:16px">${splitRows()}</div>
  <button class="btn wide" data-act="spadd">Add part</button>
  <div class="sprest"><label><span class="flabel">Rest stays under</span><select class="field" id="sprest">${draft.rest ? '' : '<option value="">Category</option>'}${categoryOptions(draft.rest)}</select></label><b id="sprestv"></b></div>
  ${parts.length ? '<button class="btn danger" data-act="spundo">Remove split</button>' : ''}
  ${footer('<button class="btn primary" id="spsave" data-act="spsave">Save split</button>')}`);
  updateSplit();
}
function splitRows() {
  return draft.parts
    .map(
      (
        x,
        i,
      ) => `<div class="spl"><input class="field" data-sp="a" data-i="${i}" inputmode="decimal" placeholder="Amount" value="${esc(x.a)}" aria-label="Amount, part ${i + 1}">
    <select class="field" data-sp="c" data-i="${i}" aria-label="Category, part ${i + 1}"><option value="">Category</option>${categoryOptions(x.c)}</select>
    <button class="x" data-act="spdel" data-i="${i}" aria-label="Remove part ${i + 1}">${ico('x', 18, 2)}</button>
    <input class="field spn" data-sp="n" data-i="${i}" placeholder="What for, if you like" value="${esc(x.n)}" aria-label="What for, part ${i + 1}"></div>`,
    )
    .join('');
}
function updateSplit() {
  const sum = draft.parts.reduce((s, x) => s + parseAmount(x.a), 0),
    rest = Math.round((draft.total - sum) * 100) / 100;
  const restLabel = document.getElementById('sprestv');
  if (restLabel) {
    restLabel.textContent = e2(rest);
    restLabel.className = rest < 0 ? 'neg' : '';
  }
  const valid =
    draft.parts.length &&
    draft.parts.every(x => parseAmount(x.a) > 0 && x.c) &&
    rest >= 0 &&
    (draft.rest || rest === 0);
  const button = document.getElementById('spsave');
  if (button) button.disabled = !valid;
}
function redrawSplitRows() {
  document.getElementById('splits').innerHTML = splitRows();
  updateSplit();
}
/** The part transactions of t as entered. Their IDs derive from t’s, so saving again overwrites them */
function partTransactions(t) {
  return draft.parts.map((x, i) => {
    const n = x.n.trim() || t.n,
      part = {
        id: `${t.id}-t${i + 1}`.slice(0, 64),
        d: t.d,
        a: draft.sign * parseAmount(x.a),
        c: x.c,
        n,
        s: SOURCE.part,
        of: t.id,
      };
    const sub = subcategoryFor(x.c, n);
    if (sub) part.sub = sub;
    if (t.trip) part.trip = t.trip;
    return part;
  });
}
/** What is left after the parts goes to the chosen category; t.ta keeps the whole amount */
function keepRest(t, parts) {
  const rest = Math.round((draft.total - Math.abs(parts.reduce((s, p) => s + p.a, 0))) * 100) / 100;
  const keepSub = t.c === draft.rest && t.sub && (catOf(draft.rest).subs || []).some(x => x.id === t.sub);
  t.ta = draft.sign * draft.total;
  t.a = rest && draft.sign * rest;
  t.c = draft.rest;
  if (!keepSub) {
    delete t.sub;
    const sub = subcategoryFor(t.c, t.n);
    if (sub) t.sub = sub;
  }
  return rest;
}
export function saveSplit() {
  const t = state.tx.find(x => x.id === draft.id);
  if (!t) return;
  const old = partsOf(t.id);
  state.tx = state.tx.filter(p => p.of !== t.id);
  const parts = partTransactions(t);
  // Delete only parts that are gone: deleting and rewriting the same transaction could overtake each other
  // on the server
  old.filter(p => !parts.some(q => q.id === p.id && q.d === p.d)).forEach(p => Store.delTx(p));
  // Fully distributed and still without a category: the transaction itself (€0) sits with that of the first
  // part
  if (!draft.rest) draft.rest = parts[0].c;
  if (t.k === KIND.unassigned) delete t.k;
  const rest = keepRest(t, parts);
  Store.putTx(t, t.d);
  parts.forEach(p => {
    state.tx.push(p);
    Store.putTx(p);
  });
  toast(`${parts.length === 1 ? 'One part' : `${parts.length} parts`} saved, ${e2(rest)} stays under ${catName(t.c)}`);
  const sorting = check;
  if (!sorting) closeSheet();
  rerender();
  if (sorting) checkNext(sorting);
}
function undoSplit() {
  const t = state.tx.find(x => x.id === draft.id);
  if (!t) return;
  partsOf(t.id).forEach(p => Store.delTx(p));
  state.tx = state.tx.filter(p => p.of !== t.id);
  t.a = draft.sign * draft.total;
  delete t.ta;
  Store.putTx(t, t.d);
  toast('Split removed');
  closeSheet();
  rerender();
}
/* ---------- salary split between two income items ---------- */

/**
 * For a salary transaction that can be split or already is: {item, restItem, parts, total, rest, plannedRest},
 * else null
 */
export function salarySplitState(t) {
  if (!t || t.k !== 'in' || t.of || t.l) return null;
  const parts = partsOf(t.id).filter(q => q.k === 'in'),
    rest = Math.round(parts.reduce((s, q) => s + q.a, 0) * 100) / 100;
  const total = t.ta != null ? t.ta : t.a + rest,
    item = itemOf(t.p),
    planned = salarySplit(t, total, true),
    isPlanned = planned && planned.x === item;
  const restItem = parts.length ? itemOf(parts[0].p) : isPlanned ? planned.y : null;
  if (!item || !restItem) return null;
  return { item, restItem, parts, total, rest, plannedRest: isPlanned ? planned.rest : 0 };
}
export function salarySplitForm(t, split) {
  const { item, restItem, parts, total, rest, plannedRest } = split;
  const entered = parts.length ? rest : plannedRest,
    value = entered ? inputAmount(entered) : '';
  return `<div style="margin-top:12px">${listRow({ t: esc(item.name), v: e2(total - rest) })}${listRow({ t: esc(restItem.name), v: e2(rest) })}</div>
  <label><span class="flabel">Of which ${esc(restItem.name)} in €</span><input class="field" id="split-remainder" inputmode="decimal" value="${esc(value)}" placeholder="0"></label>
  <p class="hint">The rest stays with ${esc(item.name)}. 0 removes the split.${!parts.length && plannedRest ? ` The plan says ${e2(plannedRest)}.` : ''}</p>
  <button class="btn wide" data-act="gsplit" data-id="${t.id}" style="margin-top:12px">Save split</button>
  ${parts.length ? `<button class="btn wide" data-act="gunsplit" data-id="${t.id}">Remove split</button>` : ''}`;
}
/** Change the amount of the rest or remove the split; the part keeps its ID so nothing is created twice */
function saveSalarySplit(id, remove) {
  const t = state.tx.find(x => x.id === id),
    split = salarySplitState(t);
  if (!split) return;
  const { item, restItem, parts, total } = split;
  const entered = (document.getElementById('split-remainder') || {}).value;
  const amount = remove ? 0 : Math.round(parseAmount(entered) * 100) / 100;
  if (amount > total) {
    toast(`At most ${e2(total)}`);
    return;
  }
  const partId = restId(t.id),
    kept = amount > 0.005 && parts.find(q => q.id === partId);
  parts.filter(q => q !== kept).forEach(q => Store.delTx(q));
  state.tx = state.tx.filter(q => !parts.includes(q) || q === kept);
  if (amount > 0.005) {
    const part = kept || {
      id: partId,
      d: t.d,
      n: t.n,
      c: restItem.id,
      k: 'in',
      p: restItem.id,
      s: SOURCE.part,
      of: t.id,
    };
    part.a = amount;
    if (!kept) state.tx.push(part);
    t.a = Math.round((total - amount) * 100) / 100;
    t.ta = total;
    Store.putTx(part, part.d);
  } else {
    t.a = total;
    delete t.ta;
  }
  Store.putTx(t, t.d);
  closeSheet();
  toast(amount > 0.005 ? `Split: ${splitText(t.a, item, amount, restItem)}` : 'Split removed');
  rerender();
}

/** Open the split sheet in place of the current one, keeping the way back to the unassigned list */
function switchToSplit(id) {
  const unassigned = draft && draft.unassigned;
  closeSheet();
  setTimeout(() => {
    openSplit(id);
    if (draft && unassigned) draft.unassigned = true;
  }, 250);
}

registerActions({
  split: b => switchToSplit(b.dataset.id),
  spadd() {
    draft.parts.push({ a: '', c: '', n: '' });
    redrawSplitRows();
  },
  spdel(b) {
    draft.parts.splice(+b.dataset.i, 1);
    redrawSplitRows();
  },
});
registerUndoable({
  spundo: () => undoSplit(),
  gsplit: b => saveSalarySplit(b.dataset.id, false),
  gunsplit: b => saveSalarySplit(b.dataset.id, true),
});
registerInputs({
  sprest(f) {
    draft.rest = f.value;
    updateSplit();
  },
  // Amount, category and note of a part
  split(f) {
    if (!f.dataset.sp) return;
    draft.parts[+f.dataset.i][f.dataset.sp] = f.value;
    updateSplit();
  },
});
