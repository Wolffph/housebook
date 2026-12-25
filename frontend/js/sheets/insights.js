/** Sheets opened from Month: where the money goes, savings potential and subscriptions. Also the savings rate. */
import { addM, CUR, monthKey, monthLabel, monthName, MONTH_SHORT, range } from '../core/dates.js';
import { e0, e2, formatWhole, pct, roundTo100 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { lastClosed, model } from '../model/forecast.js';
import {
  catName,
  catOf,
  dataStart,
  euroAmount,
  isClosed,
  isSensitive,
  itemName,
  planFor,
  planOf,
  toYearly,
} from '../model/items.js';
import { followsBank, merchantOf } from '../model/matching.js';
import { potentials, subscriptionList } from '../model/potentials.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerChanges, registerUndoable } from '../ui/actions.js';
import { columns, chartFrame } from '../ui/charts.js';
import { heroNumber, iconTile, listRow, masthead, monoTile } from '../ui/components.js';
import { categoryIcon, tone } from '../ui/icons.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { openMonthPlan } from './month-plan.js';
import { openTrips } from './trips.js';

/* ---------- Where your money goes ----------
state.insightsRange: 'm' month, 'q' 3 months, 'y' 12 months, up to the chosen month (never in the future).
state.anaCat: expanded category */
const periodEnd = () => (state.month > CUR ? CUR : state.month);
export const periodMonths = () => {
  const period = state.insightsRange || 'm',
    end = periodEnd();
  return period === 'm' ? [end] : range(addM(end, period === 'q' ? -2 : -11), end);
};
export const spendIn = months => state.tx.filter(t => months.includes(monthKey(t.d)) && !t.k && !t.from);
/** Totals per group as {id, v: sum, n: count}, largest first */
export const totalsBy = (transactions, keyOf) => {
  const sums = new Map();
  transactions.forEach(t => {
    const key = keyOf(t),
      sum = sums.get(key) || { v: 0, n: 0 };
    sum.v += t.a;
    sum.n++;
    sums.set(key, sum);
  });
  return [...sums].map(([id, o]) => ({ id, ...o })).sort((a, b) => b.v - a.v);
};
const merchantLabel = t => (t.n || '').trim() || 'No name';
/** Subtext of the “Where your money goes” row under Month */
export function breakdownSummary() {
  const k = periodEnd(),
    top = totalsBy(spendIn([k]), t => t.c)[0];
  return top && top.v > 0.5
    ? `${esc(catName(top.id))} the most, ${e0(top.v)} in ${monthLabel(k)}`
    : `No spending yet in ${monthLabel(k)}`;
}
function merchantRow(name, sum) {
  return listRow({
    t: esc(name),
    s: sum.n === 1 ? 'once' : `${sum.n} times`,
    v: e0(sum.v),
    mono: name,
    a: name === 'No name' ? '' : `data-act="merchant" data-m="${esc(merchantOf(name))}"`,
    noChevron: true,
  });
}
/** Below an expanded category: subcategories, the three largest merchants and the way to the category page */
function categoryDetail(c, transactions) {
  const subs = catOf(c.id).subs || [],
    bySub = subs
      .map(sub => ({ name: sub.name, v: transactions.filter(t => t.sub === sub.id).reduce((s, t) => s + t.a, 0) }))
      .filter(x => x.v > 0.5);
  const rest = c.v - bySub.reduce((s, x) => s + x.v, 0);
  if (rest > 0.5 && bySub.length) bySub.push({ name: 'No subcategory', v: rest });
  const top = totalsBy(transactions, merchantLabel)
    .filter(merchant => merchant.v > 0.5)
    .slice(0, 3);
  return `<div class="detail">${
    bySub.length
      ? `<div class="day">Subcategories</div>${bySub
          .sort((a, b) => b.v - a.v)
          .map(x => listRow({ t: esc(x.name), v: e0(x.v) }))
          .join('')}`
      : ''
  }
    ${top.length ? `<div class="day">Top merchants</div>${top.map(x => merchantRow(x.id, x)).join('')}` : ''}
    <button class="link-btn" data-act="category" data-c="${c.id}" data-m="${periodEnd()}">Go to category ${esc(catName(c.id))}</button></div>`;
}
export function openBreakdown() {
  const period = state.insightsRange || 'm',
    months = periodMonths(),
    end = periodEnd(),
    transactions = spendIn(months);
  const cats = totalsBy(transactions, t => t.c).filter(c => Math.abs(c.v) > 0.5),
    total = cats.reduce((sum, c) => sum + c.v, 0),
    max = Math.max(1, ...cats.map(c => c.v));
  const sentence =
    period === 'm'
      ? `spent in ${monthLabel(end)}.`
      : period === 'q'
        ? `spent since ${monthLabel(months[0])}.`
        : 'spent over twelve months.';
  // More refunded than spent: lowers the total and has no bar
  const list = cats
    .map(c => {
      const open = state.anaCat === c.id;
      return `<button class="share" data-act="breakdownCat" data-c="${c.id}" aria-expanded="${open}">${iconTile(categoryIcon(c.id), tone(c.id))}<span>${esc(catName(c.id))}</span><b>${c.v > 0 ? e0(c.v) : `+${e0(-c.v)} refunded`}</b><em aria-hidden="true"><i style="width:${(Math.max(0, c.v / max) * 100).toFixed(1)}%;background:var(--${tone(c.id)}-2)"></i></em></button>${
        open
          ? categoryDetail(
              c,
              transactions.filter(t => t.c === c.id),
            )
          : ''
      }`;
    })
    .join('');
  const topMerchants = totalsBy(transactions, merchantLabel)
    .filter(merchant => merchant.v > 0.5)
    .slice(0, 6);
  setDraft({ type: 'breakdown', fresh: openBreakdown });
  showSheet(`${head('Where your money goes', 'Done')}
  <div class="seg-ctl" role="group" aria-label="Period">${[
    ['m', 'Month'],
    ['q', '3 months'],
    ['y', '12 months'],
  ]
    .map(([r, l]) => `<button data-act="breakdownPeriod" data-r="${r}" aria-pressed="${period === r}">${l}</button>`)
    .join('')}</div>
  ${
    cats.length
      ? `${masthead(heroNumber(total), sentence)}<p class="hint">Tap a category to see where it went.</p>${list}`
      : masthead(
          heroNumber(0),
          `No spending yet ${period === 'm' ? `in ${monthLabel(end)}` : `since ${monthLabel(months[0])}`}.`,
        )
  }
  ${topMerchants.length ? `<h2>Where most of it goes</h2>${topMerchants.map(x => merchantRow(x.id, x)).join('')}` : ''}
  ${monthlyHistory(period === 'y' ? 12 : 6)}
  ${incomeFlow(months, period)}`);
}
/** Spending per month against the budget */
function monthlyHistory(count) {
  const end = periodEnd(),
    from = [addM(end, 1 - count), dataStart() < end ? dataStart() : end].sort()[1],
    months = range(from, end);
  if (months.length < 2) return '';
  const rows = months.map(k => {
    const v = spendIn([k]).reduce((s, t) => s + t.a, 0);
    return {
      k,
      v,
      warn: v > model(k).planVar + 0.5,
      ...(months.length > 8 ? { t: MONTH_SHORT[+k.slice(5) - 1][0] } : {}),
    };
  });
  const budget = model(end).planVar,
    max = Math.max(...rows.map(r => r.v));
  return `<h2>Per month</h2>${chartFrame(
    190,
    columns({
      rows,
      selected: end,
      refLine: budget > 0 ? { v: budget, t: `Budget ${e0(budget)}` } : null,
      // With many columns, label only the highest and the selected one, otherwise the numbers collide
      label: r => (months.length <= 6 || r.k === end || r.v === max ? formatWhole(r.v) : ''),
    }),
    { aria: `Spending per month: ${rows.map(r => `${monthName(r.k)} ${e0(r.v)}`).join(', ')}` },
  )}`;
}
/** Income and where it goes */
function incomeFlow(months, period) {
  const models = months.map(k => model(k)),
    inc = models.reduce((s, x) => s + x.income, 0);
  if (!(inc > 0)) return '';
  const share = f => models.reduce((s, x) => s + x[f], 0) / inc,
    fix = share('fix'),
    save = share('save'),
    removed = share('spentVar'),
    left = 1 - fix - save - removed;
  return `<h2>Where your income goes</h2><p class="sentence">${pct(fix)} goes to fixed costs, ${pct(save)} to savings and ${pct(removed)} to variable spending. ${left >= 0 ? `${pct(left)} is left over.` : `That’s ${pct(-left)} more than comes in.`}</p>
  <p class="hint">Variable spending as booked, the rest as planned or according to the bank.${months.includes(CUR) && !isClosed(CUR) ? ` ${monthName(CUR)} is still running${period === 'm' ? '' : ' and is included'}.` : ''}</p>`;
}
/* ---------- Savings rate: savings ÷ income, last 12 months ----------
Closed months according to the bank (model() uses bank figures there), the current month as planned. Months without
data are left out: before the start, the start month and closed months with no item transaction (only the plan would
show there). The average is weighted by income (total savings ÷ total income) and uses only months according to the
bank. */
export function savingsRate() {
  const rows = range(addM(CUR, -11), CUR)
    .filter(k => followsBank(k) || (k === CUR && !isClosed(k)))
    .map(k => {
      const x = model(k);
      return { k, inc: x.income, save: x.save, rate: x.income > 0 ? x.save / x.income : null, plan: !followsBank(k) };
    })
    .filter(r => r.rate != null);
  const actual = rows.filter(r => !r.plan),
    inc = actual.reduce((s, r) => s + r.inc, 0);
  return {
    rows,
    avg: actual.length && inc > 0 ? actual.reduce((s, r) => s + r.save, 0) / inc : null,
    n: actual.length,
  };
}
/** The bundled “Plan too high” note: “Plan month” for next month, its categories pre-filled with the targets */
export function openTooHighPlan() {
  const p = potentials().list.find(x => x.type === 'plansTooHigh');
  if (!p) return;
  openMonthPlan(addM(CUR, 1), {
    vals: Object.fromEntries(p.categories.map(i => [i.c, i.target])),
    keys: p.categories.map(i => i.key),
    why: p.text,
  });
}
/* ---------- Savings potential sheet ---------- */
const KIND_LABEL = { savings: 'Savings potential', slack: 'Room in the plan', '': 'Other notes' };
const GROUP_SENTENCE = {
  savings: 'Real money: spend less, cancel subscriptions, check contracts that got dearer.',
  slack: 'Your plan is above your spending. Lowering it saves no money, but makes the buffer more honest.',
  '': '',
};
export function openSavingsPotential() {
  const report = potentials();
  setDraft({ type: 'info' });
  // Tile: the category of the note in its colour, otherwise the symbol for its type
  const row = p =>
    listRow({
      t: p.text,
      ...(p.cat
        ? { sym: categoryIcon(p.cat), tone: tone(p.cat) }
        : { sym: p.type === 'subscriptions' ? 'swap' : p.type === 'plansTooHigh' ? 'shapes' : 'sparkle' }),
      s: p.categories
        ? p.categories.map(i => `${esc(i.name)} ${formatWhole(i.cur)} → ${e0(i.target)}`).join(', ')
        : p.link,
      v: p.amtLabel || e0(p.perYear),
      v2: p.amtLabel ? '' : 'a year',
      a: `data-act="potsel" data-k="${p.key}"`,
    });
  const section = kind => {
    const notes = report.list.filter(p => p.kind === kind);
    if (!notes.length) return '';
    const total = kind === 'savings' ? report.savings : kind === 'slack' ? report.slack : 0;
    return `<h2>${KIND_LABEL[kind]}${total > 0 ? `, ${e0(roundTo100(total))} a year` : ''}</h2>${GROUP_SENTENCE[kind] ? `<p class="hint">${GROUP_SENTENCE[kind]}</p>` : ''}${notes.map(row).join('')}`;
  };
  showSheet(`${head('Savings potential', 'Done')}
  <h2 class="statement">${report.head}</h2><p class="lede">${report.sub}</p>
  ${['savings', 'slack', ''].map(section).join('')}`);
}
/** Small column chart for a note: values against the plan, for the balance against the reserve */
function noteChart(chart) {
  const reference = chart.ref || 0,
    tight = chart.vals.length > 8,
    min = Math.min(...chart.vals),
    max = Math.max(...chart.vals);
  return chartFrame(
    170,
    columns({
      rows: chart.vals.map((v, i) => ({
        k: String(i),
        t: chart.labels[i],
        v,
        warn: chart.isBalance ? v < reference : reference > 0 && v > reference,
      })),
      label: r => (!tight || r.v === min || r.v === max ? formatWhole(r.v) : ''),
      refLine: reference > 0 ? { v: reference, t: chart.refLabel ?? `Plan ${e0(reference)}` } : null,
      height: 170,
    }),
    { aria: chart.labels.map((l, i) => `${l} ${e0(chart.vals[i])}`).join(', ') },
  );
}
/** The id of the option chosen for a note: the one tapped, else the first, else “leave as is” */
const chosenOption = p => state.potOpt[p.key] || (p.opts[0] ? p.opts[0].id : 'keep');
/** A note with what you can do */
function openNote(key) {
  if (key === 'abos') {
    openSubscriptions();
    return;
  }
  const p = potentials().list.find(x => x.key === key);
  if (!p) return;
  if (p.type === 'plansTooHigh') {
    openTooHighPlan();
    return;
  }
  setDraft({ type: 'info', pot: key });
  const opts = p.opts.concat({
    id: 'keep',
    label: 'Leave as is',
    hint: 'The note disappears for three months.',
    action: 'Hide note',
  });
  const selected = opts.find(o => o.id === chosenOption(p)) || opts[0];
  showSheet(`${head(p.tag, 'Done')}
  <h2 class="statement">${p.text}</h2><p class="lede">${p.detail}</p>
  ${p.chart ? noteChart(p.chart) : ''}
  <h2>What you can do</h2>
  <div class="opts" role="radiogroup">${opts.map(o => `<label class="opt"><input type="radio" name="potopt" value="${o.id}" data-k="${p.key}" ${o.id === selected.id ? 'checked' : ''}><span><b>${o.label}</b><span>${o.hint}</span></span></label>`).join('')}</div>
  <button class="btn primary" data-act="potgo" data-k="${p.key}">${selected.action}</button>
  <button class="link-btn" data-act="savingTips">All notes</button>`);
}
/* ---------- Subscriptions ---------- */
export function openSubscriptions() {
  const subscriptions = subscriptionList();
  if (!subscriptions.length) {
    closeSheet();
    return;
  }
  const monthlyTotal = subscriptions.reduce((sum, x) => sum + x.monthly, 0),
    flagged = subscriptions.filter(x => state.subscriptionFlags[x.m]),
    yearly = flagged.reduce((sum, x) => sum + x.monthly, 0) * 12;
  setDraft({ type: 'info', pot: 'abos' });
  showSheet(`${head('Subscriptions', 'Done')}
  ${masthead(heroNumber(monthlyTotal), subscriptions.length === 1 ? 'a month for your subscription.' : `a month for your ${subscriptions.length} subscriptions.`)}
  <p class="lede">${flagged.length ? `${flagged.length === 1 ? 'One is' : `${flagged.length} are`} marked to cancel, saving ${e0(yearly)} a year.` : 'Mark what you want to cancel.'} You cancel with the provider.</p>
  ${subscriptions.map(x => `<div class="row with-icon">${monoTile(x.name)}<span class="grow"><span class="t1">${esc(x.name)}</span><span class="t2">${e2(x.monthly)} a month, ${esc(catName(x.cat))}</span></span><button class="chip" data-act="subscription-flag" data-m="${esc(x.m)}" aria-pressed="${!!state.subscriptionFlags[x.m]}" aria-label="${esc(x.name)}: mark to cancel">${state.subscriptionFlags[x.m] ? 'Marked' : 'Mark'}</button></div>`).join('')}
  <p class="hint">Found from payments of the same amount about every month.</p>`);
}
function applyNote(key) {
  const p = potentials().list.find(x => x.key === key);
  if (!p) return;
  const option = p.opts.find(x => x.id === chosenOption(p)),
    next = addM(CUR, 1);
  if (!option) {
    state.dismissed[key] = addM(CUR, 3);
    toast('Note hidden for three months');
  } else if (option.id === 'set' || option.id === 'depot') {
    const id = option.id === 'set' ? p.cat : 'p_depot',
      plan = planOf(id);
    plan.stages = plan.stages.filter(s => s.from < next).concat({ from: next, a: option.a });
    toast(`${itemName(id)}: from ${monthName(next)} ${e0(option.a)}`);
  } else if (option.id === 'stage') {
    const plan = planOf(option.c);
    plan.stages = plan.stages.filter(s => s.from !== next).concat({ from: next, a: option.a });
    plan.outliers = plan.outliers.filter(x => x.m !== next);
    toast(`${itemName(option.c)}: from ${monthName(next)} ${euroAmount(option.a)}`);
  } else if (option.id === 'yearly') {
    catOf(p.cat).yearly = true;
    toast(`${catName(p.cat)}: yearly budget, ${e0(toYearly(planFor(p.cat, next)))}`);
  } else if (option.id === 'once') {
    const plan = planOf('p_depot');
    plan.outliers = plan.outliers
      .filter(x => x.m !== option.m)
      .concat({ m: option.m, a: option.a, note: 'Money above the reserve' });
    toast(`${e0(option.a)} in ${monthName(option.m)} planned for investments`);
  }
  // Done: the note rests for three months, until there are enough months with the new plan
  state.dismissed[key] = addM(CUR, 3);
  delete state.potOpt[key];
  Store.saveProfile();
  closeSheet();
  rerender();
}
/** What the AI gets to see of a plain and of a sensitive transaction of the last closed month (About sheet) */
export function aiExampleRows() {
  const lastMonth = state.tx.filter(t => monthKey(t.d) === lastClosed());
  const plain =
      lastMonth.find(t => !isSensitive(t.c) && /[ ,]/.test((t.n || '').trim())) ||
      lastMonth.find(t => !isSensitive(t.c)),
    sensitive = lastMonth.find(t => isSensitive(t.c)),
    examples = [];
  if (plain) examples.push([`${esc(plain.n)}, ${e2(plain.a)}`, `${esc(merchantOf(plain.n))}, ${e2(plain.a)}`]);
  if (sensitive) examples.push([`${esc(sensitive.n)}, ${e2(sensitive.a)}`, 'monthly total only']);
  return examples.map(([original, sent]) => listRow({ t: original, s: `For the AI: ${sent}` })).join('');
}

registerActions({
  breakdown: () => openBreakdown(),
  breakdownPeriod(b) {
    state.insightsRange = b.dataset.r;
    openBreakdown();
  },
  breakdownCat(b) {
    state.anaCat = state.anaCat === b.dataset.c ? null : b.dataset.c;
    openBreakdown();
  },
  savingTips: () => openSavingsPotential(),
  subscriptions: () => openSubscriptions(),
  showTrips: () => openTrips(),
  potsel: b => openNote(b.dataset.k),
});
registerUndoable({
  potgo: b => applyNote(b.dataset.k),
  'subscription-flag'(b) {
    const m = b.dataset.m;
    if (state.subscriptionFlags[m]) delete state.subscriptionFlags[m];
    else state.subscriptionFlags[m] = true;
    Store.saveProfile();
    if (draft && draft.pot) openNote(draft.pot);
    rerender();
  },
});
registerChanges({
  potopt(f) {
    state.potOpt[f.dataset.k] = f.value;
    if (draft && draft.pot) openNote(draft.pot);
    else rerender();
  },
});
