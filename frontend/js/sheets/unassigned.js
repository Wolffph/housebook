// The list of advances and refunds that still have no category.

import { formatShortDate } from '../core/dates.js';
import { e2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { esc } from '../core/text.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { listRow } from '../ui/components.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { openSplit, saveSplit } from './splitting.js';
import { openBooking, saveBooking } from './transactions.js';

/**
 * An expense counts in its category and the refund reduces it. This list assigns once whatever is still of kind
 * “unassigned”; “Leave the rest” (dismissed 'al:<id>') keeps transactions outside the budget, e.g. refunds for
 * expenses from before the start.
 */
export const unassignedTx = () => state.tx.filter(t => t.k === KIND.unassigned && !state.dismissed[`al:${t.id}`]);
export const unassignedTitle = list => {
  if (list.length === 1) return `Assign one ${list[0].a < 0 ? 'refund' : 'advance'}`;
  return `${list.length} ${list.every(t => t.a < 0) ? 'refunds' : 'advances and refunds'} to assign`;
};
function openUnassigned() {
  const list = unassignedTx().sort((a, b) => b.d.localeCompare(a.d) || String(a.id).localeCompare(String(b.id)));
  if (!list.length) return;
  setDraft({ type: 'unassigned' });
  const row = t =>
    listRow({
      mono: t.n,
      t: esc(t.n),
      s: `${formatShortDate(t.d)}, ${t.a < 0 ? 'Refund' : 'Advance'}`,
      v: `${t.a < 0 ? '+' : ''}${e2(Math.abs(t.a))}`,
      cls: t.a < 0 ? 'plus' : '',
      a: `data-act="alpick" data-id="${t.id}"`,
    });
  showSheet(`${head('No category')}
  <h2 class="statement">${unassignedTitle(list)}</h2>
  <p class="lede">A refund counts towards the category you booked the expense in, and frees up budget there again. If it was for something from before the start, leave it.</p>
  ${list.map(row).join('')}
  <button class="btn wide" style="margin-top:14px" data-act="alkeep">${list.length === 1 ? 'Leave it' : 'Leave the rest'}</button>`);
}
/** Open a transaction from the list; draft.unassigned remembers to return there after saving */
function pickUnassigned(id) {
  const t = state.tx.find(x => x.id === id);
  if (!t) return;
  if (t.of) openSplit(t.of);
  else openBooking(id);
  if (draft) draft.unassigned = true;
}
function keepUnassigned() {
  const list = unassignedTx();
  list.forEach(t => {
    state.dismissed[`al:${t.id}`] = true;
  });
  Store.saveProfile();
  toast(list.length === 1 ? 'Stays without a category' : `${list.length} stay without a category`);
  closeSheet();
  rerender();
}

/** Save the open transaction and go back to the list if it was opened from there */
function saveAndReturn(save) {
  const fromList = draft && draft.unassigned;
  save();
  if (fromList) openUnassigned();
}

registerActions({
  alsheet: () => openUnassigned(),
  alpick: b => pickUnassigned(b.dataset.id),
});
registerUndoable({
  bsave: () => saveAndReturn(saveBooking),
  spsave: () => saveAndReturn(saveSplit),
  alkeep: () => keepUnassigned(),
});
