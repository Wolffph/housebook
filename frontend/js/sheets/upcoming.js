// Upcoming expenses noted by hand: their to-dos, list rows and sheet.

import { addD, formatLongDay, formatShortDate, TODAY } from '../core/dates.js';
import { inputAmount, e0, parseAmount, signed2 } from '../core/numbers.js';
import { newId, state } from '../core/state.js';
import { esc } from '../core/text.js';
import { active, catName, catOf } from '../model/items.js';
import {
  openUpcomingEntries,
  UPCOMING_AFTER,
  UPCOMING_ASK,
  UPCOMING_BEFORE,
  UPCOMING_KEEP,
  UPCOMING_TOL,
  upcomingCandidates,
  upcomingLabel,
  upcomingMatch,
} from '../model/upcoming.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { listRow } from '../ui/components.js';
import { categoryIcon, tone } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/** To-do on Account: two days after the day still no bank transaction. “Keep” asks again after seven days. */
export function upcomingTasks() {
  return openUpcomingEntries()
    .filter(v => addD(v.d, UPCOMING_ASK) <= TODAY && !(v.keep && addD(v.keep, UPCOMING_KEEP) > TODAY))
    .map(v => ({
      prio: 2,
      sym: categoryIcon(v.c),
      t: `${esc(upcomingLabel(v))} upcoming, not booked yet`,
      s: `${e0(v.a)} on ${formatLongDay(v.d)}. Keep or delete?`,
      attrs: `data-act="vmopen" data-id="${v.id}"`,
    }));
}
/** Row in lists. matches: upcoming expense ID → the bank transaction that resolves it */
export function upcomingRow(v, matches) {
  const match = matches && matches.get(v.id);
  let status = `on ${formatShortDate(v.d)}`;
  if (match) status = `Bank transaction is in, ${formatShortDate(match.d)}`;
  else if (v.d < TODAY) status = `was due on ${formatShortDate(v.d)}, not booked yet`;
  return listRow({
    t: esc(upcomingLabel(v)),
    s: `${esc(catName(v.c))}, ${status}`,
    v: signed2(-v.a),
    sym: categoryIcon(v.c),
    tone: tone(v.c),
    a: `data-act="vmopen" data-id="${v.id}"`,
    noChevron: true,
  });
}

/* ---------- the sheet ---------- */

/** The categories to choose from; an archived one stays selectable for the expense that has it */
function categoryOptions(selected, current) {
  const list = active();
  if (current && !list.some(c => c.id === current)) list.push(catOf(current));
  return list
    .map(
      c =>
        `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}${c.archived ? ' (archived)' : ''}</option>`,
    )
    .join('');
}
export function openUpcoming(id) {
  const v = id && state.upcoming.find(x => x.id === id);
  if (id && !v) return;
  const category = v ? v.c : active().some(x => x.id === 'ak') ? 'ak' : (active()[0] || {}).id;
  setDraft({ type: 'upcoming', id: v ? v.id : null });
  const overdue = v && !upcomingMatch().has(v.id) && v.d < TODAY,
    earliest = v && v.d < TODAY ? v.d : TODAY;
  showSheet(
    `${head(v ? 'Upcoming expense' : 'Note upcoming expense')}
  ${
    overdue
      ? `<h2 class="statement">${esc(upcomingLabel(v))}: ${e0(v.a)} on ${formatLongDay(v.d)}, not booked yet</h2><p class="lede">It is still deducted from the month-end balance. Keep it if the payment is still coming, otherwise delete it.</p>`
      : `<p class="lede" style="margin-top:8px">An expense still to come. It counts towards the month-end balance right away.</p>`
  }
  <div class="two"><label><span class="flabel">Amount in €</span><input class="field" id="vma" inputmode="decimal" placeholder="e.g. 120" value="${v ? esc(inputAmount(v.a)) : ''}" autocomplete="off"></label>
  <label><span class="flabel">Day</span><input class="field" id="vmd" type="date" min="${earliest}" value="${v ? v.d : TODAY}"></label></div>
  <label><span class="flabel">Category</span><select class="field" id="vmc">${categoryOptions(category, v && v.c)}</select></label>
  <label><span class="flabel">Name, if you like</span><input class="field" id="vmn" value="${v ? esc(v.n || '') : ''}" placeholder="e.g. Concert tickets" maxlength="60" autocomplete="off"></label>
  ${
    overdue
      ? '<button class="btn primary" data-act="vmkeep">Keep</button><button class="btn wide" data-act="vmsave">Save change</button>'
      : `<button class="btn primary" data-act="vmsave">${v ? 'Save' : 'Note it'}</button>`
  }
  ${v ? '<button class="btn danger" data-act="vmdel">Delete upcoming expense</button>' : ''}
  <p class="hint">It’s done as soon as the bank reports a matching transaction: at most 10 % or €1 off, up to 3 days before or 10 days after the day.</p>`,
    v ? null : '#vma',
  );
}
/**
 * IDs of transactions that must not resolve the expense: those matching when it is noted (confirmed or as a
 * suggestion) are a different expense. Editing keeps the earlier ones, and the transaction already resolving it
 * stays assigned.
 */
function excludedTransactions(old, a, d) {
  const resolvedBy = old && upcomingMatch().get(old.id);
  const present = upcomingCandidates().filter(
    t =>
      t !== resolvedBy &&
      Math.abs(t.a - a) <= UPCOMING_TOL(a) &&
      t.d >= addD(d, -UPCOMING_BEFORE) &&
      t.d <= addD(d, UPCOMING_AFTER),
  );
  return [...new Set(((old && old.x) || []).concat(present.map(t => t.id)))];
}
function saveUpcoming() {
  const field = id => document.getElementById(id).value,
    a = Math.round(parseAmount(field('vma')) * 100) / 100,
    d = field('vmd'),
    c = field('vmc'),
    n = field('vmn').trim().slice(0, 60);
  if (!(a > 0)) {
    toast('Enter an amount');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    toast('Choose a day');
    return;
  }
  const old = draft.id && state.upcoming.find(x => x.id === draft.id);
  if (d < TODAY && (!old || d < old.d)) {
    toast('That day is in the past');
    return;
  }
  if (!c || !state.cats.some(k => k.id === c)) {
    toast('Choose a category');
    return;
  }
  const v = { id: old ? old.id : newId('vm'), a, d, c };
  if (n) v.n = n;
  if (old && old.keep) v.keep = old.keep;
  const excluded = excludedTransactions(old, a, d);
  if (excluded.length) v.x = excluded;
  state.upcoming = state.upcoming.filter(y => y.id !== v.id).concat(v);
  Store.saveProfile();
  closeSheet();
  toast(`${e0(a)} ${old ? 'upcoming expense changed' : `noted for ${formatLongDay(d)}`}`);
  rerender();
}
function deleteUpcoming() {
  const v = state.upcoming.find(x => x.id === draft.id);
  if (!v) return;
  state.upcoming = state.upcoming.filter(x => x.id !== v.id);
  Store.saveProfile();
  closeSheet();
  toast(`Upcoming expense ${upcomingLabel(v)} deleted`);
  rerender();
}
function keepUpcoming() {
  const v = state.upcoming.find(x => x.id === draft.id);
  if (!v) return;
  v.keep = TODAY;
  Store.saveProfile();
  closeSheet();
  toast(`${upcomingLabel(v)} stays noted`);
  rerender();
}

registerActions({
  vmnew: () => openUpcoming(null),
  vmopen: b => openUpcoming(b.dataset.id),
});
registerUndoable({
  vmsave: () => saveUpcoming(),
  vmdel: () => deleteUpcoming(),
  vmkeep: () => keepUpcoming(),
});
