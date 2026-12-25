// Trips: transactions are assigned by hand; the list shows the cost per trip and year.

import { dParse, formatShortDate, TODAY } from '../core/dates.js';
import { e0, e2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { capitalise, esc } from '../core/text.js';
import { catName } from '../model/items.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions } from '../ui/actions.js';
import { heroNumber, listRow, masthead, txRow } from '../ui/components.js';
import { categoryIcon, tone } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { totalsBy } from './insights.js';

/** The day of the trip’s latest transaction, '' without one */
const lastTripDay = id =>
  state.tx
    .filter(t => t.trip === id)
    .map(t => t.d)
    .sort()
    .pop() || '';
/** The chips to choose a trip for a transaction: the six latest, plus the chosen one */
export function tripChips() {
  const list = state.trips
    .slice()
    .sort((a, b) => lastTripDay(b.id).localeCompare(lastTripDay(a.id)))
    .slice(0, 6);
  if (draft.trip && !list.some(r => r.id === draft.trip)) list.unshift(state.trips.find(r => r.id === draft.trip));
  const chip = (id, label, chosen) =>
    `<button class="chip" data-act="btrip" data-t="${id}" aria-pressed="${chosen}">${label}</button>`;
  return `${chip('', 'None', !draft.trip)}${list
    .filter(Boolean)
    .map(r => chip(r.id, esc(r.name), draft.trip === r.id))
    .join('')}`;
}
/** Each trip with its transactions, total, first and last day and year; latest first */
export function tripStats() {
  return state.trips
    .map(r => {
      const tx = state.tx.filter(t => t.trip === r.id),
        days = tx.map(t => t.d).sort();
      return {
        ...r,
        tx,
        total: tx.reduce((s, t) => s + t.a, 0),
        from: days[0] || '',
        to: days[days.length - 1] || '',
        year: (days[0] || TODAY).slice(0, 4),
      };
    })
    .sort((a, b) => b.from.localeCompare(a.from));
}
const tripPeriod = (a, b) =>
  !a ? 'no transaction yet' : a === b ? formatShortDate(a) : `${formatShortDate(a)} to ${formatShortDate(b)}`;
const transactionCount = n => (n === 1 ? 'one transaction' : `${n} transactions`);
export function openTrips() {
  const trips = tripStats();
  if (!trips.length) {
    closeSheet();
    return;
  }
  const years = [...new Set(trips.map(r => r.year))].sort().reverse();
  setDraft({ type: 'info' });
  const row = r =>
    listRow({
      t: esc(r.name),
      s: `${tripPeriod(r.from, r.to)}, ${transactionCount(r.tx.length)}`,
      v: e0(r.total),
      sym: 'urlaub',
      a: `data-act="tripopen" data-t="${r.id}"`,
    });
  const section = year => {
    const inYear = trips.filter(r => r.year === year);
    return `<h2>${year}, ${e0(inYear.reduce((s, r) => s + r.total, 0))}</h2>${inYear.map(row).join('')}`;
  };
  showSheet(`${head('Trips', 'Done')}
  ${years.map(section).join('')}
  <p class="hint">Tap a transaction to assign it to a trip.</p>`);
}
function openTrip(id) {
  const r = tripStats().find(x => x.id === id);
  if (!r) return;
  setDraft({ type: 'trip', trip: id });
  const period = tripPeriod(r.from, r.to),
    cats = totalsBy(r.tx, t => t.c),
    days = r.from ? Math.round((dParse(r.to) - dParse(r.from)) / 864e5) + 1 : 0;
  showSheet(`${head('Trip', 'Done')}
  ${masthead(heroNumber(r.total), `is what ${esc(r.name)} cost you. ${capitalise(period)}${days > 1 ? `, ${days} days, on average ${e0(r.total / days)} a day.` : period.endsWith('.') ? '' : '.'}`)}
  ${cats.map(c => listRow({ t: esc(catName(c.id)), v: e2(c.v), sym: categoryIcon(c.id), tone: tone(c.id) })).join('')}
  ${
    r.tx.length
      ? `<h2>Transactions</h2>${r.tx
          .slice()
          .sort((a, b) => a.d.localeCompare(b.d))
          .map(t => txRow({ ...t, trip: null }, { showDate: true }))
          .join('')}`
      : ''
  }
  <h2>Edit trip</h2>
  <label><span class="flabel">Name</span><input class="field" id="tripname" value="${esc(r.name)}"></label>
  <button class="btn wide" data-act="triprename" style="margin-top:14px">Rename</button>
  <button class="btn danger" data-act="tripdel">Delete trip</button><p class="hint">The transactions stay, only the link to the trip is removed.</p>`);
}

function renameTrip() {
  const name = (document.getElementById('tripname') || {}).value || '';
  const trip = state.trips.find(x => x.id === draft.trip);
  if (!trip || !name.trim()) return;
  trip.name = name.trim().slice(0, 60);
  Store.saveProfile();
  toast('Trip renamed');
  closeSheet();
  rerender();
}
function deleteTrip() {
  const id = draft.trip;
  state.trips = state.trips.filter(r => r.id !== id);
  state.tx
    .filter(t => t.trip === id)
    .forEach(t => {
      delete t.trip;
      Store.putTx(t, t.d);
    });
  Store.saveProfile();
  toast('Trip deleted, transactions kept');
  closeSheet();
  rerender();
}

registerActions({
  tripopen: b => openTrip(b.dataset.t),
  triprename: () => renameTrip(),
  tripdel: () => deleteTrip(),
});
