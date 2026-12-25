// Planning a month: all active categories in one sheet, and the to-do that asks for it.

import { addM, CUR, DAY, monthKey, monthName, MONTH_SHORT } from '../core/dates.js';
import { inputAmount, e0, mean, parseAmount } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { model } from '../model/forecast.js';
import { active, catName, planFor, planOf, spentBy, stageFor, toYearly } from '../model/items.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { iconTile } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { categoryIcon, tone } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { oneOffWith, setOneOff } from './plan.js';

/**
 * Set a category’s plan for one month: a one-off (default) or a new stage from k. A one-off equal to the stage is
 * dropped; a new stage replaces the one-off of that month. reallocationNote: why budget moved; with it, a one-off
 * with a planned purchase is kept in any case, along with its note.
 */
export function setMonthPlan(c, k, a, asStage, reallocationNote = '') {
  const plan = planOf(c),
    oneOff = oneOffWith(c, k, a);
  if (reallocationNote && !oneOff.purchases) oneOff.note = reallocationNote;
  plan.outliers = plan.outliers.filter(x => x.m !== k);
  if (asStage)
    plan.stages = plan.stages
      .filter(s => s.from !== k)
      .concat({ from: k, a })
      .sort((x, y) => x.from.localeCompare(y.from));
  else if (Math.abs(a - stageFor(c, k)) > 0.005 || (reallocationNote && oneOff.purchases)) setOneOff(c, oneOff);
}

/* ---------- plan a month ---------- */

const isMonthPlanned = k => !!state.dismissed[`plan:${k}`];
/** To-do from the 25th: plan next month */
export function monthPlanTask() {
  const next = addM(CUR, 1);
  if (DAY < 25 || isMonthPlanned(next)) return null;
  return {
    prio: 3,
    t: `Plan ${monthName(next)}`,
    s: 'Check all category budgets and save once',
    attrs: `data-act="monthplan" data-m="${next}"`,
  };
}
/** Spending per category, averaged over the last three closed months with transactions: {count, byCategory} */
function recentAverage() {
  const months = Object.keys(state.actual)
    .filter(k => k < CUR && state.tx.some(t => monthKey(t.d) === k))
    .sort()
    .slice(-3);
  if (!months.length) return { count: 0, byCategory: {} };
  const spent = months.map(spentBy),
    byCategory = Object.fromEntries(active().map(c => [c.id, mean(spent.map(o => o[c.id] || 0))]));
  return { count: months.length, byCategory };
}
const shortName = k => MONTH_SHORT[+k.slice(5, 7) - 1];
/** Label of the chip that says whether an amount applies from month k or only in it */
const modeText = (asStage, k) => `${asStage ? 'from' : 'only'} ${shortName(k)}`;
/**
 * suggestion (optional, from the potential “plan too high”): {vals: {category: amount}, keys: notices, why:
 * sentence}. These categories show the suggestion and “from” in the sheet because they are permanent changes. Once
 * saved, the notices rest for three months (like “Leave it”), also for rows that were reset.
 */
export function openMonthPlan(k, suggestion) {
  const average = recentAverage(),
    actual = spentBy(CUR),
    reference = addM(k, -1),
    short = shortName(k),
    suggested = (suggestion && suggestion.vals) || {};
  setDraft({
    type: 'monthplan',
    m: k,
    old: {},
    vals: {},
    mode: {},
    potKeys: suggestion ? suggestion.keys || [] : null,
    suggested,
  });
  active().forEach(c => {
    const v = suggested[c.id];
    draft.old[c.id] = planFor(c.id, k);
    draft.vals[c.id] = inputAmount(v != null ? v : draft.old[c.id]);
    draft.mode[c.id] = v != null ? 'stage' : 'out';
  });
  const row = c => {
    const hasOneOff = planOf(c.id).outliers.some(o => o.m === k),
      stageNow = stageFor(c.id, k),
      isSuggested = suggested[c.id] != null,
      asStage = draft.mode[c.id] === 'stage';
    const info = [
      `${shortName(reference)} ${e0(actual[c.id] || 0)}`,
      average.count ? `average ${e0(average.byCategory[c.id])}` : '',
      !isSuggested && hasOneOff ? `one-off, otherwise ${e0(stageNow)}` : '',
      c.yearly ? `${e0(toYearly(stageNow))} a year` : '',
    ]
      .filter(Boolean)
      .join(', ');
    return `<div class="mprow" data-mprow="${c.id}">${iconTile(categoryIcon(c.id), tone(c.id))}<span><span class="t1">${esc(c.name)}</span><span class="t2">${info}</span>${isSuggested ? `<span class="t2">Suggestion, was ${e0(stageNow)}${hasOneOff ? `. The one-off in ${monthName(k)} stays` : ''}</span>` : ''}</span>
    <input class="field" data-mp="a" data-c="${c.id}" inputmode="decimal" value="${draft.vals[c.id]}" aria-label="${esc(c.name)} in ${monthName(k)} in euros">
    <button class="chip" data-act="mpmode" data-c="${c.id}" aria-pressed="${asStage}" aria-label="${esc(c.name)}: applies ${asStage ? 'from' : 'only in'} ${monthName(k)}">${modeText(asStage, k)}</button></div>`;
  };
  const averageText = average.count
    ? ` and the average ${average.count === 1 ? 'of the last closed month' : `of the last ${average.count} closed months`}`
    : '';
  showSheet(`${head(`Plan ${monthName(k)}`)}
  <h2 class="statement">What goes into each category in ${monthName(k)}?</h2>
  <p class="lede">A change applies only in ${monthName(k)}. Tap “only ${short}” and it applies from ${monthName(k)} as a new stage.</p>
  <p class="hint">Under each name: ${reference === CUR ? `spent so far in ${monthName(reference)}` : `spent in ${monthName(reference)}`}${averageText}.</p>
  ${suggestion ? `<p class="lede">${suggestion.why || 'Suggestions from your spending'}: the suggestions are already filled in, with “from ${short}” as a new stage. Set back to the previous plan whatever you don’t want.</p>` : ''}
  ${active().map(row).join('')}
  <div class="row sum"><span class="grow">Budget in ${monthName(k)}</span><span class="amt" id="mpsum"></span></div><p class="hint" id="mp-buffer"></p>
  <button class="btn primary" data-act="mpsave">Save ${monthName(k)}</button>`);
  updateMonthPlan();
}
function updateMonthPlan() {
  const ids = Object.keys(draft.old),
    planned = ids.reduce((s, id) => s + parseAmount(draft.vals[id]), 0),
    before = ids.reduce((s, id) => s + draft.old[id], 0);
  const change = planned - before,
    buffer = model(draft.m).buffer - change,
    total = document.getElementById('mpsum'),
    hint = document.getElementById('mp-buffer');
  if (total) total.textContent = e0(planned);
  if (hint)
    hint.textContent = `Buffer in ${monthName(draft.m)}: ${e0(buffer)}${Math.abs(change) >= 0.5 ? `, ${e0(Math.abs(change))} ${change < 0 ? 'more' : 'less'} than planned before` : ''}`;
}
function toggleMonthPlanMode(c, button) {
  draft.mode[c] = draft.mode[c] === 'stage' ? 'out' : 'stage';
  const asStage = draft.mode[c] === 'stage';
  button.textContent = modeText(asStage, draft.m);
  button.setAttribute('aria-pressed', asStage);
  button.setAttribute('aria-label', `${catName(c)}: applies ${asStage ? 'from' : 'only in'} ${monthName(draft.m)}`);
  // While the month’s one-off is still in the field, “from” suggests the stage, otherwise the one-off would
  // become the stage
  const oneOff = planOf(c).outliers.find(x => x.m === draft.m),
    input = sheetEl.querySelector(`[data-mp][data-c="${c}"]`);
  if (oneOff && input && Math.abs(parseAmount(draft.vals[c]) - draft.old[c]) < 0.005) {
    draft.vals[c] = inputAmount(asStage ? stageFor(c, draft.m) : draft.old[c]);
    input.value = draft.vals[c];
    updateMonthPlan();
  }
}
/** Save one category’s field. Returns whether its plan changed */
function saveCategoryPlan(id, k) {
  if (!String(draft.vals[id] || '').trim()) return false;
  const a = parseAmount(draft.vals[id]),
    asStage = draft.mode[id] === 'stage',
    unchanged = Math.abs(a - draft.old[id]) < 0.005,
    matchesStage = Math.abs(stageFor(id, k) - a) < 0.005;
  if (unchanged && !asStage) return false;
  if (unchanged && matchesStage && !planOf(id).outliers.some(o => o.m === k)) return false;
  // Suggestion from the analysis: a stage from k, and a planned one-off in month k stays; back to the stage
  // means change nothing
  const isSuggested = draft.suggested && draft.suggested[id] != null,
    oneOff = isSuggested && planOf(id).outliers.find(o => o.m === k);
  if (isSuggested && asStage && matchesStage) return false;
  setMonthPlan(id, k, a, asStage);
  if (oneOff && asStage && Math.abs(oneOff.a - a) > 0.005) {
    const plan = planOf(id);
    plan.outliers = plan.outliers
      .filter(o => o.m !== k)
      .concat(oneOff)
      .sort((x, y) => x.m.localeCompare(y.m));
  }
  return true;
}
export function saveMonthPlan() {
  const k = draft.m,
    ids = Object.keys(draft.old);
  if (ids.some(id => parseAmount(draft.vals[id]) < 0)) {
    toast('Budgets can’t be negative');
    return;
  }
  const n = ids.filter(id => saveCategoryPlan(id, k)).length;
  // Opened from the potential: the notices rest for three months. The “Plan <month>” to-do from the 25th stays
  // unaffected unless it is currently due
  if (draft.potKeys) draft.potKeys.forEach(key => (state.dismissed[key] = addM(CUR, 3)));
  if (!draft.potKeys || monthPlanTask()) state.dismissed[`plan:${k}`] = true;
  Store.saveProfile();
  closeSheet();
  toast(
    n
      ? `${monthName(k)} planned, ${n === 1 ? 'one category' : `${n} categories`} changed`
      : `${monthName(k)} planned, nothing changed`,
  );
  rerender();
}

registerActions({
  monthplan: b => openMonthPlan(b.dataset.m || addM(CUR, 1)),
  mpmode: b => toggleMonthPlanMode(b.dataset.c, b),
});
registerUndoable({
  mpsave: () => saveMonthPlan(),
});
registerInputs({
  monthplan(f) {
    if (!f.dataset.mp) return;
    draft.vals[f.dataset.c] = f.value;
    updateMonthPlan();
  },
});
