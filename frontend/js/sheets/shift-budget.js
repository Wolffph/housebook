// Reallocating: move budget of the current month to a tight category from another variable one.

import { CUR, DAY, monthName } from '../core/dates.js';
import { inputAmount, ceil5, e0, parseAmount, pct } from '../core/numbers.js';
import { esc } from '../core/text.js';
import { active, catName, isClosed, planFor } from '../model/items.js';
import { openPurchases } from '../model/timeline.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { categoryFigures } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { categoryIcon, ico } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { setMonthPlan } from './month-plan.js';

/**
 * What a category can give away without going over plan itself: from the 7th the projection counts too; what is
 * planned for a purchase stays
 */
export function spareBudget(id) {
  // A yearly budget gives nothing away: its twelfth is meant for later purchases, not free
  const c = categoryFigures(CUR).find(x => x.id === id);
  if (!c || c.warn || c.yearly) return 0;
  // Refunds don’t make spending negative: a category can give away at most its plan
  const used = Math.max(0, DAY >= 7 && c.pace ? Math.max(c.spent, c.proj) : c.spent);
  return Math.max(0, Math.floor(c.plan - used - openPurchases(id, CUR).reduce((s, p) => s + p.a, 0)));
}
/** Whether to offer reallocating to this category */
export const isShiftable = c => c && c.warn && !isClosed(CUR);
/** How much the category is short: a yearly budget against its total or the level that fits the time of year */
function shortfall(c) {
  if (c.yearly) {
    const year = c.perYear;
    return ceil5(c.over ? -year.left : year.spent - year.pace * year.budget);
  }
  return ceil5(c.over ? c.spent - c.plan : c.proj - c.plan);
}
/** Why it is short, in words */
function shortfallText(c) {
  const year = c.perYear;
  if (c.yearly)
    return c.over
      ? `${e0(-year.left)} over the yearly budget`
      : `Yearly budget: ${pct(year.share)} used, ${pct(year.pace)} of the year gone`;
  return c.over ? `${e0(c.spent - c.plan)} over plan` : `Projected ${e0(c.proj)} instead of ${e0(c.plan)}`;
}
export function openShift(cid) {
  const c = categoryFigures(CUR).find(x => x.id === cid);
  if (!isShiftable(c)) return;
  const need = shortfall(c);
  const sources = active()
    .filter(x => x.id !== cid)
    .map(x => ({ id: x.id, spare: spareBudget(x.id) }))
    .filter(x => x.spare > 0)
    .sort((a, b) => b.spare - a.spare);
  setDraft({ type: 'shift', cid, need, sources, source: sources.length ? sources[0].id : null, amount: '' });
  if (draft.source) draft.amount = inputAmount(Math.min(need, sources[0].spare));
  const chip = x =>
    `<button class="chip" data-act="shsrc" data-c="${x.id}" aria-pressed="${x.id === draft.source}">${ico(categoryIcon(x.id), 18)}${esc(catName(x.id))}, ${e0(x.spare)} free</button>`;
  showSheet(`${head('Reallocate')}
  <h2 class="statement">${esc(c.name)} needs more in ${monthName(CUR)}: about ${e0(need)}</h2>
  <p class="lede">${shortfallText(c)}. Take the money from a category that has some free right now. It only applies in ${monthName(CUR)}.</p>
  ${
    sources.length
      ? `<span class="flabel">From</span>
  <div class="cat-grid" style="margin-top:0" role="group" aria-label="From category">${sources.map(chip).join('')}</div>
  <label><span class="flabel">Amount</span><input class="field" id="sha" inputmode="decimal" value="${draft.amount}" aria-label="Amount in euros"></label>
  <p class="hint" id="shhint"></p>
  <button class="btn primary" id="shsave" data-act="shsave">Reallocate</button>`
      : `<p class="lede">No other category has anything free right now. “Change plan” raises the budget; that comes out of the buffer.</p>
  <button class="btn wide" data-act="plan" data-c="${cid}">Change plan</button>`
  }`);
  if (sources.length) updateShift();
}
function updateShift() {
  const a = parseAmount(draft.amount),
    spare = (draft.sources.find(x => x.id === draft.source) || {}).spare || 0,
    hint = document.getElementById('shhint'),
    button = document.getElementById('shsave');
  let text = 'Enter an amount';
  if (a > spare) text = `${catName(draft.source)} only has ${e0(spare)} free`;
  else if (a > 0)
    text = `${catName(draft.source)} keeps ${e0(spare - a)} free, ${catName(draft.cid)} gets ${e0(planFor(draft.cid, CUR) + a)}`;
  if (hint) hint.textContent = text;
  if (button) button.disabled = !(a > 0 && a <= spare);
}
function pickShiftSource(id) {
  draft.source = id;
  const spare = draft.sources.find(x => x.id === id).spare;
  draft.amount = inputAmount(Math.min(draft.need, spare));
  const input = document.getElementById('sha');
  if (input) input.value = draft.amount;
  sheetEl.querySelectorAll('[data-act="shsrc"]').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === id));
  updateShift();
}
export function saveShift() {
  const a = parseAmount(draft.amount),
    spare = spareBudget(draft.source);
  if (!(a > 0) || a > spare) {
    toast(a > 0 ? `${catName(draft.source)} only has ${e0(spare)} free` : 'Enter an amount');
    return;
  }
  const to = draft.cid,
    from = draft.source;
  setMonthPlan(to, CUR, planFor(to, CUR) + a, false, `Reallocated from ${catName(from)}`);
  setMonthPlan(from, CUR, planFor(from, CUR) - a, false, `Reallocated to ${catName(to)}`);
  Store.saveProfile();
  closeSheet();
  toast(`${e0(a)} reallocated from ${catName(from)} to ${catName(to)}`);
  rerender();
}

registerActions({
  shift(b) {
    closeSheet();
    setTimeout(() => openShift(b.dataset.c), 250);
  },
  shsrc: b => pickShiftSource(b.dataset.c),
});
registerUndoable({
  shsave: () => saveShift(),
});
registerInputs({
  sha(f) {
    draft.amount = f.value;
    updateShift();
  },
});
