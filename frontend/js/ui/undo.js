/** Undo: the state is remembered before the action, undoing replays the difference. */
import { setPots, state } from '../core/state.js';
import { decodeProfile } from '../core/stored.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions } from './actions.js';
import { closeSheet } from './sheet.js';
import { lastMessage, setUndoAction, toast, undoAction } from './toast.js';

export const snapshot = () => ({
  tx: JSON.stringify(state.tx),
  pending: JSON.stringify(state.pending),
  prof: JSON.stringify(Store.profile()),
});
/** Offers to undo what has changed since `before` (a snapshot()) */
export function offerUndo(before) {
  const after = snapshot();
  if (after.tx === before.tx && after.pending === before.pending && after.prof === before.prof) return;
  toast(lastMessage || 'Saved', () => restore(before, after));
}
/** Takes over an earlier, decoded profile into the state */
function applyProfile(profile) {
  Object.assign(state, {
    cats: profile.cats,
    plans: profile.plans,
    items: profile.items,
    loans: profile.loans || [],
    networth: profile.networth,
    potTx: profile.potTx || [],
    rules: profile.rules || {},
    actual: profile.actual || {},
    reserve: profile.reserve ?? 5000,
    dismissed: profile.dismissed || {},
    subscriptionFlags: profile.subscriptionFlags || {},
    anomOk: profile.anomOk || {},
    reviews: profile.reviews || {},
    upcoming: profile.upcoming || [],
    bank: profile.bank || {},
    trips: profile.trips || state.trips || [],
    setup: profile.setup ?? state.setup,
  });
  setPots(profile.pots);
}
/** Back to the snapshot `before`, sending the server the difference to `after` */
function restore(before, after) {
  const oldTx = JSON.parse(before.tx);
  const oldPending = JSON.parse(before.pending);
  const oldById = new Map(oldTx.map(t => [t.id, t]));
  const currentById = new Map(state.tx.map(t => [t.id, t]));
  const unconfirmed = new Set();
  // Suggestions confirmed by the action become open again
  oldPending
    .filter(p => !state.pending.some(x => x.id === p.id))
    .forEach(p => {
      const t = currentById.get(p.id);
      if (t) {
        Store.unconfirm(p, t);
        unconfirmed.add(p.id);
      }
    });
  currentById.forEach((t, id) => {
    if (!oldById.has(id) && !unconfirmed.has(id)) Store.delTx(t);
  });
  oldById.forEach((t, id) => {
    if (unconfirmed.has(id)) return;
    const current = currentById.get(id);
    if (!current) Store.putTx(t);
    else if (JSON.stringify(current) !== JSON.stringify(t)) Store.putTx(t, current.d);
  });
  state.tx = oldTx;
  state.pending = oldPending;
  if (before.prof !== after.prof) {
    applyProfile(decodeProfile(JSON.parse(before.prof)));
    Store.saveProfile();
  }
  closeSheet();
  rerender();
  toast('Undone');
}

registerActions({
  undo() {
    const action = undoAction;
    setUndoAction(null);
    if (action) action();
  },
});
