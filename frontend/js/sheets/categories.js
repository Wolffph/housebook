// Categories: the list and the sheet to add, edit and archive one, with subcategories and yearly budgets.

import { addM, CUR, monthName, monthYear } from '../core/dates.js';
import { inputAmount, e0, parseAmount } from '../core/numbers.js';
import { newId, state } from '../core/state.js';
import { esc, nameHits } from '../core/text.js';
import { active, catOf, planFor, planOf, stageFor, toMonthly, toYearly, yearSpan } from '../model/items.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { listRow, monthOptions, switchRow } from '../ui/components.js';
import { categoryIcon, ico, tone } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

export function openCategoryList() {
  setDraft({ type: 'catlist' });
  const next = addM(CUR, 1),
    categories = active().concat(state.cats.filter(c => c.archived));
  showSheet(`${head('Categories')}
  <p class="lede">The amount is your plan for ${monthName(next)}. Archived categories disappear from Budget and the pickers; their transactions stay.</p>
  ${categories
    .map(c =>
      listRow({
        t: `${esc(c.name)}${c.archived ? '<span class="badge">archived</span>' : ''}${c.sens ? '<span class="badge">sensitive</span>' : ''}`,
        v: c.archived ? '' : e0(c.yearly ? toYearly(stageFor(c.id, next)) : planFor(c.id, next)),
        v2: c.yearly && !c.archived ? 'a year' : '',
        sym: categoryIcon(c.id),
        tone: tone(c.id),
        a: `data-act="cat" data-c="${c.id}"`,
      }),
    )
    .join('')}
  <button class="btn wide" data-act="cat-new" style="margin-top:18px">New category</button>`);
}
/* ---------- add or edit a category ---------- */

export function openCategory(id) {
  const c = id ? catOf(id) : null;
  const next = addM(CUR, 1);
  setDraft({
    type: 'cat',
    id,
    name: c ? c.name : '',
    sens: !!(c && c.sens),
    from: next,
    amount: '',
    subs: ((c && c.subs) || []).map(x => ({ ...x })),
    yearly: !!(c && c.yearly),
    yearlyAmount: c ? inputAmount(toYearly(stageFor(id, next))) : '',
  });
  showSheet(
    `${head(c ? 'Edit category' : 'New category')}
  <label><span class="flabel">Name</span><input class="field" id="cname" value="${esc(draft.name)}" placeholder="e.g. Gifts" autocomplete="off"></label>
  ${
    c
      ? ''
      : `<div class="two"><label><span class="flabel">Plan applies from</span><select class="field" id="cfrom">${monthOptions(CUR, addM(CUR, 24), draft.from)}</select></label>
  <label><span class="flabel" id="camtl">${draft.yearly ? 'Amount a year in €' : 'Amount in €'}</span><input class="field" id="camt" inputmode="decimal" placeholder="e.g. 60"></label></div>
  <p class="hint">You can add stages and one-offs afterwards.</p>`
  }
  ${switchRow('csens', draft.sens, 'Sensitive', 'AI and Claude see only the monthly total, no single transactions')}
  ${switchRow('cyearly', draft.yearly, 'Budget per year', 'For spending that comes only now and then, such as clothes. The plan counts a twelfth each month. Purchases count in the month they happen, and Budget shows what is left for the year.')}
  ${
    c
      ? `<div id="cyearrow" style="${draft.yearly ? '' : 'display:none'}"><label><span class="flabel">Amount a year in €</span><input class="field" id="cyear" inputmode="decimal" value="${esc(draft.yearlyAmount)}"></label>
  <p class="hint" id="cyearhint">${yearlyHint()}</p></div>`
      : ''
  }
  <h2>Subcategories</h2>
  <p class="hint">On the right are keywords, separate several with |. If a word in the merchant name starts with one, the bank sync files the transaction here directly. On saving, new keywords also apply to past transactions.</p>
  <div id="csubs" style="margin-top:12px">${subcategoryRows()}</div>
  <button class="btn wide" data-act="csubadd">Add subcategory</button>
  <button class="btn primary" data-act="csave" id="csave">${c ? 'Save changes' : 'Add category'}</button>
  ${c ? `<button class="btn danger" data-act="carchive">${c.archived ? 'Reactivate' : 'Archive category'}</button>${c.archived ? '' : '<p class="hint" style="text-align:center">Past transactions are kept.</p>'}` : ''}`,
    c ? undefined : '#cname',
  );
  updateSaveButton();
}
function subcategoryRows() {
  return draft.subs
    .map(
      (
        x,
        i,
      ) => `<div class="subed"><input class="field" data-se="name" data-i="${i}" value="${esc(x.name)}" placeholder="Name" aria-label="Subcategory name">
    <input class="field" data-se="match" data-i="${i}" value="${esc(x.match || '')}" placeholder="Keywords" autocapitalize="off" aria-label="Keywords for ${esc(x.name || 'the subcategory')}">
    <button class="x" data-act="csubdel" data-i="${i}" aria-label="Remove subcategory ${esc(x.name)}">${ico('x', 18, 2)}</button></div>`,
    )
    .join('');
}
function updateSaveButton() {
  const dupe = state.cats.some(c => c.id !== draft.id && c.name.toLowerCase() === draft.name.trim().toLowerCase());
  document.getElementById('csave').disabled = !draft.name.trim() || dupe;
}
/** Switch “Budget per year”: show the yearly amount (existing category) or read the amount as a yearly one (new) */
function toggleYearly(button) {
  draft.yearly = !draft.yearly;
  button.setAttribute('aria-checked', draft.yearly);
  const row = document.getElementById('cyearrow'),
    label = document.getElementById('camtl');
  if (row) row.style.display = draft.yearly ? '' : 'none';
  if (label) label.textContent = draft.yearly ? 'Amount a year in €' : 'Amount in €';
  updateYearlyHint();
}
/** From when the yearly amount applies; mid-year, the monthly plans count until then (sum as in Budget) */
function yearlyHint() {
  const next = addM(CUR, 1),
    months = yearSpan(next),
    amount = parseAmount(draft.yearlyAmount),
    plan = draft.id && planOf(draft.id);
  const applies = `Applies from ${monthYear(next)}, as a twelfth per month.`;
  if (!plan || months[0] >= next) return applies;
  // Sum the running year with the entered amount already in the plan, then put the stages back
  const stages = plan.stages;
  let total;
  try {
    if (String(draft.yearlyAmount).trim() && amount >= 0)
      plan.stages = stages.filter(s => s.from !== next).concat({ from: next, a: toMonthly(amount) });
    total = months.reduce((sum, k) => sum + planFor(draft.id, k), 0);
  } finally {
    plan.stages = stages;
  }
  return `${applies} For ${next.slice(0, 4)}, the monthly plans count up to ${monthName(addM(next, -1))}: ${e0(total)} in total since ${monthName(months[0])}. Budget shows it that way.`;
}
function updateYearlyHint() {
  const hint = document.getElementById('cyearhint');
  if (hint) hint.textContent = yearlyHint();
}
/** The keywords of a subcategory’s match field ('a|b' or 'a, b'), lower-case */
const keywords = match =>
  (match || '')
    .split(/[|,]/)
    .map(w => w.trim().toLowerCase())
    .filter(Boolean);
/** The subcategories as entered, without unnamed rows */
function enteredSubcategories() {
  return draft.subs
    .filter(x => x.name.trim())
    .map(x => {
      const sub = { ...x, name: x.name.trim(), id: x.id || newId('s') };
      const match = keywords(x.match).join('|');
      if (match) sub.match = match;
      else delete sub.match;
      return sub;
    });
}
/** Write the draft into the existing category. Returns the toast message */
function changeCategory(subs) {
  const c = catOf(draft.id);
  c.name = draft.name.trim();
  c.sens = !!draft.sens;
  c.subs = subs;
  const message = 'Category saved';
  if (!draft.yearly) {
    delete c.yearly;
    delete c.yearlyFrom;
    return message;
  }
  const wasYearly = !!c.yearly;
  c.yearly = true;
  // A changed yearly amount becomes a stage from next month. Compare with the displayed yearly amount, otherwise
  // just flipping the switch would already create a stage.
  const next = addM(CUR, 1),
    amount = parseAmount(draft.yearlyAmount);
  const changed =
    String(draft.yearlyAmount).trim() && amount >= 0 && Math.abs(amount - toYearly(stageFor(draft.id, next))) >= 0.005;
  if (!changed) return message;
  const plan = planOf(draft.id);
  plan.stages = plan.stages
    .filter(s => s.from !== next)
    .concat({ from: next, a: toMonthly(amount) })
    .sort((x, y) => x.from.localeCompare(y.from));
  // Switched with a new amount: the monthly plans apply up to the previous month, and Budget says so
  if (!wasYearly) c.yearlyFrom = next;
  return `${message}, ${e0(amount)} a year from ${monthYear(next)}`;
}
/** Create the category with its first stage. Returns its ID and the toast message */
function addCategory(subs) {
  const id = newId('c'),
    name = draft.name.trim(),
    amount = parseAmount(draft.amount);
  state.cats.push({
    id,
    name,
    icon: 'tag',
    archived: false,
    sens: !!draft.sens,
    subs,
    ...(draft.yearly ? { yearly: true } : {}),
  });
  state.plans[id] = { stages: [{ from: draft.from, a: draft.yearly ? toMonthly(amount) : amount }], outliers: [] };
  const message = `${name} added, ${e0(amount)}${draft.yearly ? ' a year' : ''} from ${monthYear(draft.from)}`;
  return { id, message };
}
/** File past transactions under the subcategories whose new keywords match them. Returns how many moved */
function applyNewKeywords(categoryId, subs, keywordsBefore) {
  let moved = 0;
  subs.forEach(x => {
    const added = keywords(x.match).filter(w => !(keywordsBefore.get(x.id) || new Set()).has(w));
    if (!added.length) return;
    state.tx
      .filter(
        t => !t.k && !t.from && t.a > 0 && nameHits(added.join('|'), t.n) && (t.c !== categoryId || t.sub !== x.id),
      )
      .forEach(t => {
        t.c = categoryId;
        t.sub = x.id;
        Store.putTx(t, t.d);
        moved++;
      });
  });
  return moved;
}
function saveCategory() {
  const keywordsBefore = new Map(
    ((draft.id && catOf(draft.id).subs) || []).map(x => [x.id, new Set(keywords(x.match))]),
  );
  const subs = enteredSubcategories();
  const { id, message } = draft.id ? { id: draft.id, message: changeCategory(subs) } : addCategory(subs);
  const moved = applyNewKeywords(id, subs, keywordsBefore);
  toast(moved ? `${message}, ${moved === 1 ? 'one transaction' : `${moved} transactions`} reassigned` : message);
  Store.saveProfile();
  closeSheet();
  rerender();
}
function addSubcategoryRow() {
  draft.subs.push({ name: '', match: '' });
  document.getElementById('csubs').innerHTML = subcategoryRows();
  document.querySelector(`[data-se="name"][data-i="${draft.subs.length - 1}"]`).focus();
}
function toggleArchived() {
  const c = catOf(draft.id);
  c.archived = !c.archived;
  toast(c.archived ? `${c.name} archived` : `${c.name} active again`);
  if (state.searchCategory === c.id) state.searchCategory = 'all';
  Store.saveProfile();
  closeSheet();
  rerender();
}

registerActions({
  cat: b => openCategory(b.dataset.c),
  'cat-new': () => openCategory(null),
  csens(b) {
    draft.sens = !draft.sens;
    b.setAttribute('aria-checked', draft.sens);
  },
  cyearly: b => toggleYearly(b),
  csubadd: () => addSubcategoryRow(),
  csubdel(b) {
    draft.subs.splice(+b.dataset.i, 1);
    document.getElementById('csubs').innerHTML = subcategoryRows();
  },
  catlist: () => openCategoryList(),
});
registerUndoable({
  csave: () => saveCategory(),
  carchive: () => toggleArchived(),
});
registerInputs({
  cname(f) {
    draft.name = f.value;
    updateSaveButton();
  },
  camt(f) {
    draft.amount = f.value;
  },
  cyear(f) {
    draft.yearlyAmount = f.value;
    updateYearlyHint();
  },
  cfrom(f) {
    draft.from = f.value;
  },
  // Name and keywords of a subcategory
  cat(f) {
    if (f.dataset.se) draft.subs[+f.dataset.i][f.dataset.se] = f.value;
  },
});
