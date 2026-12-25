/**
 * Loads the data of the backend (or of a profile file) into the app state, filling in defaults and finishing pending
 * migrations.
 */
import { addM, CUR, monthKey, monthsBetween, range } from '../core/dates.js';
import { migrateProfile } from '../core/migrations.js';
import {
  merchantAlias,
  emptyProfile,
  NET_WORTH_POTS_DEFAULT,
  POTS,
  SAVE_POT_DEFAULT,
  setBudgetMonths,
  setMigrationNote,
  setPlanMonths,
  setPots,
  setLoadedProfile,
  setState,
  state,
} from '../core/state.js';
import { decodeProfile } from '../core/stored.js';
import { itemOf } from './items.js';
import { transactionContract } from './matching.js';
import { Store } from '../sync/store.js';

export function init(data) {
  const profile = decodeProfile(migrateProfile(data.profile || emptyProfile()));
  setLoadedProfile(profile);
  // An empty pot array only counts as “no pots” for set-up profiles; older profiles keep the default pots
  if (Array.isArray(profile.pots) && (profile.pots.length || profile.setup)) setPots(profile.pots);
  POTS.forEach(p => {
    if (p.nw == null) p.nw = NET_WORTH_POTS_DEFAULT.includes(p.id);
  });
  (profile.items || []).forEach(x => {
    if (x.pot === undefined && SAVE_POT_DEFAULT[x.id] && POTS.some(p => p.id === SAVE_POT_DEFAULT[x.id]))
      x.pot = SAVE_POT_DEFAULT[x.id];
    if (x.day == null) x.day = x.id === 'p_gehalt' ? 28 : 1;
  });
  setMigrationNote(false);
  // Merchants that debit under a different name
  (data.pending || []).forEach(x => {
    const a = merchantAlias(x.n);
    if (a) x.n = a;
  });
  setBudgetMonths([addM(CUR, -2), addM(CUR, -1), CUR, addM(CUR, 1)]);
  setPlanMonths(range(addM(CUR, -2), addM(CUR, 13)));
  setState({
    cats: profile.cats,
    plans: profile.plans,
    items: profile.items,
    loans: profile.loans || [],
    networth: profile.networth || null,
    trips: profile.trips || [],
    setup: profile.setup,
    tx: data.tx || [],
    pending: data.pending || [],
    potTx: profile.potTx || [],
    actual: profile.actual || {},
    rules: profile.rules || {},
    month: CUR,
    planYear: +CUR.slice(0, 4),
    potOpt: {},
    searchCategory: 'all',
    searchText: '',
    reserve: profile.reserve ?? 5000,
    dismissed: profile.dismissed || {},
    subscriptionFlags: profile.subscriptionFlags || {},
    anomOk: profile.anomOk || {},
    reviews: profile.reviews || {},
    upcoming: profile.upcoming || [],
    route: null,
    version: data.version || 0,
    sync: data.sync || null,
    bals: data.bal || [],
    bank: profile.bank || {},
    showAllAnomalies: false,
  });
  moveWithPreviousMonthContracts();
}
/**
 * Schema 5 moved previous-month contracts one month earlier (wasPrev). Fixed months (for, “Already arrived”) of their
 * transactions follow here, because the backend does not rewrite the transactions (until then it converts them itself,
 * see fixed_month in model.py); afterwards the mark is done. fm marks what has already been shifted, so a second run
 * (saving the profile failed, wasPrev still there) does not shift again.
 */
function moveWithPreviousMonthContracts() {
  const moved = (state.items || []).flatMap(x => (x.contracts || []).filter(v => v.wasPrev));
  if (!moved.length) return;
  // contract of a transaction: fixed via t.v (also occasional ones), otherwise as in the calculation
  const contractOfTx = t =>
    t.v ? ((itemOf(t.p) || {}).contracts || []).find(v => v.id === t.v) : transactionContract(t);
  state.tx.forEach(t => {
    if (!t.for || t.of || t.fm || !moved.includes(contractOfTx(t))) return;
    const month = addM(t.for, -1);
    // the backend rejects a month more than two months away: then for is dropped and the assignment decides
    if (Math.abs(monthsBetween(monthKey(t.d), month)) <= 2) t.for = month;
    else delete t.for;
    t.fm = 5;
    Store.putTx(t, t.d);
  });
  // Transfers into pots (template with for): with a transaction (txId) only if it belongs to a previous-month item;
  // without one only if the pot belongs to exactly one item and that had a previous-month contract. Saved with the
  // profile.
  const movedItems = new Set(state.items.filter(x => (x.contracts || []).some(v => moved.includes(v))).map(x => x.id));
  state.potTx.forEach(q => {
    if (q.k !== 'template' || !q.for || q.fm) return;
    const t = q.txId && state.tx.find(x => x.id === q.txId),
      potItems = state.items.filter(x => x.pot === q.pot);
    if (t ? movedItems.has(t.p) : !q.txId && potItems.length === 1 && movedItems.has(potItems[0].id)) {
      q.for = addM(q.for, -1);
      q.fm = 5;
    }
  });
  moved.forEach(v => delete v.wasPrev);
  setMigrationNote('Payments now count in the month they go out');
}
