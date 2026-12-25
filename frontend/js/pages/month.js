/**
 * Month page: Budget or Cash flow (cash-flow.js). Both have a number and a sentence at the top and a bar at the bottom
 * showing what is left over each month. Budget shows a ring per category, below it the transactions and everything you
 * need less often.
 */
import {
  addM,
  CUR,
  DAY,
  DAYS_THIS_MONTH,
  daysInMonth,
  formatLongDay,
  monthKey,
  monthLabel,
  monthName,
  monthYear,
  MONTH_SHORT,
  ordinal,
  range,
} from '../core/dates.js';
import { inputAmount, e0, nf0, parseAmount, roundTo100, signed0, sum } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { capitalise, esc } from '../core/text.js';
import {
  accountEnd,
  endBalance,
  forecast,
  lastBal,
  model,
  planCompare,
  projectMonthEnd,
  shift,
  shiftItems,
} from '../model/forecast.js';
import { isClosed } from '../model/items.js';
import { pendingKind } from '../model/pending.js';
import { leftover, buildTimeline } from '../model/timeline.js';
import { upcomingByCat, upcomingMatch, upcomingMonth } from '../model/upcoming.js';
import { potentials, subscriptionList } from '../model/potentials.js';
import { render, rerender } from '../router.js';
import { contractStatus, fixedSentence } from '../sheets/fixed-costs.js';
import { compareGroups } from '../sheets/forecast.js';
import { breakdownSummary } from '../sheets/insights.js';
import { isShiftable } from '../sheets/shift-budget.js';
import { tripStats } from '../sheets/trips.js';
import { upcomingRow } from '../sheets/upcoming.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { textWidth } from '../ui/charts.js';
import {
  categoryFigures,
  dayList,
  monthEndCondition,
  heroNumber,
  listRow,
  masthead,
  newestFirst,
  notice,
  planDifferenceText,
  roundButton,
  topBar,
  transferRow,
  txAmount,
  txRow,
  comparisonPendingText,
} from '../ui/components.js';
import { view } from '../ui/dom.js';
import { categoryIcon, ico, tone } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { flowPart, PLAN_OPEN } from './cash-flow.js';
import { makeReview, reviewCard } from './review.js';
import { yearFor } from './year.js';

/** Months you can page through: from the oldest data up to twelve months ahead */
export function monthBounds() {
  const months = state.tx
    .map(t => monthKey(t.d))
    .concat(Object.keys(state.actual), [addM(CUR, -2)])
    .sort();
  return [months[0], addM(CUR, 12)];
}
/** The chosen month as a select: the text is what you see, the native select lies invisibly on top */
export function monthSelect(text) {
  const [first, last] = monthBounds();
  return `<label class="month-picker"><span>${text}</span>${ico('down', 14, 2)}<select id="month-picker" aria-label="Month">${range(
    first,
    last,
  )
    .map(m => `<option value="${m}"${m === state.month ? ' selected' : ''}>${monthYear(m)}</option>`)
    .join('')}</select></label>`;
}
/** For swiping and VoiceOver: not visible but there (router.js clicks them) */
export function pageButtons() {
  const [first, last] = monthBounds(),
    k = state.month;
  return `<button class="sr-only" data-act="mprev" aria-label="Previous month" ${k <= first ? 'disabled' : ''}></button><button class="sr-only" data-act="mnext" aria-label="Next month" ${k >= last ? 'disabled' : ''}></button>`;
}

/* ---------- The page ---------- */
/**
 * Budget or cash flow: the month and the choice between the two at the top. Next to another month a button leads back
 * to today; if there isn’t room beside the segment (185 px, narrow 165), the month is shown abbreviated.
 */
export function monthPage(arg) {
  const isFlow = arg === 'flow',
    k = state.month,
    isCurrent = k === CUR,
    width = document.documentElement.clientWidth,
    yearSuffix = k.slice(0, 4) === CUR.slice(0, 4) ? '' : ` ${k.slice(0, 4)}`;
  const space = Math.min(440, width - 40) - (width < 390 ? 173 : 193) - (isCurrent ? 19 : 63),
    name =
      (textWidth(monthName(k) + yearSuffix, true) * 17) / 15 <= space
        ? monthName(k) + yearSuffix
        : MONTH_SHORT[+k.slice(5) - 1] + yearSuffix;
  const viewSwitch = `<div class="seg-ctl narrow" role="group" aria-label="View">${[
    ['', 'Budget'],
    ['flow', 'Cash flow'],
  ]
    .map(
      ([v, n]) =>
        `<button data-act="monthView" data-v="${v}" aria-pressed="${(v === 'flow') === isFlow}">${n}</button>`,
    )
    .join('')}</div>`;
  const header = topBar(
    `<span class="month-row">${monthSelect(name)}${isCurrent ? '' : roundButton('undo', 'Today', 'data-act="mtoday"')}</span>${pageButtons()}`,
    viewSwitch,
  );
  if (!isFlow) return header + budgetView(k);
  const part = flowPart(k);
  return `${header}${masthead(part.headline, part.sentence, { id: 'plan-head' })}${part.upper}${monthBar(k)}${part.lowerPart}`;
}
/**
 * What stays in the account from each month, one bar per month from the previous month up to twelve months ahead;
 * further back, the bar is shifted around that month. Also shown under the cash flow.
 */
function monthBar(k) {
  const timeline = buildTimeline(),
    [first] = monthBounds(),
    previous = addM(CUR, -1),
    start = k < previous ? [addM(k, -1), first].sort()[1] : previous;
  const bars = range(start, addM(start, 13)).map(m => ({ m, v: leftover(m, timeline) })),
    max = Math.max(1, ...bars.map(x => Math.abs(x.v || 0))),
    chosen = bars.find(x => x.m === k);
  const amount = v => (v == null ? '–' : e0(v));
  return `<div class="m-bar" role="group" aria-label="What is left over each month"><p><span>Left over</span><b>${monthName(k)} ${amount(chosen ? chosen.v : leftover(k, timeline))}</b></p>
    <div>${bars
      .map(({ m, v }) => {
        const on = m === k,
          minus = v != null && Math.round(v) < 0;
        return `<button data-act="month" data-k="${m}" aria-pressed="${on}" aria-label="${monthYear(m)}: ${v == null ? 'no data' : minus ? `${e0(-v)} more out than in` : `${e0(v)} left over`}">${v == null ? '' : `<i class="${minus ? 'minus' : ''}" style="height:${Math.max(3, Math.round((Math.abs(v) / max) * 44))}px"></i>`}<span aria-hidden="true">${MONTH_SHORT[+m.slice(5) - 1][0]}</span></button>`;
      })
      .join('')}</div></div>`;
}
/* ---------- Budget ---------- */
function budgetView(k) {
  const figures = model(k),
    cats = categoryFigures(k),
    [headline, sentence] = spendingVerdict(k, figures, cats),
    isRunning = k === CUR && !isClosed(k);
  // One card above the bar, so the first screen is enough: first what is waiting. A second one goes below.
  const cards = [];
  if (k === CUR && state.pending.length)
    cards.push(
      notice({
        num: state.pending.length,
        t: state.pending.length === 1 ? 'Sort new transaction' : 'Sort new transactions',
        a: 'data-act="verify"',
      }),
    );
  const overBudget =
    isRunning && cats.filter(c => c.over && isShiftable(c)).sort((a, b) => b.spent - b.plan - (a.spent - a.plan))[0];
  if (overBudget)
    cards.push(
      notice({
        sym: 'reallocate',
        t: 'Reallocate budget',
        s: `${overBudget.name} is over budget`,
        a: `data-act="shift" data-c="${overBudget.id}"`,
      }),
    );
  const [first = '', ...further] = cards;
  return `${masthead(headline, sentence)}
  ${rings(k, cats)}
  ${first}
  ${monthBar(k)}
  ${further.join('')}
  ${budgetStatus(k, figures)}
  ${spendClose(k)}
  <section id="transactions">${spendTransactions(k)}</section>
  <section id="more">${spendMore(k)}</section>`;
}
/** Big number and sentence. Current month: what is still open in the budget, the same number as on Account (endSub) */
function spendingVerdict(k, figures, cats) {
  const spent = figures.spentVar,
    plan = figures.planVar,
    difference = spent - plan,
    upcoming = sum(upcomingByCat(k));
  const number = (v, red) => (red ? `<span class="warn">${heroNumber(v)}</span>` : heroNumber(v));
  if (k > CUR)
    return [
      number(plan),
      `planned for ${monthLabel(k)}.${upcoming >= 0.5 ? ` ${e0(upcoming)} of it is already noted as upcoming.` : ''}`,
    ];
  if (!cats.some(c => c.plan || c.spent || c.yearly) && !plan && !spent)
    return [number(0), 'No budget planned for this yet.'];
  if (k < CUR || isClosed(k))
    return Math.abs(difference) < 0.5
      ? [number(0), `${monthLabel(k)} was exactly on budget.`]
      : [
          number(Math.abs(difference), difference > 0),
          `${difference > 0 ? 'over' : 'under'} your budget in ${monthLabel(k)}.`,
        ];
  const live = projectMonthEnd(),
    open = live ? live.open : figures.open,
    days = DAYS_THIS_MONTH - DAY;
  if (open >= 1)
    return [
      number(open),
      days
        ? `left in your budget, ${e0(open / days)} a day until ${CUR.endsWith('-12') ? 'New Year’s Eve' : 'month end'}.`
        : 'left in your budget for today.',
    ];
  if (difference >= 1)
    return [
      number(difference, true),
      `over your budget, ${days ? `${days === 1 ? 'one day to go' : `${days} days to go`}` : 'today is the last day'}.`,
    ];
  return [number(0), 'Your budget is spent.'];
}
/** What a ring says in words, for VoiceOver */
function ringDescription(c, k, { full, rest, over }) {
  const budget = e0(full),
    perYear = c.yearly ? ' a year' : '';
  if (over)
    return full > 0 ? `${e0(-rest)} over the budget of ${budget}${perYear}` : `${e0(-rest)} spent with no budget`;
  if (k > CUR && !c.yearly && !c.spent) return `${e0(rest)} planned`;
  if (k < CUR) return `${e0(rest)} of ${budget} left${perYear}`;
  return `${e0(rest)} left of ${budget}${perYear}`;
}
/**
 * One ring per category: what is left, clockwise from the top. Over budget: the excess share in coral. Yearly budgets
 * measure against the year and come last. Order as in the profile, always the same.
 */
function ring(c, k) {
  const shade = tone(c.id),
    full = c.yearly ? c.perYear.budget : c.plan,
    rest = c.yearly ? (c.over ? c.perYear.left : Math.max(0, c.perYear.left)) : c.over ? c.plan - c.spent : c.free;
  const red = c.over && Math.round(rest) < 0,
    part = Math.min(1, full > 0 ? Math.abs(rest) / full : red ? 1 : 0),
    circumference = 2 * Math.PI * 27;
  const ringArc = (colour, a = '') => `<circle cx="30" cy="30" r="27" stroke="var(--${colour})"${a}/>`;
  const arc =
    part > 0.001 && (red || rest >= 0.5)
      ? ringArc(
          red ? 'warn-r' : `${shade}-2`,
          part < 0.999
            ? ` stroke-linecap="round" stroke-dasharray="${(circumference * part).toFixed(1)} ${circumference.toFixed(1)}" transform="rotate(-90 30 30)"`
            : '',
        )
      : '';
  return `<button class="ring${red ? ' over' : Math.abs(rest) < 0.5 ? ' is-empty' : ''}" data-act="category" data-c="${c.id}" data-m="${k}" aria-label="${esc(c.name)}, ${ringDescription(c, k, { full, rest, over: red })}">
    <span class="ring-dial"><svg viewBox="0 0 60 60" width="60" height="60" fill="none" stroke-width="6" aria-hidden="true">${ringArc(red ? 'warn-h' : `${shade}-1`)}${arc}</svg>${ico(categoryIcon(c.id), 25)}</span>
    <b>${e0(rest)}</b><small>${esc(c.name)}</small>${c.yearly ? '<small>per year</small>' : ''}</button>`;
}
/**
 * How much of the number above comes from yearly budgets. Their rings show the year and wouldn’t otherwise add up to
 * the headline.
 */
function yearShare(k, cats) {
  const total = f => cats.reduce((a, c) => a + f(c), 0),
    stillLeft = total(c => c.free),
    left = total(c => c.plan - c.spent),
    isRunning = k === CUR && !isClosed(k),
    when = isRunning ? 'this month' : `in ${monthName(k)}`;
  if (k > CUR) return `${when} ${e0(left)} planned`;
  return isRunning && (stillLeft >= 1 || left > -0.5)
    ? `${when} you can spend ${e0(stillLeft)}`
    : `${when} ${e0(Math.abs(left))} ${left < 0 ? 'over' : 'left'}`;
}
function rings(k, cats) {
  const empty = c => !c.spent && !(c.yearly ? c.perYear.budget : c.plan);
  const used = cats.filter(c => !empty(c)),
    year = used.filter(c => c.yearly),
    unused = cats.filter(empty);
  return `${
    used.length
      ? `<div class="rings">${used
          .filter(c => !c.yearly)
          .concat(year)
          .map(c => ring(c, k))
          .join('')}</div>`
      : ''
  }
  ${year.length ? `<p class="hint year-share">Yearly budgets, ${yearShare(k, year)}</p>` : ''}
  ${unused.length ? `<p class="hint without">No budget and no spending: ${unused.map(c => `<button class="link-btn" data-act="category" data-c="${c.id}" data-m="${k}">${esc(c.name)}</button>`).join(', ')}</p>` : ''}`;
}
/** Categories that are projected to exceed their budget: for information only, hence no coral */
function faster() {
  const cats = isClosed(CUR)
    ? []
    : categoryFigures(CUR)
        .filter(c => c.fast && !c.over && !c.yearly)
        .sort((a, b) => b.proj - b.plan - (a.proj - a.plan));
  if (!cats.length) return '';
  const sentence =
    cats
      .map((c, i) => `${esc(c.name)} ${i ? '' : 'on track for '}${e0(c.proj)} instead of ${e0(c.plan)}`)
      .slice(0, 2)
      .join(', ') + (cats.length > 2 ? ` and ${cats.length - 2} more` : '');
  return listRow({
    t: 'Faster than planned',
    s: sentence,
    a: `data-act="category" data-c="${cats[0].id}" data-m="${CUR}"`,
  });
}
/** Below the bar: what has been spent and, in the current month, how it ends and how it compares with the plan */
function budgetStatus(k, figures) {
  if (k > CUR) return '';
  const upcoming = sum(upcomingByCat(k)),
    live = k === CUR && !isClosed(k) && projectMonthEnd();
  const unconfirmed = live
    ? state.pending.filter(p => pendingKind(p) === 'var' && monthKey(p.d) === k).reduce((s, p) => s + p.a, 0)
    : 0;
  const balance =
    figures.planVar || figures.spentVar
      ? `<p class="hint">${e0(figures.spentVar)} of ${e0(figures.planVar)} spent.${upcoming >= 0.5 ? ` ${e0(upcoming)} of it is only upcoming so far.` : ''}${unconfirmed >= 0.5 ? ` ${e0(unconfirmed)} is still waiting for your confirmation.` : ''}</p>`
      : '';
  if (k !== CUR) return `<section id="balance">${balance}</section>`;
  const comparison = planCompare(CUR),
    end = accountEnd();
  return `<section id="balance">${balance}${listRow({ t: `End of ${monthName(CUR)}`, s: monthEndCondition(), v: e0(end), cls: end < 0 ? 'warn' : '', a: isClosed(CUR) ? '' : 'data-act="realinfo"' })}
  ${comparison ? listRow({ t: planDifferenceText(comparison.dev), s: `Planned: ${e0(comparison.target)}`, a: `data-act="plancmp" data-m="${CUR}"` }) : comparisonPendingText() ? listRow({ t: comparisonPendingText() }) : ''}
  ${faster()}</section>`;
}
/* ---------- Transactions ---------- */
/** Transfers of a month: one row per transfer, assembled from both halves when between two pots */
export function transfersIn(k) {
  const rows = state.potTx.filter(
      t => (t.k === 'transfer' || t.k === 'template') && monthKey(t.d) === k && Math.abs(t.a) > 0.004,
    ),
    out = [],
    used = new Set();
  rows.forEach(t => {
    if (used.has(t.id)) return;
    used.add(t.id);
    if (t.k === 'template' || t.giro) {
      out.push({ id: t.id, d: t.d, n: t.n, a: Math.abs(t.a), from: t.a > 0 ? '' : t.pot, to: t.a > 0 ? t.pot : '' });
      return;
    }
    const otherHalf = rows.find(
      x =>
        !used.has(x.id) && !x.giro && x.k === 'transfer' && x.d === t.d && x.n === t.n && Math.abs(x.a + t.a) < 0.005,
    );
    if (otherHalf) used.add(otherHalf.id);
    const source = t.a < 0 ? t : otherHalf,
      target = t.a > 0 ? t : otherHalf;
    out.push({
      id: t.id,
      d: t.d,
      n: t.n,
      a: Math.abs(t.a),
      from: source ? source.pot : '',
      to: target ? target.pot : '',
    });
  });
  return out;
}
/** Transactions without ignored ones and without the bank side of a transfer (which shows as a transfer) */
export const isVisible = t => t.k !== KIND.ignored && t.k !== KIND.transfer;
/**
 * Upcoming expenses of a month. If the bank sync already has a matching transaction, the row stays until you confirm
 * it: that way you notice a wrong match.
 */
export const upcomingFor = k => (k >= CUR && !isClosed(k) ? state.upcoming.filter(v => upcomingMonth(v) === k) : []);
export const upcomingLines = L =>
  L.sort((a, b) => a.d.localeCompare(b.d))
    .map(v => upcomingRow(v, upcomingMatch()))
    .join('');
export const FIRST_SHOWN = 12;
function spendTransactions(k) {
  const rows = state.tx
    .filter(t => monthKey(t.d) === k && isVisible(t))
    .map(t => ({ d: t.d, id: t.id, a: txAmount(t), html: txRow(t) }))
    .concat(transfersIn(k).map(x => ({ d: x.d, id: x.id, a: null, html: transferRow(x) })))
    .sort(newestFirst);
  const upcoming = upcomingFor(k),
    showAll = state.showAllTx === k || rows.length <= FIRST_SHOWN + 3;
  return `<h2>Transactions</h2>
  ${upcoming.length ? `<div class="day">Upcoming</div>${upcomingLines(upcoming)}` : ''}
  ${k >= CUR && !isClosed(k) ? '<button class="link-btn" data-act="vmnew">Add upcoming expense</button>' : ''}
  ${dayList(showAll ? rows : rows.slice(0, FIRST_SHOWN)) || `<p class="empty">${k > CUR ? 'Nothing booked yet.' : `No transactions in ${monthLabel(k)}.`}</p>`}
  ${showAll ? '' : `<button class="btn wide" data-act="spendAll" style="margin-top:14px">Show all ${rows.length}</button>`}`;
}
/* ---------- Closing a past month ---------- */
/**
 * Note on the balance of a closed month: according to the bank, or with payments that only left in the following
 * month, and without those that already left for a later month (shift)
 */
function shiftNote(k) {
  const shifted = shiftItems(k);
  if (Math.abs(shifted.reduce((s, i) => s + i.a, 0)) < 1) return 'according to the bank';
  const late = shifted.filter(i => i.late),
    early = shifted.filter(i => !i.late);
  if (!early.length)
    return late.length === 1
      ? `with ${esc(late[0].name)}, which only left on ${formatLongDay(late[0].d)}`
      : `with ${late.length} payments that only left in ${monthName(addM(k, 1))}`;
  if (!late.length)
    return early.length === 1
      ? `without ${esc(early[0].name)}, already debited on ${formatLongDay(early[0].d)} for ${monthName(early[0].m)}`
      : `without ${early.length} payments already debited for later months`;
  return `with ${shifted.length} payments from the neighbouring month netted`;
}
function closedMonth(k) {
  const name = monthLabel(k),
    comparison = planCompare(k),
    moved = shift(k),
    note = shiftNote(k),
    row = (t, v, s) => listRow({ t, s, v });
  return `<section id="month-close">${comparison ? `<h2>${planDifferenceText(comparison.dev)}</h2><p class="hint">How ${name} went against your plan.</p>${compareGroups(comparison, k)}` : ''}
    <h2>Balance at end of ${name}</h2><div id="bank-sum">${comparison ? row('Planned', e0(comparison.target)) : ''}${row('According to the bank', e0(state.actual[k]))}${Math.abs(moved) >= 1 ? row('Moved in neighbouring month', signed0(moved), capitalise(note)) : ''}
    ${comparison ? `<div class="row sum"><span class="grow">Difference</span><span class="amt ${comparison.dev < -0.5 ? 'warn' : 'plus'}">${signed0(comparison.dev)}</span></div>` : ''}</div>
    ${state.tx.some(t => monthKey(t.d) === k) ? reviewCard(k, false) : ''}</section>`;
}
/** When the bank sync will close a month that is not closed yet */
function closingExplanation(k) {
  const name = monthLabel(k);
  if (k === CUR)
    return `On 3 ${monthName(addM(k, 1))}, ${name} closes by itself once all transactions are confirmed. The app gets the balance from the bank sync.`;
  const openCount = state.pending.filter(p => p.d <= `${k}-31`).length;
  if (openCount)
    return `${openCount === 1 ? 'One transaction' : `${openCount} transactions`} from ${name} ${openCount === 1 ? ' is' : ' are'} still waiting for you. After that, the bank sync closes the month.`;
  return `The bank sync closes ${name} on its next run, morning or evening.`;
}
/** The form to close a month with the balance according to the bank */
function closeForm(k) {
  const name = monthLabel(k),
    expected = k === CUR ? accountEnd() : forecast(k),
    bankBalance = lastBal(k),
    atMonthEnd = bankBalance && +bankBalance.d.slice(8, 10) === daysInMonth(k);
  return `<section id="month-close"><h2>${k === CUR ? `You close ${name} on the ${ordinal(DAYS_THIS_MONTH)}` : `${name} is waiting to be closed`}</h2>
  <p class="sentence">${bankBalance ? `Pre-filled with the balance from the bank sync on ${formatLongDay(bankBalance.d)}${atMonthEnd ? '' : ', not from month end. Check it quickly'}. Expected in the account: ${e0(expected)}.` : `Enter the balance according to the bank. Expected in the account: ${e0(expected)}.`}</p>
  <label><span class="flabel">Balance according to the bank in €</span><input class="field" id="closebal" inputmode="decimal" placeholder="${nf0.format(Math.round(expected))}" value="${bankBalance && k < CUR ? inputAmount(bankBalance.total) : ''}"></label>
  <button class="btn wide" data-act="close-month" data-m="${k}" style="margin-top:14px">Close month</button></section>`;
}
function spendClose(k) {
  if (isClosed(k) && k < CUR) return closedMonth(k);
  if (k > CUR || isClosed(k)) return '';
  // Without a bank sync nothing closes by itself
  if (state.closeMan === k || !state.sync) return closeForm(k);
  if (k === CUR) return `<p class="small-part">${closingExplanation(k)}</p>`;
  return `<section id="month-close"><h2>${monthLabel(k)} is still open</h2><p class="sentence">${closingExplanation(k)}</p><button class="link-btn" data-act="closeman" data-m="${k}">Close it yourself</button></section>`;
}
/* ---------- More about your spending: each row names the key figure and opens a sheet ---------- */
function potentialSummary({ savings, slack, n, list }) {
  if (savings > 0) return `about ${e0(roundTo100(savings))} a year`;
  if (slack > 0) return `your plan has about ${e0(roundTo100(slack))} of room a year`;
  if (n < 3) return 'not enough data yet';
  if (!list.length) return 'nothing to free up right now';
  return list.length === 1 ? 'one note' : `${list.length} notes`;
}
function spendMore(k) {
  const contracts = contractStatus(k),
    subscriptions = subscriptionList(),
    trips = tripStats(),
    potential = potentials(),
    planMonth = k > CUR ? k : addM(CUR, 1);
  return `<h2>More about your spending</h2><div class="group">
  ${contracts ? listRow({ t: 'Contracts', s: fixedSentence(contracts, k), sym: 'receipt', a: 'data-act="fixedCosts"' }) : ''}
  ${listRow({ t: 'Where your money goes', s: breakdownSummary(), sym: 'shapes', a: 'data-act="breakdown"' })}
  ${listRow({ t: 'Savings potential', s: potentialSummary(potential), sym: 'sparkle', a: 'data-act="savingTips"' })}
  ${subscriptions.length ? listRow({ t: 'Subscriptions', s: `${subscriptions.length} in total, ${e0(subscriptions.reduce((s, a) => s + a.monthly, 0))} a month`, sym: 'swap', a: 'data-act="subscriptions"' }) : ''}
  ${trips.length ? listRow({ t: 'Trips', s: `${trips.length === 1 ? 'one trip' : `${trips.length} trips`}, latest ${esc(trips[0].name)}`, sym: 'urlaub', a: 'data-act="showTrips"' }) : ''}
  ${listRow({ t: `Plan ${monthName(planMonth)}`, sym: 'pencil', a: `data-act="monthplan" data-m="${planMonth}"` })}
  ${listRow({ t: `Year ${yearFor(k)}`, sym: 'calendar', a: `data-act="year" data-y="${yearFor(k)}"` })}
  ${listRow({ t: 'Search transactions', sym: 'search', a: 'data-act="searchOpen"' })}</div>`;
}

function turnMonth(step) {
  const [first, last] = monthBounds(),
    month = addM(state.month, step);
  if (month < first || month > last) return;
  state.month = month;
  render(state.route, false, step < 0 ? 'prev' : 'next');
}

registerActions({
  // The choice is part of the address but not a new step back
  monthView(b) {
    state.arg = b.dataset.v;
    history.replaceState(null, '', b.dataset.v ? '#month/flow' : '#month');
    PLAN_OPEN.clear();
    rerender();
  },
  // Tap in the bar: redraw once without jumping to the top
  month(b) {
    const k = b.dataset.k;
    state.month = k;
    rerender();
    const next = view.querySelector(`.m-bar [data-k="${k}"]`);
    if (next) next.focus({ preventScroll: true });
  },
  spendAll() {
    state.showAllTx = state.month;
    rerender();
  },
  mprev: () => turnMonth(-1),
  mnext: () => turnMonth(1),
  mtoday() {
    const dir = state.month < CUR ? 'next' : 'prev';
    state.month = CUR;
    render(state.route, false, dir);
  },
  closeman(b) {
    state.closeMan = b.dataset.m;
    rerender();
    setTimeout(() => {
      const f = document.getElementById('closebal');
      if (f) f.focus();
    }, 100);
  },
});
registerUndoable({
  'close-month'(b) {
    const k = b.dataset.m,
      entered = parseAmount(document.getElementById('closebal').value);
    if (!document.getElementById('closebal').value.trim()) {
      toast('First enter the balance according to the bank');
      return;
    }
    const balance = () => (k === CUR ? accountEnd() : isClosed(k) ? endBalance(k) : forecast(k)),
      forecastBefore = balance();
    state.actual[k] = entered;
    delete state.dismissed[`rv:${k}`];
    Store.saveProfile();
    toast(`${monthName(k)} closed, ${signed0(balance() - forecastBefore)} vs forecast`);
    rerender();
    if (k < CUR && state.tx.some(t => monthKey(t.d) === k)) makeReview(k, true);
  },
});
registerInputs({
  'month-picker'(f) {
    if (f.value === state.month) return;
    const dir = f.value < state.month ? 'prev' : 'next';
    state.month = f.value;
    render(state.route, false, dir);
  },
});
