/**
 * Upcoming expenses (amount, day, variable category, optional name, stored in the profile). An open one counts like a
 * transaction (spentBy): in the categories and in the month-end balance, once, not projected linearly. Once its day
 * has passed it keeps counting in the current month; closed months never contain one. A matching bank transaction
 * (suggestion or confirmed) resolves it: then the money is already in the balance and it no longer counts.
 */
import { addD, CUR, dParse, monthKey } from '../core/dates.js';
import { sum } from '../core/numbers.js';
import { state } from '../core/state.js';
import { catName, isClosed } from './items.js';
import { merchantOf } from './matching.js';
import { pendingKind } from './pending.js';
import { Store } from '../sync/store.js';

/** How far the amount of the matching bank transaction may differ: ±10 %, at least ±€1 */
export const UPCOMING_TOL = a => Math.max(1, Math.abs(a) * 0.1);
/** Days before and after the noted day within which the bank transaction counts */
export const UPCOMING_BEFORE = 3;
export const UPCOMING_AFTER = 10;
/** Days after the noted day from which the app asks what became of it, and for how many days “keep” silences that */
export const UPCOMING_ASK = 2;
export const UPCOMING_KEEP = 7;
/** Month an upcoming expense counts in: its own month or, if that has passed, the current one */
export const upcomingMonth = v => (monthKey(v.d) > CUR ? monthKey(v.d) : CUR);
export const upcomingLabel = v => v.n || catName(v.c);
/**
 * The matching bank transaction per upcoming expense (suggestions and confirmed expenses): similar amount
 * (UPCOMING_TOL), date from UPCOMING_BEFORE days before to UPCOMING_AFTER days after the day. Same category preferred,
 * then the closest amount, then the closest date. Each transaction resolves at most one upcoming expense. Only bank
 * transactions count; what already existed when it was created (confirmed or as a suggestion, x) is a different
 * expense. Cached until transactions, suggestions, upcoming expenses or rules change or the page is redrawn.
 */
let upcomingCache = null;
export const upcomingCandidates = () =>
  state.pending
    .filter(p => pendingKind(p) === 'var')
    .concat(state.tx.filter(t => !t.k && t.a > 0 && !t.from && t.s === 'bank'));
export function upcomingMatch() {
  const out = new Map();
  if (!state.upcoming || !state.upcoming.length) return out;
  const bankCount = state.tx.reduce((s, t) => s + (t.s === 'bank' ? 1 : 0), 0);
  const key = `${state.tx.length}|${state.pending.length}|${JSON.stringify(state.upcoming)}|${JSON.stringify(state.rules)}|${bankCount}`;
  if (
    upcomingCache &&
    upcomingCache.tx === state.tx &&
    upcomingCache.pending === state.pending &&
    upcomingCache.key === key
  )
    return upcomingCache.out;
  const used = new Set(),
    pending = new Set(state.pending),
    // not pendingCategory: that asks for the matching upcoming expense itself
    ownCategory = p => state.rules[merchantOf(p.n)] || p.c || '';
  const candidates = upcomingCandidates().map(t => ({ t, c: pending.has(t) ? ownCategory(t) : t.c }));
  state.upcoming
    .slice()
    .sort((a, b) => a.d.localeCompare(b.d) || a.id.localeCompare(b.id))
    .forEach(v => {
      const from = addD(v.d, -UPCOMING_BEFORE),
        to = addD(v.d, UPCOMING_AFTER),
        skip = new Set(v.x || []);
      const amountGap = t => Math.abs(t.a - v.a),
        dateGap = t => Math.abs(dParse(t.d) - dParse(v.d));
      const hit = candidates
        .filter(
          ({ t }) =>
            !used.has(t.id) && !skip.has(t.id) && t.d >= from && t.d <= to && amountGap(t) <= UPCOMING_TOL(v.a),
        )
        .sort(
          (p, q) => (q.c === v.c) - (p.c === v.c) || amountGap(p.t) - amountGap(q.t) || dateGap(p.t) - dateGap(q.t),
        )[0];
      if (hit) {
        used.add(hit.t.id);
        out.set(v.id, hit.t);
      }
    });
  upcomingCache = { tx: state.tx, pending: state.pending, key, out };
  return out;
}
export const resetUpcomingCache = () => {
  upcomingCache = null;
};
/** Open upcoming expenses (without a matching bank transaction) */
export const openUpcomingEntries = () => {
  if (!state.upcoming || !state.upcoming.length) return [];
  const matched = upcomingMatch();
  return state.upcoming.filter(v => !matched.has(v.id));
};
/** Per category, what is noted as upcoming in month k; closed months have none */
export function upcomingByCat(k) {
  const sums = {};
  if (isClosed(k)) return sums;
  openUpcomingEntries().forEach(v => {
    if (upcomingMonth(v) === k) sums[v.c] = (sums[v.c] || 0) + v.a;
  });
  return sums;
}
/** Upcoming expense that a suggestion resolves */
export const upcomingForPending = id => {
  const matched = upcomingMatch();
  return (state.upcoming || []).find(v => matched.has(v.id) && matched.get(v.id).id === id) || null;
};
/** On start: upcoming expenses whose transaction is already confirmed (e.g. on another device) are dropped */
export function cleanUpUpcoming() {
  const matched = upcomingMatch(),
    done = (state.upcoming || []).filter(v => matched.has(v.id) && state.tx.includes(matched.get(v.id)));
  if (!done.length) return 0;
  state.upcoming = state.upcoming.filter(v => !done.includes(v));
  Store.saveProfile();
  return done.length;
}
export const upcomingSum = k => sum(upcomingByCat(k));
