/** Saving: every change goes straight into the outbox queue on the device (sync.js) and is sent from there. */
import { SCHEMA } from '../core/migrations.js';
import { appMode, loadedProfile, POTS, state } from '../core/state.js';
import { encodeProfile } from '../core/stored.js';
import { Sync } from './sync.js';

/** In demo mode nothing is saved */
export const Store = {
  /** The profile of the current state in the stored format */
  profile() {
    return encodeProfile({
      ...loadedProfile,
      schema: SCHEMA,
      cats: state.cats,
      plans: state.plans,
      items: state.items,
      loans: state.loans,
      pots: POTS,
      potTx: state.potTx,
      rules: state.rules,
      actual: state.actual,
      networth: state.networth,
      reserve: state.reserve,
      dismissed: state.dismissed,
      subscriptionFlags: state.subscriptionFlags,
      anomOk: state.anomOk,
      reviews: state.reviews,
      upcoming: state.upcoming,
      bank: state.bank,
      trips: state.trips,
      setup: state.setup,
    });
  },
  saveProfile() {
    if (appMode === 'live') Sync.enqueueProfile();
  },
  /** prevD: the day the transaction had before, if it was already there */
  putTx(t, prevD) {
    if (appMode === 'live') Sync.enqueue({ type: 'put', tx: t, prevD });
  },
  delTx(t) {
    if (appMode === 'live' && t) Sync.enqueue({ type: 'del', id: t.id, d: t.d });
  },
  unconfirm(p, t) {
    if (appMode === 'live') Sync.enqueue({ type: 'undo', pid: p.id, d: t.d, pending: p });
  },
  // Resolves to true once the confirmation is queued: the order is right, so e.g. the part of a split salary may
  // follow
  confirm(p, t) {
    if (appMode === 'live') Sync.enqueue({ type: 'confirm', pid: p.id, tx: t });
    return Promise.resolve(true);
  },
};
