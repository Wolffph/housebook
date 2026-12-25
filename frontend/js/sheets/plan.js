/**
 * The sheet “Plan …” of an item or category: stages, one-offs, history, contracts and booking day. Also the helpers
 * that set a one-off in a plan.
 */
import { addM, CUR, monthKey, monthLabel, monthName, monthYear, ordinal, range, oneTo } from '../core/dates.js';
import { e0, e2, mean, median, parseAmount, roundCents, signed0 } from '../core/numbers.js';
import { PLAN_MONTHS, state } from '../core/state.js';
import { esc } from '../core/text.js';
import {
  contractAmount,
  contractBased,
  isExpected,
  euroAmount,
  isCat,
  isYearly,
  itemName,
  itemOf,
  laterStages,
  planFor,
  planOf,
  RHYTHM,
  stageContract,
  stageFor,
  toMonthly,
  toYearly,
} from '../model/items.js';
import { actualForItem } from '../model/matching.js';
import { livePots, potFor, potOf } from '../model/pots.js';
import { isPurchaseNote, oneOffNote } from '../model/timeline.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerChanges, registerInputs, registerUndoable } from '../ui/actions.js';
import { chartFrame, planChart } from '../ui/charts.js';
import { listRow, monthOptions } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { ico, itemIcon } from '../ui/icons.js';
import { draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/** Set a one-off {m, a, note, purchases}, at most one per month. purchases: planned purchases in it (see addToPlan) */
export function setOneOff(c, oneOff) {
  const plan = planOf(c);
  plan.outliers = plan.outliers
    .filter(x => x.m !== oneOff.m)
    .concat(oneOff)
    .sort((x, y) => x.m.localeCompare(y.m));
}
/**
 * One-off of month k with amount a instead of the previous one: planned purchases in it stay as they are. If a no longer
 * covers them, the last one is dropped.
 */
export function oneOffWith(c, k, a, note) {
  const previous = planOf(c).outliers.find(o => o.m === k) || {},
    purchases = (previous.purchases || []).slice();
  while (purchases.length && purchases.reduce((s, x) => s + x.a, 0) > a + 0.005) purchases.pop();
  return {
    m: k,
    a,
    note: note || (isPurchaseNote(previous.note) && !purchases.length ? '' : previous.note) || '',
    ...(purchases.length && { purchases }),
  };
}
/* ---------- Plan of an item or category (sheet) ---------- */
/** The contract’s later amounts (stageContract), readable in the plan sheet */
const laterText = (x, v) =>
  stageContract(x) === v
    ? laterStages(x)
        .filter(s => s.from > CUR)
        .map(s => `from ${monthYear(s.from)}: ${euroAmount(s.a)}`)
        .join(', ')
    : '';
/** Two fields side by side; stacked on narrow devices so no month gets cut off */
export const TWO_COLUMNS = 'grid-template-columns:repeat(auto-fit,minmax(170px,1fr));row-gap:0';
/** “Amount varies”: then the app suggests no plan change when a payment turns out different */
const varSwitch = x =>
  !x || !(x.contracts || []).length
    ? ''
    : `<button class="row" data-act="pvar" role="switch" aria-checked="${!!x.var}"><span class="grow"><span class="t1">Amount varies</span><span class="t2">The app then won’t suggest adjusting the plan</span></span><span class="tgl" aria-hidden="true"></span></button>`;
/** Spent in category c in month k: variable transactions, without split parts */
const spentIn = (c, k) =>
  state.tx.filter(t => monthKey(t.d) === k && t.c === c && !t.from && !t.k).reduce((s, t) => s + t.a, 0);
/** Chart in the plan sheet: two months back to a good year ahead. draft.pickedMonth: tapped month, shown below */
function planRows(c) {
  const isCategory = isCat(c),
    isIncome = !isCategory && (itemOf(c) || {}).g === 'in';
  const actualIn = k => (isCategory ? spentIn(c, k) : actualForItem(c, k));
  return {
    rows: PLAN_MONTHS.map(k => ({ k, plan: planFor(c, k), actual: k > CUR ? null : actualIn(k) })),
    selected: draft.pickedMonth,
    warn: !isIncome,
    tapAction: 'pbar',
  };
}
const planSentence = c => {
  const r = planRows(c).rows.find(x => x.k === draft.pickedMonth);
  return r
    ? `${monthYear(r.k)}: planned ${e0(r.plan)}${r.actual == null ? '' : `, ${r.k === CUR ? 'so far' : 'actual'} ${e0(r.actual)}`}`
    : 'Tap a month to see its value.';
};
const planBlock =
  c => `${chartFrame(150, planChart(planRows(c)), { aria: `Plan ${itemName(c)} from ${monthYear(PLAN_MONTHS[0])} to ${monthYear(PLAN_MONTHS[PLAN_MONTHS.length - 1])}` })}
  <div class="leg"><span><i class="dot" style="background:var(--blue-h)"></i>planned</span><span><i class="dot" style="background:var(--curve)"></i>actual</span></div><p class="mini-cap" id="pcap">${planSentence(c)}</p>`;

/** Statement at the top of the sheet: the next month, plus the first change after it */
function planSentenceTop(c) {
  const next = addM(CUR, 1),
    a = planFor(c, next),
    change = range(addM(CUR, 2), addM(CUR, 13)).find(k => Math.abs(planFor(c, k) - a) > 0.005);
  return `In ${monthName(next)} you plan ${euroAmount(roundCents(a))}${change ? `, in ${monthLabel(change)} ${euroAmount(roundCents(planFor(c, change)))}` : ''}`;
}
/** A row for deleting; the first stage stays, without a button but with the same spacing */
const deleteLine = (title, subtitle, value, button) =>
  `<div class="row"><span class="grow"><span class="t1">${title}</span>${subtitle ? `<span class="t2">${subtitle}</span>` : ''}</span><span class="amt">${value}</span>${button || '<span class="x" aria-hidden="true"></span>'}</div>`;
const deleteButton = (act, k, label) =>
  `<button class="x" data-act="${act}" data-k="${k}" aria-label="${label}">${ico('x', 18, 2)}</button>`;
function contractRow(item, c, v) {
  const n = +v.every || 1,
    later = laterText(item, v);
  const when = n > 1 ? `, next in ${monthName(range(CUR, addM(CUR, 12)).find(k => isExpected(v, k)) || v.anchor)}` : '';
  return listRow({
    t: esc(v.name),
    s: `${RHYTHM[n] || `every ${n} months`}${when}, on the ${ordinal(v.day || 1)}${v.occ ? ', occasional' : ''}${v.end ? `, until ${monthYear(v.end)}` : ''}${later ? `<br>${later}` : ''}`,
    v: +v.a ? e2(contractAmount(item, v, CUR)) : 'as planned',
    sym: itemIcon(item, v.name),
    a: `data-act="contract" data-p="${c}" data-v="${v.id}"`,
  });
}
/** The item's contracts, largest first, with the way to a new one */
function contractSection(item, c) {
  const contracts = (item.contracts || []).slice().sort((a, b) => (+b.a || 0) - (+a.a || 0));
  let title = 'No contracts yet',
    lede = 'With contracts the bank sync recognises individual payments and ticks them off.';
  if (contracts.length) {
    title = contracts.length === 1 ? 'One contract' : `${contracts.length} contracts`;
    lede = 'The bank sync recognises these payments. The plan comes from the stages.';
  }
  if (contractBased(item)) lede = 'The plan is the sum of the contracts due. The bank sync ticks them off.';
  return `<h2>${title}</h2>
  <p class="lede">${lede}</p>
  ${contracts.map(v => contractRow(item, c, v)).join('')}<button class="btn wide" data-act="contract" data-p="${c}" style="margin-top:14px">Create contract</button>`;
}
/** Booking day of the item and, for savings, the pot the money goes into */
function bookingSection(item, c) {
  const days = oneTo(31)
    .map(d => `<option value="${d}" ${d === (item.day || 1) ? 'selected' : ''}>${d} of the month</option>`)
    .join('');
  const potOptions = () =>
    livePots()
      .map(q => `<option value="${q.id}" ${potFor(c) === q.id ? 'selected' : ''}>${esc(q.name)}</option>`)
      .join('');
  return `<h2>When is it booked?</h2>
  <div class="${item.g === 'save' ? 'two' : ''}" style="${TWO_COLUMNS}"><label><span class="flabel">Booked on</span><select class="field" id="pday">${days}</select></label>
  ${
    item.g === 'save'
      ? `<label><span class="flabel">Goes into</span><select class="field" id="ppot"><option value="">no pot</option>${potOptions()}</select></label>`
      : ''
  }</div>
  ${contractBased(item) ? '' : '<p class="hint">On this day the amount appears in the balance timeline.</p>'}${varSwitch(item)}`;
}
/** The last six closed months with transactions and what was spent in the category in each */
function closedSpending(c) {
  const months = Object.keys(state.actual)
    .filter(k => k < CUR && state.tx.some(t => monthKey(t.d) === k))
    .sort()
    .slice(-6);
  return { months, spent: months.map(k => spentIn(c, k)) };
}
/** For a category: the value its spending suggests, as a button */
function suggestionSection({ months, spent }, yearly) {
  if (!(draft.suggested > 0))
    return `<h2>No suggestion yet</h2><p class="lede">Once a month with transactions is closed, the app suggests a value here.</p>`;
  return `<h2>Your spending suggests about ${e0(draft.suggested)} a ${yearly ? 'year' : 'month'}</h2>
  <p class="lede">${yearly ? 'The average times twelve' : 'The median'} of ${months.length === 1 ? 'the last closed month' : 'the closed months'}: ${months.map((k, i) => `${monthName(k)} ${e0(spent[i])}`).join(', ')}.${months.length < 6 ? ' It only becomes really reliable after six months.' : ''}</p>
  <button class="btn wide" data-act="pmed">Set ${e0(draft.suggested)} from ${monthName(addM(CUR, 1))}</button>`;
}
/** The fields for a new stage or one-off */
function changeForm(yearly) {
  const isStage = draft.mode === 'stage';
  let amountLabel = 'Amount in €',
    placeholder = 'e.g. 1,400';
  if (yearly) amountLabel = isStage ? 'Per year in €' : 'Per month in €';
  if (isStage) placeholder = yearly ? 'e.g. 1,200' : 'e.g. 350';
  return `<div class="seg-ctl" role="group" aria-label="Type of change"><button data-act="pmode" data-m="stage" aria-pressed="${isStage}">New stage</button><button data-act="pmode" data-m="out" aria-pressed="${!isStage}">One-off</button></div>
  <p class="hint">${isStage ? 'A stage applies from its month until you create a new one.' : 'A one-off applies to one month only. After that the stage continues.'}</p>
  <div class="two" style="${TWO_COLUMNS}"><label><span class="flabel">${amountLabel}</span><input class="field" id="pamt" inputmode="decimal" placeholder="${placeholder}" value="${esc(draft.amount)}"></label>
  <label><span class="flabel">${isStage ? 'Applies from' : 'Month'}</span><select class="field" id="pfrom">${monthOptions(CUR, addM(CUR, 24), draft.from)}</select></label></div>
  ${isStage ? '' : `<label><span class="flabel">Note</span><input class="field" id="pnote" placeholder="e.g. ski gear" value="${esc(draft.note)}"></label>`}
  <button class="btn primary" data-act="psave" id="psave">${isStage ? 'Save stage' : 'Save one-off'}</button>`;
}
/** The stages and one-offs of the plan, each to delete. A yearly budget shows its stages as yearly amounts */
function entryLists(c, yearly) {
  const plan = planOf(c),
    stages = plan.stages.slice().sort((a, b) => a.from.localeCompare(b.from)),
    oneOffs = plan.outliers.slice().sort((a, b) => a.m.localeCompare(b.m));
  const stageRows = stages.map((s, i) =>
    deleteLine(
      `from ${monthYear(s.from)}`,
      yearly ? `${e0(s.a)} a month` : '',
      yearly ? `${e0(toYearly(s.a))} a year` : euroAmount(s.a),
      i ? deleteButton('pdel-stage', s.from, `Delete stage from ${monthYear(s.from)}`) : '',
    ),
  );
  const oneOffRows = oneOffs.map(o =>
    deleteLine(
      monthYear(o.m),
      `${o.note ? `${esc(oneOffNote(o))}, ` : ''}${signed0(o.a - stageFor(c, o.m))} vs. stage`,
      euroAmount(o.a),
      deleteButton('pdel-out', o.m, `Delete one-off ${monthYear(o.m)}`),
    ),
  );
  return `<h2>${stages.length === 1 ? 'One stage' : `${stages.length} stages`}</h2>
  ${stageRows.join('')}
  ${oneOffs.length ? `<h2>One-offs</h2>${oneOffRows.join('')}` : ''}`;
}
export function openPlan(c) {
  // Yearly budget: stages as a yearly amount, stored as a twelfth; one-offs stay monthly amounts
  const isCategory = isCat(c),
    yearly = isCategory && isYearly(c),
    next = addM(CUR, 1);
  const closed = closedSpending(c);
  setDraft(
    draft && draft.type === 'plan' && draft.c === c
      ? draft
      : { type: 'plan', c, mode: 'stage', from: next, amount: '', note: '' },
  );
  // For a yearly budget the average times twelve: with rare purchases the median would mostly be 0
  draft.suggested = yearly
    ? Math.round((mean(closed.spent) * 12) / 10) * 10
    : Math.round(median(closed.spent) / 10) * 10;
  const item = !isCategory && itemOf(c);
  const contracts = item ? contractSection(item, c) : '',
    booking = item ? bookingSection(item, c) : '';
  const title = head(`Plan ${esc(itemName(c))}`, 'Done');
  if (contractBased(item)) {
    showSheet(
      `${title}<h2 class="statement">${planSentenceTop(c)}</h2>${contracts}<h2>History</h2>${planBlock(c)}${booking}`,
    );
    return;
  }
  showSheet(`${title}
  <h2 class="statement">${yearly ? `From ${monthName(next)} you have ${e0(toYearly(stageFor(c, next)))} a year, that’s ${e0(stageFor(c, next))} a month` : planSentenceTop(c)}</h2>
  ${changeForm(yearly)}
  <h2>History</h2>${planBlock(c)}
  ${entryLists(c, yearly)}
  ${isCategory ? suggestionSection(closed, yearly) : ''}
  ${contracts}${booking}`);
  updatePlanBtn();
}
function updatePlanBtn() {
  const b = document.getElementById('psave');
  if (b) b.disabled = !(parseAmount(draft.amount) > 0 || draft.amount.trim() === '0');
}
function savePlan() {
  const plan = planOf(draft.c),
    a = parseAmount(draft.amount),
    k = draft.from,
    yearly = isCat(draft.c) && isYearly(draft.c);
  if (draft.mode === 'stage') {
    plan.stages = plan.stages.filter(s => s.from !== k).concat({ from: k, a: yearly ? toMonthly(a) : a });
    toast(`${itemName(draft.c)}: ${e0(a)}${yearly ? ' a year' : ''} from ${monthYear(k)}`);
  } else {
    setOneOff(draft.c, oneOffWith(draft.c, k, a, draft.note.trim()));
    toast(`One-off ${monthYear(k)}: ${e0(a)}`);
  }
  draft.amount = '';
  draft.note = '';
  Store.saveProfile();
  openPlan(draft.c);
  rerender();
}

/** Take over the suggested value as a new stage from next month and show the save button */
function useSuggestion() {
  draft.mode = 'stage';
  draft.from = addM(CUR, 1);
  draft.amount = String(draft.suggested);
  openPlan(draft.c);
  setTimeout(() => document.getElementById('psave').scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
}
/** “Amount varies” on or off */
function toggleVaries(button) {
  const item = itemOf(draft.c);
  item.var = !item.var;
  button.setAttribute('aria-checked', item.var);
  Store.saveProfile();
  toast(item.var ? `${item.name}: amount varies` : `${item.name}: fixed amount`);
  rerender();
}
/** Delete a stage or one-off: save, redraw the sheet and the page */
function deleteEntry(message) {
  toast(message);
  Store.saveProfile();
  openPlan(draft.c);
  rerender();
}

registerActions({
  pbar(b) {
    draft.pickedMonth = b.dataset.k;
    sheetEl.querySelector('.chart svg').innerHTML = planChart(planRows(draft.c));
    document.getElementById('pcap').textContent = planSentence(draft.c);
  },
  plan(b) {
    setDraft(null);
    openPlan(b.dataset.c);
  },
  pmode(b) {
    draft.mode = b.dataset.m;
    openPlan(draft.c);
  },
  pmed: () => useSuggestion(),
  pvar: b => toggleVaries(b),
});
registerUndoable({
  psave: () => savePlan(),
  'pdel-stage'(b) {
    planOf(draft.c).stages = planOf(draft.c).stages.filter(s => s.from !== b.dataset.k);
    deleteEntry('Stage deleted');
  },
  'pdel-out'(b) {
    planOf(draft.c).outliers = planOf(draft.c).outliers.filter(o => o.m !== b.dataset.k);
    deleteEntry('One-off deleted');
  },
});
registerInputs({
  pamt(f) {
    draft.amount = f.value;
    updatePlanBtn();
  },
  pnote(f) {
    draft.note = f.value;
  },
  pfrom(f) {
    draft.from = f.value;
  },
});
registerChanges({
  pday(f) {
    itemOf(draft.c).day = +f.value;
    Store.saveProfile();
    toast(`${itemName(draft.c)} is booked on day ${f.value}.`);
    rerender();
  },
  ppot(f) {
    itemOf(draft.c).pot = f.value || null;
    Store.saveProfile();
    toast(f.value ? `${itemName(draft.c)} goes into ${potOf(f.value).name}` : `${itemName(draft.c)} goes into no pot`);
    rerender();
  },
});
