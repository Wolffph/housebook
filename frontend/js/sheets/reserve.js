// Reserve and emergency fund: how much each should be, and the sheet to set the reserve.

import { addM, CUR, monthYear, range } from '../core/dates.js';
import { e0, inputAmount, parseAmount } from '../core/numbers.js';
import { newId, POTS, state } from '../core/state.js';
import { esc } from '../core/text.js';
import { model } from '../model/forecast.js';
import { active, itemOf } from '../model/items.js';
import { budgetLines } from '../model/matching.js';
import { livePots, potBal } from '../model/pots.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { heroNumber, listRow, masthead } from '../ui/components.js';
import { closeSheet, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/**
 * Reserve and emergency fund are two things:
 * - Reserve: always stays in the current account and covers a whole month without salary (salary arrives late or
 *   is missed once). That is fixed costs with loan instalments plus variable budget, averaged over the next twelve
 *   months; not saving rates or extra repayments, you pause those then. Rounded up to €500.
 * - Emergency fund: three months of basic needs (fixed costs with loan instalments, plus groceries, household,
 *   health, transport), four if more than a fifth of income varies. Belongs in its own pot, e.g. instant-access
 *   savings.
 */
/** Categories counted as basic needs */
const BASIC_NEEDS = ['lm', 'hd', 'gk', 'mo'];
const roundUpTo500 = v => Math.ceil(v / 500) * 500;
export const emergencyPot = () => livePots().find(p => /notgroschen|emergency fund/i.test(p.name));
/** The part of month k’s income that isn’t fixed: items marked as variable or without a contract */
const variableIncome = k =>
  budgetLines(k)
    .inc.filter(line => {
      const item = itemOf(line.id);
      return item && (item.var || !(item.contracts || []).length);
    })
    .reduce((s, line) => s + line.v, 0);
export function suggestReserve() {
  const ks = range(addM(CUR, 1), addM(CUR, 12));
  // Future extra repayments are voluntary and not part of the fixed costs
  const forecasts = ks.map(k => ({ k, figures: model(k) }));
  const costs = forecasts.map(({ k, figures }) => ({
    k,
    fixed: figures.fix,
    variable: figures.planVar,
    v: figures.fix + figures.planVar,
  }));
  const average = list => list.reduce((s, v) => s + v, 0) / list.length;
  const fixed = average(costs.map(c => c.fixed)),
    variable = average(costs.map(c => c.variable)),
    peak = costs.reduce((a, c) => (c.v > a.v ? c : a), costs[0]);
  const basicCategories = BASIC_NEEDS.filter(id => active().some(c => c.id === id));
  // Without any of these categories, take 60 % of the variable budget
  const basic = average(
    forecasts.map(({ figures }) => {
      const needs = basicCategories.length
        ? basicCategories.reduce((s, id) => s + (figures.plan[id] || 0), 0)
        : figures.planVar * 0.6;
      return figures.fix + needs;
    }),
  );
  const income = average(forecasts.map(({ figures }) => figures.income)),
    varying = average(ks.map(variableIncome));
  const months = income > 0 && varying / income > 0.2 ? 4 : 3;
  return {
    total: roundUpTo500(average(costs.map(c => c.v))),
    fixed,
    variable,
    peak,
    months,
    basic,
    emergencyTarget: roundUpTo500(months * basic),
  };
}
export function openReserve() {
  setDraft({ type: 'reserve' });
  const suggestion = suggestReserve(),
    { total, peak, months, emergencyTarget } = suggestion,
    pot = emergencyPot(),
    have = pot ? potBal(pot.id) : 0,
    sumRow = (label, value) =>
      `<div class="row sum"><span class="grow">${label}</span><span class="amt">${value}</span></div>`;
  showSheet(`${head('Reserve')}
  ${masthead(heroNumber(state.reserve), 'always stays in the current account. The reserve covers a month without salary: if it’s late or missed once, everything is still paid.')}
  <label><span class="flabel">Reserve in €</span><input class="field" id="resv" inputmode="decimal" value="${inputAmount(state.reserve)}"></label>
  <button class="btn primary" data-act="ressave">Save reserve</button>
  <h2>Suggestion ${e0(total)}</h2>
  ${listRow({ t: 'Fixed costs', s: 'with loan instalments, on average', v: e0(suggestion.fixed), sym: 'receipt', tone: 'lilac' })}${listRow({ t: 'Variable budget', s: 'on average, with one-offs', v: e0(suggestion.variable), sym: 'lm', tone: 'butter' })}${sumRow('Rounded up', e0(total))}
  <p class="hint">Saving rates and extra repayments don’t count, you pause them in such a month. The most expensive month is ${monthYear(peak.k)} at ${e0(peak.v)}.</p>
  ${total === state.reserve ? '' : `<button class="btn wide" data-act="ressuggest" data-v="${total}" style="margin-top:14px">Set reserve to ${e0(total)}</button>`}
  <h2>Emergency fund</h2>
  <p class="lede">${months === 4 ? 'Four' : 'Three'} months of basic needs${months > 3 ? ', because part of your income varies' : ''}, for job loss or a big repair. It doesn’t belong in the current account but in its own pot, e.g. instant-access savings.</p>
  ${listRow({ t: 'Basic needs a month', s: 'Fixed costs with loan instalments, groceries, household, health, transport', v: e0(suggestion.basic), sym: 'hd' })}${pot ? listRow({ t: esc(pot.name), s: have >= emergencyTarget ? 'complete' : `short by ${e0(emergencyTarget - have)}`, v: e0(have), sym: 'lock', tone: 'mint', a: `data-act="pot" data-p="${pot.id}"`, noChevron: true }) : ''}${sumRow('Emergency fund', e0(emergencyTarget))}
  ${pot ? '' : '<button class="btn wide" data-act="add-emergency-pot" style="margin-top:14px">Add “Emergency fund” pot</button>'}`);
}
function addEmergencyPot() {
  POTS.push({ id: newId('pot'), name: 'Emergency fund', icon: 'lock', nw: true });
  Store.saveProfile();
  toast('Emergency fund pot created');
  openReserve();
  rerender();
}
function saveReserve() {
  const v = parseAmount(document.getElementById('resv').value);
  if (!(v >= 0)) {
    toast('Enter an amount');
    return;
  }
  state.reserve = v;
  Store.saveProfile();
  closeSheet();
  toast(`Reserve: ${e0(v)}`);
  rerender();
}

registerActions({
  reserve: () => openReserve(),
  'add-emergency-pot': () => addEmergencyPot(),
  ressuggest(b) {
    const input = document.getElementById('resv');
    if (input) input.value = b.dataset.v;
    document.querySelector('[data-act="ressave"]').click();
  },
});
registerUndoable({
  ressave: () => saveReserve(),
});
