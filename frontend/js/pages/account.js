/**
 * Account page: balance and balance line, what is free, what needs doing, what comes next and what happened recently.
 */
import {
  addD,
  CUR,
  dLong,
  dParse,
  dShort,
  formatLongDay,
  formatShortDate,
  isoDate,
  monthKey,
  monthLabel,
  monthName,
  monthsBetween,
  onDay,
  pad2,
  TODAY,
  WEEKDAYS,
} from '../core/dates.js';
import { e0, e2, signed0 } from '../core/numbers.js';
import { appMode, state } from '../core/state.js';
import { KIND, SOURCE } from '../core/stored.js';
import { capitalise, esc } from '../core/text.js';
import { lastVisit, setLastVisit, visitKey } from '../core/visits.js';
import { ANOM, ANOM_LABEL } from '../model/anomalies.js';
import { accountEnd, bankNow } from '../model/forecast.js';
import { isClosed, itemOf } from '../model/items.js';
import { loanOf } from '../model/loans.js';
import { pendingKind } from '../model/pending.js';
import {
  freeAt,
  freeSeries,
  lowestDay,
  buildTimeline,
  setTimelineCache,
  tightReason,
  tightSpot,
  TIMELINE_MONTHS,
  TIMELINE_ONE_OFF,
} from '../model/timeline.js';
import { rerender } from '../router.js';
import { recurring } from '../sheets/contracts.js';
import { registerActions } from '../ui/actions.js';
import {
  balanceLine,
  showCrosshair,
  drawnLine,
  updateFinger,
  chartFrame,
  chartWidth,
  redrawMasthead,
  setFinger,
  svgE,
} from '../ui/charts.js';
import {
  dayList,
  heroNumber,
  iconTile,
  listRow,
  masthead,
  newestFirst,
  roundButton,
  topBar,
  transferRow,
  txAmount,
  txLabel,
  txRow,
} from '../ui/components.js';
import { view } from '../ui/dom.js';
import { categoryIcon, ico, itemIcon, loanIcon, iconForName } from '../ui/icons.js';
import { isVisible, transfersIn } from './month.js';
import { todayReview } from './review.js';
import { syncLabel } from './settings.js';
import { tasks } from './tasks.js';

const isSinceRelevant = t => !t.of && t.s !== SOURCE.manual && t.k !== KIND.transfer && t.k !== KIND.ignored;
function visit() {
  if (lastVisit) return lastVisit;
  let previous = null;
  try {
    previous = JSON.parse(localStorage.getItem(visitKey()));
  } catch {
    /* private mode */
  }
  if (!previous || !Array.isArray(previous.ids) || !isFinite(previous.t) || !previous.t) previous = null;
  const since = addD(TODAY, -60),
    seen = new Set(previous ? previous.ids : []),
    balance = accountEnd();
  const tx = state.tx.filter(t => t.d >= since && isSinceRelevant(t)),
    pending = state.pending.filter(p => p.d >= since);
  setLastVisit({
    prev: previous,
    tx: previous ? tx.filter(t => !seen.has(t.id)) : [],
    pend: previous ? pending.filter(p => !seen.has(p.id)) : [],
    diff: previous && previous.m === CUR && Number.isFinite(previous.account) ? balance - previous.account : 0,
  });
  try {
    localStorage.setItem(
      visitKey(),
      JSON.stringify({ t: Date.now(), m: CUR, account: balance, ids: tx.concat(pending).map(x => x.id) }),
    );
  } catch {
    /* private mode */
  }
  return lastVisit;
}
function sinceLabel(ms) {
  const d = new Date(ms),
    day = isoDate(d),
    daysAgo = Math.round((dParse(TODAY) - dParse(day)) / 864e5);
  if (day === TODAY) return `Since today ${d.getHours()}:${pad2(d.getMinutes())}`;
  if (daysAgo === 1) return 'Since yesterday';
  return daysAgo < 7 ? `Since ${WEEKDAYS[d.getDay()]}` : `Since ${dShort(day)}`;
}
/** One or two sentences on what has happened since the last visit */
function sinceSentence() {
  const visitData = visit();
  if (!visitData.prev) return '';
  // What has been confirmed since is no longer open; it still counts as a new transaction
  const open = visitData.pend.filter(p => state.pending.some(x => x.id === p.id));
  const n = visitData.tx.length + visitData.pend.length;
  if (!n && Math.abs(visitData.diff) < 1) return '';
  const spent =
    visitData.tx.filter(t => !t.k).reduce((s, t) => s + t.a, 0) +
    visitData.pend.filter(p => pendingKind(p) === 'var').reduce((s, p) => s + p.a, 0);
  const lines = [];
  if (n)
    lines.push(
      `${sinceLabel(visitData.prev.t)} ${n === 1 ? 'one new transaction' : `${n} new transactions`}${spent >= 0.5 ? `, ${e0(spent)} spent` : ''}${open.length ? `, ${open.length === 1 ? 'one' : open.length} to confirm` : ''}.`,
    );
  if (Math.abs(visitData.diff) >= 1)
    lines.push(
      `By the end of ${monthName(CUR)}, there’ll be ${e0(Math.abs(visitData.diff))} ${visitData.diff < 0 ? 'less' : 'more'} in the account.`,
    );
  return `<p class="sentence since">${lines.join(' ')}</p>`;
}
/*
 * accountChart: the drawn chart {timeline, tight, months, from, to}. state.timeSpan: how many months the chart shows
 * (1, 3, 12), state.day: selected day (index). lastPurchase: the purchase last planned in “Can I?” {d, c, name} since
 * the app loaded; listing: the list below still shows its month.
 */
export let accountChart = null;
let lastPurchase = null;
const TIME_SPANS = [
  [1, '5 weeks'],
  [3, '3 months'],
  [12, '1 year'],
];
/** The next days on which money really comes in */
const paydaysFrom = timeline =>
  [...new Set(timeline.paydays)].filter(
    i => i > timeline.today && timeline.paymentsOn(i).some(e => e.entryType === 'incoming'),
  );
/**
 * What the chart shows over 1, 3 or 12 months: from day a to day b; high and low are searched up to ending. Five weeks
 * reach to shortly after the payday after next, which itself no longer counts.
 */
function timeWindow(timeline, months) {
  const { today, monthEnds, historyStart } = timeline;
  if (months === 12) return { a: today, b: monthEnds[12], ending: monthEnds[12] };
  if (months === 3) {
    const b = monthEnds[3] + 7;
    return { a: Math.max(historyStart, today - 11), b, ending: b };
  }
  const a = Math.max(historyStart, today - 5),
    secondPayday = paydaysFrom(timeline)[1],
    b = Math.max(secondPayday != null ? secondPayday + 1 : 0, today + 30);
  return { a, b, ending: secondPayday != null ? secondPayday - 1 : b };
}
/**
 * Planned purchases in the timeline. One-offs without a purchase sit at the start of the month (month) and don’t
 * count.
 */
function plannedPurchases(timeline, to) {
  const out = [];
  for (let i = timeline.today + 1; i <= to; i++)
    timeline.paymentsOn(i).forEach(e => {
      if (e.entryType === 'onceOnly' && e.a < 0 && (!e.monthOnly || monthKey(timeline.days[i]) === CUR))
        out.push({ i, a: -e.a, name: e.name, c: e.c });
    });
  return out;
}
/** The just planned purchase as it appears in the timeline */
function newPurchase(timeline) {
  if (!lastPurchase) return null;
  return (
    plannedPurchases(timeline, timeline.monthEnds[TIMELINE_MONTHS]).find(
      p => p.c === lastPurchase.c && monthKey(timeline.days[p.i]) === monthKey(lastPurchase.d),
    ) || null
  );
}
/** After adding to the plan: if the purchase lies outside the chart, switch to the shortest range that shows it */
export function rememberPurchase(d, c, name) {
  lastPurchase = { d, c, name, listing: true };
  setTimelineCache({});
  const timeline = buildTimeline(),
    found = newPurchase(timeline);
  setTimelineCache(null);
  if (found) {
    const reaches = m => found.i <= timeWindow(timeline, m).b;
    if (!reaches(state.timeSpan || 1)) state.timeSpan = [1, 3, 12].find(reaches) || 12;
  }
}
/** The largest income of a day is called “salary” in sentences if it is set up that way */
function incomingWord(timeline, i) {
  const largest = timeline
    .paymentsOn(i)
    .filter(e => e.entryType === 'incoming')
    .sort((a, b) => b.a - a.a)[0];
  if (!largest) return 'Income';
  const p = itemOf(largest.p);
  return /gehalt|lohn|salary|\bwages?\b|\bpay\b/i.test(`${largest.name} ${p ? p.name : ''}`) ? 'Salary' : 'Income';
}
export function accountPage() {
  const timeline = buildTimeline(),
    tight = tightSpot(timeline);
  state.day = null;
  // If the tightest point lies beyond what the short chart covers, show the year straight away
  const months = state.timeSpan || (tight && tight.i > timeWindow(timeline, 1).b ? 12 : 1),
    { a, b, ending: end } = timeWindow(timeline, months);
  accountChart = { timeline, tight, months, from: a, to: b };
  setFinger({
    min: a,
    max: b,
    isSelected: () => state.day != null,
    current: () => state.day ?? timeline.today,
    indexAt: x => Math.round(a + ((x - drawnLine.x0) / (chartWidth() - drawnLine.x0)) * (b - a)),
    select: i => {
      if (lastPurchase) lastPurchase.listing = false;
      state.day = i;
      accountDay();
    },
    valueText: () =>
      `${dLong(timeline.days[state.day ?? timeline.today])}, ${e0(timeline.balances[state.day ?? timeline.today])}`,
  });
  const marks = plannedPurchases(timeline, b);
  const chart = balanceLine({
    L: timeline,
    a,
    b,
    height: 226,
    ending: end,
    purchaseMarks: marks,
    year: months === 12,
    rings: !(months === 3 && marks.length),
  });
  return `${accountTopLine()}${accountHeader()}
  ${chartFrame(226, chart, { finger: 'Choose day' })}
  <div class="choice" role="group" aria-label="Range">${TIME_SPANS.map(([m, t]) => `<button data-act="timeSpan" data-n="${m}" aria-pressed="${m === months}">${t}</button>`).join('')}</div>
  ${freeCard(timeline)}
  ${accountTasks()}
  <section id="account-upcoming">${accountUpcoming()}</section>
  ${accountAnomalies()}
  ${todayReview()}
  ${accountRecent()}
  <p class="small-part">${syncLabel()}${appMode === 'demo' ? '. Changes aren’t saved.' : ''}</p>`;
}
/** Only what depends on the selected day */
function accountDay() {
  view.querySelector(':scope > .top-line').outerHTML = accountTopLine();
  redrawMasthead('account-head', accountHeader());
  document.getElementById('account-upcoming').innerHTML = accountUpcoming();
  showCrosshair(state.day);
}
/* ---------- Header: balance and one sentence ---------- */
function accountTopLine() {
  const { timeline } = accountChart,
    i = state.day,
    day = timeline.days[i ?? timeline.today],
    bankBalance = bankNow();
  if (i != null)
    return topBar(
      `${WEEKDAYS[dParse(day).getDay()]}, ${+day.slice(8, 10)} ${monthName(monthKey(day))}${day.slice(0, 4) === TODAY.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`}`,
      `<button class="pill" data-act="dayToday">${ico('undo', 17, 2)}Today</button>`,
      e0(timeline.balances[i]),
    );
  return topBar(
    `Current account${bankBalance && bankBalance.d !== TODAY ? ` <small>as of ${formatShortDate(bankBalance.d)}</small>` : ''}`,
    roundButton('search', 'Search', 'data-act="searchOpen"') + roundButton('sliders', 'Settings', 'href="#settings"'),
    e2(timeline.balances[timeline.today]),
  );
}
function accountHeader() {
  const { timeline } = accountChart,
    i = state.day,
    shownDay = i ?? timeline.today,
    balance = timeline.balances[shownDay],
    number = heroNumber(balance, shownDay === timeline.today);
  const sentence =
    i == null
      ? accountSentence(timeline)
      : i > timeline.today && freeAt(timeline, i) >= 10
        ? `<b class="blue">${e0(freeAt(timeline, i))}</b> of it is free.`
        : daySentence(timeline, i);
  return masthead(balance < -0.5 ? `<span class="warn">${number}</span>` : number, sentence, { id: 'account-head' });
}
/**
 * What there is to say about the balance: account in the red, red ahead, a purchase just planned, otherwise how long
 * it lasts
 */
function accountSentence(timeline) {
  const { today, days, balances } = timeline,
    tight = accountChart.tight;
  if (balances[today] < -0.5) {
    let back = today + 1;
    while (back < balances.length && balances[back] < 0) back++;
    return back < balances.length
      ? `${capitalise(onDay(days[back]))}, by plan, your account is back in the black.`
      : 'By plan, it doesn’t get back into the black.';
  }
  if (tight && tight.minus)
    return `<span class="warn">In ${monthLabel(tight.k)} your account goes into the red.</span>`;
  const purchase = newPurchase(timeline);
  if (purchase)
    return `After ${esc(lastPurchase.name || 'the purchase')} in ${monthLabel(monthKey(days[purchase.i]))}, you still have <b class="blue">${e0(Math.max(0, freeAt(timeline, purchase.i)))} free</b>.`;
  const payday = paydaysFrom(timeline)[0];
  return payday == null
    ? 'Enough for the next twelve months.'
    : `Lasts until ${incomingWord(timeline, payday) === 'Salary' ? 'your salary' : 'the next income'} ${onDay(days[payday])}.`;
}
function daySentence(timeline, i) {
  const entries =
    i < timeline.today
      ? state.tx
          .filter(t => t.d === timeline.days[i] && !t.of && t.k !== KIND.ignored && t.k !== KIND.transfer)
          .map(t => ({ name: t.n || txLabel(t), a: t.k === 'in' ? Math.abs(t.ta ?? t.a) : -t.a }))
      : timeline.paymentsOn(i);
  if (!entries.length)
    return i < timeline.today
      ? 'There were no transactions on this day.'
      : i === timeline.today
        ? 'Nothing fixed still to come today.'
        : 'No fixed payment is planned for this day.';
  const top = entries.slice().sort((a, b) => Math.abs(b.a) - Math.abs(a.a)),
    count = top.length;
  return `${top
    .slice(0, 3)
    .map(z => `${esc(z.name)} ${signed0(z.a)}`)
    .join(', ')}${count > 3 ? ` and ${count - 3} more` : ''}.`;
}
/* ---------- What is free: the same figures as in “Can I?” ---------- */
function freeCard(timeline) {
  const { today, days, balances } = timeline,
    tight = accountChart.tight,
    reserve = state.reserve,
    free = freeSeries(timeline),
    firstFree = free.findIndex(f => f.v >= 10),
    max = Math.max(1, ...free.map(f => f.v));
  let title,
    detail,
    warn = '';
  if (balances[today] < -0.5 || (tight && tight.minus)) {
    const q = balances[today] < -0.5 ? today : tight.lowestDay;
    warn = ' warn';
    title = `${q === today ? 'Today' : `On ${formatLongDay(days[q])}`} you’re short by ${e0(-balances[q])}`;
    detail = 'Your account will then be in the red.';
  } else if (firstFree >= 0) {
    const x = free[firstFree],
      z = free[free.length - 1];
    title = firstFree === 0 ? `${e0(x.v)} is free` : `From ${formatLongDay(x.d)}, ${e0(x.v)} is free`;
    detail =
      firstFree < free.length - 1 && z.v !== x.v
        ? `At the end of ${monthLabel(monthKey(z.d))}, it’s ${e0(z.v)}`
        : reserve > 0
          ? `Without dropping below your reserve of ${e0(reserve)}`
          : 'Without slipping into the red';
  } else {
    const q = lowestDay(timeline, Math.min(today + 1, balances.length - 1));
    title = 'Nothing is free right now';
    detail = `On ${formatLongDay(days[q])} your account is at ${e0(balances[q])}.${reserve > 0 ? ` Your reserve is ${e0(reserve)}.` : ''}`;
  }
  const bars = warn
    ? ''
    : `<svg width="75" height="44" viewBox="0 0 75 44" aria-hidden="true">${free
        .map((f, i) => {
          const height = Math.max(2.5, (f.v / max) * 44);
          return svgE('rect', {
            x: i * 11,
            y: 44 - height,
            width: 8.8,
            height,
            rx: Math.min(2, height / 2),
            fill: `var(--${f.v >= 10 ? 'blue' : 'blue-m'})`,
          });
        })
        .join('')}</svg>`;
  return `<section id="free-at"><button class="info-card${warn}" data-act="canAfford"><span class="grow"><span class="t1">${title}</span><span class="t2">${detail}</span></span>${bars}</button>${tight ? reasonRow(tight) : ''}</section>`;
}
/**
 * Why the account falls below the reserve, with the way to where you change it. Without a single cause the row only
 * appears if it goes into the red.
 */
function reasonRow(tight) {
  const reason = tightReason(tight);
  if (reason && reason.entryType === 'extraRepayment')
    return listRow({
      t: `Extra repayment of ${e0(reason.a)} in ${monthLabel(reason.k)}`,
      s: tight.minus ? 'More than you have right now.' : 'It pushes your account below the reserve.',
      a: `data-act="loan" data-l="${reason.id}"`,
    });
  if (reason)
    return listRow({
      t: `${esc(reason.name)} in ${monthLabel(reason.k)}`,
      s: reason.entryType === 'contract' ? 'Due then' : 'More planned than usual',
      v: e0(reason.a),
      a: `data-act="plan" data-c="${reason.id}"`,
    });
  return tight.minus
    ? listRow({
        t: `Short by ${e0(tight.shortfall)}${state.reserve > 0 ? ' to reach the reserve' : ''}`,
        s: `On ${formatLongDay(accountChart.timeline.days[tight.lowestDay])}. Cash flow shows which months cost more than comes in.`,
        href: '#month/flow',
      })
    : '';
}
/* ---------- To do and what stands out: short, the rest expandable ---------- */
const moreButton = (act, open, rest) =>
  rest > 0
    ? `<button class="link-btn" data-act="${act}" aria-expanded="${!!open}">${open ? 'Show less' : `${rest} more`}</button>`
    : '';
function accountTasks() {
  const list = tasks(),
    max = 3;
  if (!list.length) return '';
  const row = t =>
    listRow({
      t: t.t,
      s: t.s,
      a: t.attrs,
      href: t.href,
      leading: t.num ? `<span class="sym count">${t.num}</span>` : iconTile(t.sym || 'info'),
    });
  return `<section id="todos"><h2>To do</h2>${(state.showAllTasks ? list : list.slice(0, max)).map(row).join('')}${moreButton('todosMore', state.showAllTasks, list.length - max)}</section>`;
}
function accountAnomalies() {
  const rows = [...ANOM.values()]
    .sort((a, b) => (a.type === 'plan' ? 0 : 1) - (b.type === 'plan' ? 0 : 1) || b.t.d.localeCompare(a.t.d))
    .map(a =>
      listRow({
        t: ANOM_LABEL[a.type],
        s: a.text,
        leading: iconTile(a.type === 'plan' ? 'info' : 'warn'),
        a: `data-act="edit" data-id="${a.t.id}"`,
      }),
    );
  const suggestion = recurring()[0];
  if (suggestion)
    rows.push(
      listRow({
        t: `${esc(suggestion.name)} comes every month`,
        s: `about ${e0(suggestion.avg)}. Add as a contract?`,
        leading: iconTile('info'),
        a: `data-act="wkopen" data-m="${esc(suggestion.m)}"`,
      }),
    );
  const max = 2;
  if (!rows.length) return '';
  return `<section id="stands-out"><h2>Stands out</h2>${(state.showAllAnomalies ? rows : rows.slice(0, max)).join('')}${moreButton('more-anomalies', state.showAllAnomalies, rows.length - max)}</section>`;
}
/* ---------- Coming up ---------- */
/*
 * The fixed payments from tomorrow or from the selected day. In the one-year chart, and in the month of a just planned
 * purchase, by month and only the large ones. On a past day its transactions.
 */
const isPurchase = (z, d) => z.entryType === 'onceOnly' && z.a < 0 && (!z.monthOnly || monthKey(d) === CUR);
/**
 * Payments from day from to day to, as groups {j: first day, finish: last day, z: payments, entryType}: instalments of
 * one day and saving rates of one day are kept together. big: also across two days, instalments with the large fixed
 * item, and only what matters.
 */
export function paymentGroups(timeline, from, to, big) {
  let groups = [];
  for (let j = from; j <= to; j++) {
    const ev = timeline.paymentsOn(j),
      combined = type => ev.filter(z => z.entryType === type);
    ev.filter(z => z.entryType !== 'loan' && z.entryType !== 'savings')
      .sort((x, y) => isPurchase(y, timeline.days[j]) - isPurchase(x, timeline.days[j]))
      .forEach(z => groups.push({ j, finish: j, z: [z], entryType: z.entryType }));
    ['loan', 'savings'].forEach(type => {
      const z = combined(type);
      if (z.length) groups.push({ j, finish: j, z, entryType: type });
    });
  }
  if (!big) return groups;
  const closeBy = (x, y) => Math.abs(x.j - y.j) <= 1 && monthKey(timeline.days[x.j]) === monthKey(timeline.days[y.j]),
    total = g => g.z.reduce((s, z) => s + z.a, 0);
  groups = groups.reduce((out, g) => {
    const o = g.entryType === 'savings' && out.find(x => x.entryType === 'savings' && closeBy(x, g));
    if (o) {
      o.z = o.z.concat(g.z);
      o.finish = g.j;
    } else out.push(g);
    return out;
  }, []);
  groups
    .filter(g => g.entryType === 'loan')
    .forEach(g => {
      const o = groups.find(x => x.entryType === 'fix' && x.z[0].a <= -TIMELINE_ONE_OFF && closeBy(x, g));
      if (!o) return;
      o.z = o.z.concat(g.z);
      o.j = Math.min(o.j, g.j);
      o.finish = Math.max(o.finish, g.finish);
      groups.splice(groups.indexOf(g), 1);
    });
  return groups.filter(
    g =>
      g.z.some(z => z.entryType === 'vm' || isPurchase(z, timeline.days[g.j])) ||
      Math.abs(total(g)) >= TIMELINE_ONE_OFF,
  );
}
/** Tile of a payment: income blue, purchases ink, otherwise neutral */
function paymentTile(z, d) {
  const item = z.p && itemOf(z.p);
  if (isPurchase(z, d)) return { sym: iconForName(z.name, categoryIcon(z.c)), tone: 'ink' };
  if (z.entryType === 'incoming') return { sym: itemIcon(item || { name: z.name, g: 'in' }, z.name), tone: 'blue' };
  if (z.l) return { sym: loanIcon(loanOf(z.l) || { name: z.name }) };
  if (z.entryType === 'transfer') return { sym: 'swap' };
  if (z.c) return { sym: categoryIcon(z.c) };
  return { sym: item ? itemIcon(item, z.name) : iconForName(z.name) };
}
/** The second line of a payment row: when it is, was or should have been due */
function paymentDue(timeline, group) {
  const z = group.z[0],
    d = timeline.days[group.j],
    isNoted = z.entryType === 'vm';
  if (z.expectedDay === TODAY) return isNoted ? 'noted for today' : 'due today';
  if (z.expectedDay)
    return isNoted ? `noted for ${formatLongDay(z.expectedDay)}` : `was due on ${formatLongDay(z.expectedDay)}`;
  if (z.monthOnly && !isPurchase(z, d)) return `in ${monthLabel(monthKey(d))}`;
  const days =
    group.finish > group.j
      ? `${+d.slice(8, 10)} and ${formatLongDay(timeline.days[group.finish])}`
      : `${WEEKDAYS[dParse(d).getDay()]}, ${formatLongDay(d)}`;
  return `${days}${isNoted ? ', noted' : ''}`;
}
/** Saving rates are listed by name; instalments are counted */
function paymentName(group) {
  const z = group.z[0],
    count = group.z.length;
  if (count === 1) return z.name;
  if (group.entryType === 'savings') return group.z.map(y => y.name).join(', ');
  if (group.entryType === 'loan') return `${count} loan instalments`;
  const instalments = group.z.filter(y => y.entryType === 'loan').length;
  return `${z.name} and ${instalments === 1 ? 'one loan instalment' : `${instalments} loan instalments`}`;
}
/** Where tapping a payment leads, as attributes */
function paymentAction(group, due) {
  const z = group.z[0];
  if (group.z.length > 1)
    return group.entryType === 'loan' ? 'data-act="debt"' : `data-act="fixedCosts" data-m="${monthKey(due)}"`;
  if (z.entryType === 'vm') return `data-act="vmopen" data-id="${z.id}"`;
  if (z.l) return `data-act="loan" data-l="${z.l}"`;
  if (z.v) return `data-act="${monthKey(due) === CUR ? 'expopen' : 'contract'}" data-p="${z.p}" data-v="${z.v}"`;
  return z.p || z.c ? `data-act="plan" data-c="${z.p || z.c}"` : '';
}
/** A payment or group of the timeline: tapping leads to where it comes from */
function paymentRow(timeline, group) {
  const d = timeline.days[group.j],
    z = group.z[0],
    isGroup = group.z.length > 1;
  let icon = paymentTile(z, d);
  if (isGroup && group.entryType === 'savings') icon = { sym: 'piggyBank' };
  else if (isGroup && group.entryType === 'loan') icon = { sym: 'loan' };
  return listRow({
    t: esc(paymentName(group)),
    s: paymentDue(timeline, group),
    v: signed0(group.z.reduce((s, y) => s + y.a, 0)),
    a: paymentAction(group, z.expectedDay || d),
    ...icon,
    noChevron: true,
  });
}
const MAX_LINES = 3;
/** Past day: its transactions */
function transactionsOn(day) {
  const tx = state.tx.filter(t => t.d === day && !t.of && t.k !== KIND.ignored);
  return `<h2>Transactions on ${formatLongDay(day)}</h2>${tx.map(t => txRow(t)).join('') || '<p class="empty">None</p>'}`;
}
/** Whole months until the first rows are filled; the current one leads to the calculation */
function upcomingByMonth(timeline, groups, from, showAll) {
  const cls = accountEnd() < 0 ? ' warn' : '';
  let html = '',
    rows = 0;
  for (
    let q = monthsBetween(CUR, monthKey(timeline.days[from]));
    q <= TIMELINE_MONTHS && (showAll || rows < MAX_LINES);
    q++
  ) {
    const ofMonth = groups.filter(g => monthKey(timeline.days[g.j]) === timeline.months[q]);
    if (!ofMonth.length) continue;
    const closing = `ends at ${e0(timeline.balanceAtMonthEnd(q))}`;
    html += `<h2><span>${monthLabel(timeline.months[q])}</span>${!q && !isClosed(CUR) ? `<button class="right-link${cls}" data-act="realinfo">${closing}</button>` : `<small>${closing}</small>`}</h2>${ofMonth.map(g => paymentRow(timeline, g)).join('')}`;
    rows += ofMonth.length;
  }
  return html;
}
/** The next few payments under one heading that names the end of the current month */
function upcomingList(timeline, groups, from, showAll) {
  const i = state.day,
    isLater = i != null && i > timeline.today;
  const endText = `End of ${monthName(CUR)} ${e0(accountEnd())}`;
  let link = `<button class="right-link${accountEnd() < 0 ? ' warn' : ''}" data-act="realinfo">${endText}</button>`;
  if (isLater) link = '';
  else if (isClosed(CUR)) link = `<small>${endText}</small>`;
  const title = isLater ? `From ${formatLongDay(timeline.days[from])}` : 'Coming up';
  const rows = groups.slice(0, showAll ? 5 * MAX_LINES : MAX_LINES).map(g => paymentRow(timeline, g));
  return `<h2><span>${title}</span>${link}</h2>${rows.join('')}`;
}
function accountUpcoming() {
  const { timeline, months } = accountChart,
    i = state.day;
  if (i != null && i < timeline.today) return transactionsOn(timeline.days[i]);
  const purchase = i == null && lastPurchase && lastPurchase.listing ? newPurchase(timeline) : null,
    byMonth = months === 12 || !!purchase;
  let from = i == null || i === timeline.today ? timeline.today + 1 : i;
  if (purchase) from = purchase.i;
  const groups = paymentGroups(timeline, from, timeline.monthEnds[TIMELINE_MONTHS], byMonth),
    showAll = state.showAllUpcoming;
  const html = byMonth
    ? upcomingByMonth(timeline, groups, from, showAll)
    : upcomingList(timeline, groups, from, showAll);
  const more =
    groups.length > MAX_LINES
      ? `<button class="link-btn" data-act="upcomingMore" aria-expanded="${!!showAll}">${showAll ? 'Show less' : 'Show more'}</button>`
      : '';
  return `${groups.length ? html : `${html || '<h2>Coming up</h2>'}<p class="empty">Nothing fixed planned.</p>`}<div class="more-row">${more}<button class="link-btn" data-act="vmnew">Note upcoming expense</button></div>`;
}
/* ---------- Recent: the last days with transactions ---------- */
// Up to five days ahead: before a weekend the bank already books some on the next working day
const RECENT_DAYS = 7;
export function accountRecent() {
  const fresh = new Set(visit().tx.map(t => t.id)),
    tx = state.tx.filter(t => isVisible(t) && !t.of && t.d <= addD(TODAY, 5));
  const days = new Set([...new Set(tx.map(t => t.d))].sort().reverse().slice(0, RECENT_DAYS)),
    from = [...days].pop();
  // A split salary counts as the whole incoming amount (ta)
  const rows = tx
    .filter(t => days.has(t.d))
    .map(t => {
      const whole = t.k === 'in' && t.ta != null ? { ...t, a: t.ta } : t;
      return { d: t.d, id: t.id, a: txAmount(whole), html: txRow(whole, { isNew: fresh.has(t.id) }) };
    })
    .concat(
      from
        ? [...new Set(state.potTx.map(t => monthKey(t.d)))]
            .flatMap(transfersIn)
            .filter(x => days.has(x.d))
            .map(x => ({ d: x.d, id: x.id, a: null, html: transferRow(x) }))
        : [],
    )
    .sort(newestFirst);
  const sentence = sinceSentence();
  if (!rows.length && !sentence) return '';
  return `<section id="recent">${sentence}${dayList(rows)}${rows.length ? '<button class="btn wide" data-act="searchOpen">All transactions</button>' : ''}</section>`;
}

registerActions({
  timeSpan(b) {
    state.timeSpan = +b.dataset.n;
    if (lastPurchase) lastPurchase.listing = false;
    rerender();
  },
  dayToday() {
    state.day = null;
    accountDay();
    updateFinger();
  },
  upcomingMore() {
    state.showAllUpcoming = !state.showAllUpcoming;
    document.getElementById('account-upcoming').innerHTML = accountUpcoming();
  },
  todosMore() {
    state.showAllTasks = !state.showAllTasks;
    rerender();
  },
  'more-anomalies'() {
    state.showAllAnomalies = !state.showAllAnomalies;
    rerender();
  },
});
