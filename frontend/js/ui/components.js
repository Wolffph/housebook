/** Building blocks of the pages and sheets: headers, rows, controls and transaction lists, as HTML strings. */
import {
  addD,
  addM,
  CUR,
  DAY,
  DAYS_THIS_MONTH,
  dLong,
  formatShortDate,
  monthKey,
  monthName,
  monthYear,
  range,
  TODAY,
} from '../core/dates.js';
import { e0, e2, signed0, signed2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { esc } from '../core/text.js';
import { ANOM, ANOM_LABEL } from '../model/anomalies.js';
import { bankNow, compareWaits, model, pendingEffect, projectMonthEnd } from '../model/forecast.js';
import { active, catName, catOf, isClosed, itemOf, spentBy, tripName, yearInfo } from '../model/items.js';
import { loanOf } from '../model/loans.js';
import { accountName, potOf } from '../model/pots.js';
import { upcomingByCat } from '../model/upcoming.js';
import { categoryIcon, ico, itemIcon, loanIcon, potIcon, tone } from './icons.js';

/* ---------- Page header: topBar and masthead take ready-made HTML, so pass names through esc first ---------- */
/**
 * Top bar, sticks while scrolling and so must sit directly in #view. `place` on the left, buttons on the right; `mini`
 * replaces the place after some scrolling.
 */
export const topBar = (place, right = '', mini = '') =>
  `<div class="top-line${mini ? ' has-mini' : ''}"><span class="place">${place}</span><span class="mini" aria-hidden="true">${mini}</span><span class="right">${right}</span></div>`;
/** The big number or statement and one sentence; the size depends on the length. options.id: for redrawMasthead */
export function masthead(headline, sentence = '', options = {}) {
  const length = headline.replace(/<[^>]*>/g, '').replace(/&#?\w+;/g, 'x').length;
  const sizeClass = length <= 11 ? '' : length <= 16 ? ' medium' : ' long';
  return `<header class="masthead"${options.id ? ` id="${options.id}"` : ''}><h1 class="headline${sizeClass}">${headline}</h1>${sentence ? `<p class="sentence">${sentence}</p>` : ''}</header>`;
}
/** An amount as a big number: euro sign and cents recede */
export function heroNumber(v, withCents) {
  const [, sign, digits] = (withCents ? e2(v) : e0(v)).match(/^(−?)€(.*)$/);
  const [whole, cents] = digits.split('.');
  return `${sign}<i class="c">€</i>${whole}${cents ? `<i class="c">.${cents}</i>` : ''}`;
}
/** Round button with an icon only; with href= in attrs it is a link */
export const roundButton = (icon, label, attrs = '') => {
  const tag = /(^|\s)href=/.test(attrs) ? 'a' : 'button';
  return `<${tag} class="round" aria-label="${esc(label)}" ${attrs}>${ico(icon, 21)}</${tag}>`;
};
/* ---------- Tiles and rows ---------- */
/** Tile with an icon; toneName (tone(id) or the tone of a group) colours it */
export const iconTile = (icon, toneName) =>
  `<span class="sym${toneName ? ` t-${toneName}` : ''}">${ico(icon, 22)}</span>`;
/** Tile with the initial letter, e.g. for a merchant */
export const monoTile = name =>
  `<span class="sym mono" aria-hidden="true">${esc((Array.from(String(name).trim())[0] || '?').toUpperCase())}</span>`;
/**
 * A list row. t title, s subtext, v amount on the right, v2 small below it, cls colour of the amount (plus, warn,
 * muted), num how many are waiting. In front: sym (an icon, with tone), mono (a name, shown as its letter) or leading
 * (ready-made HTML). The target is `a` (attributes with data-act) or `href`; only a row with a target and no amount
 * gets
 * an arrow (noChevron: never). t and s are ready-made HTML: pass names through esc first.
 */
export function listRow({
  t: title,
  s: subtext = '',
  v: amount = '',
  v2: amountNote = '',
  cls: amountClass = '',
  num: count = 0,
  sym: icon = '',
  tone: toneName = '',
  mono = '',
  leading = '',
  a: attrs = '',
  href = '',
  noChevron = false,
}) {
  const tag = href ? 'a' : attrs ? 'button' : 'div';
  const tile = icon ? iconTile(icon, toneName) : mono ? monoTile(mono) : '';
  const hasArrow = (attrs || href) && !amount && !noChevron;
  return `<${tag} class="row${tile ? ' with-icon' : ''}"${href ? ` href="${href}"` : ''}${attrs ? ` ${attrs}` : ''}>${tile || leading}<span class="grow"><span class="t1">${title}</span>${subtext ? `<span class="t2">${subtext}</span>` : ''}</span>${count ? `<span class="num">${count}</span>` : ''}${amount ? `<span class="amt ${amountClass}">${amount}${amountNote ? `<small>${amountNote}</small>` : ''}</span>` : ''}${hasArrow ? chevron : ''}</${tag}>`;
}
/** Large, calm row for the one thing that is due now. Everything here is text, not HTML */
export const notice = ({ num: count = 0, sym: icon = '', t: title, s: subtext = '', a: attrs = '' }) =>
  `<button class="notice" ${attrs}>${count ? `<span class="num">${esc(count)}</span>` : icon ? iconTile(icon) : ''}<span class="grow"><span class="t1">${esc(title)}</span>${subtext ? `<span class="t2">${esc(subtext)}</span>` : ''}</span>${chevron}</button>`;
/* ---------- Sliders and selects (all texts are escaped) ---------- */
/** Slider with a caption below. tickMark: value with a vertical line (e.g. the average), tickLabel: its label */
export function slider({
  id,
  min = 0,
  max,
  step = 1,
  value,
  tickMark = null,
  leftText = '',
  rightText = '',
  tickLabel = '',
  label,
}) {
  const share = v => Math.round(Math.min(1, Math.max(0, (v - min) / (max - min || 1))) * 1000) / 1000;
  const tickStyle = tickMark == null ? '' : ` style="--m:${share(tickMark)}"`;
  return `<div class="slider"><div class="track"><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(label)}" style="--f:${share(value) * 100}%">${tickStyle && `<span class="tick"${tickStyle}></span>`}</div>
    <div class="scale"><span>${esc(leftText)}</span>${tickLabel && tickStyle ? `<span class="mid"${tickStyle}>${esc(tickLabel)}</span>` : ''}<span>${esc(rightText)}</span></div></div>`;
}
/** Row with a native select: question on the left, choice on the right. opts: [[value, text]] */
export function selectLine({ t: question, id, opts, value }) {
  const [chosenValue, chosenText] = opts.find(([v]) => v === value) || opts[0] || ['', ''];
  return `<label class="select-row"><span>${esc(question)}</span><span><span class="value">${esc(chosenText)}</span>${ico('down', 16, 2)}</span><select id="${id}" aria-label="${esc(question)}">${opts.map(([v, text]) => `<option value="${esc(v)}"${v === chosenValue ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
}
/** The slider fills its track, select rows and select chips (.select-chip) show the new choice */
document.addEventListener('input', e => {
  const input = e.target;
  if (input.type === 'range' && input.closest('.slider'))
    input.style.setProperty('--f', `${((input.value - input.min) / (input.max - input.min || 1)) * 100}%`);
});
document.addEventListener('change', e => {
  const wrapper = e.target.closest && e.target.closest('.select-row, .select-chip');
  if (wrapper && e.target.selectedOptions)
    wrapper.querySelector('.value').textContent = e.target.selectedOptions[0].textContent;
});
export const chevron = `<span class="chev">${ico('chev', 16, 2)}</span>`;
/** Item and contract of a fixed payment or income transaction; contract is undefined without one */
function itemAndContract(t) {
  const item = (t.k === 'fix' || t.k === 'in') && itemOf(t.p);
  return { item, contract: item && (item.contracts || []).find(v => v.id === t.v) };
}
/**
 * What a transaction is: category, or for bank confirmations item, contract or loan. Unassigned (al): older advance or
 * refund without a category.
 */
export function txLabel(t) {
  if (t.k === 'fix' || t.k === 'in') {
    if (t.l) return `Loan instalment, ${(loanOf(t.l) || { name: 'Loan' }).name}`;
    const { item, contract } = itemAndContract(t);
    const group = t.k === 'in' ? 'Income' : item && item.g === 'save' ? 'Saving' : 'Fixed costs';
    return `${group}, ${item ? item.name : 'Item'}${contract ? `, ${contract.name}` : ''}`;
  }
  if (t.k === KIND.unassigned) return `${t.a < 0 ? 'Refund' : 'Advance'} without category`;
  const category = catOf(t.c);
  const sub = t.sub && (category.subs || []).find(x => x.id === t.sub);
  return category.name + (sub ? `, ${sub.name}` : '');
}
/** Short form for lists: for fixed payments only the item, plus the contract if the transaction has another name */
function txShortLabel(t) {
  const { item, contract } = itemAndContract(t);
  if (!item || t.l) return txLabel(t);
  const parts = [item.name, contract ? contract.name : ''].filter(
    (name, i, all) => name && name !== t.n && all.indexOf(name) === i,
  );
  return parts.join(', ') || { in: 'Income', save: 'Saving', fix: 'Fixed costs' }[item.g];
}
/* ---------- Transactions: the same row everywhere ---------- */
/** Amount of a transaction from the account’s point of view: spending negative, income and refunds positive */
export const txAmount = t => (t.k === 'in' || t.a < 0 ? Math.abs(t.a) : -t.a);
/** Tile: category in its tone, income blue, fixed payment, saving and loan neutral, a receipt without a category */
export function txTile(t) {
  const { item, contract } = itemAndContract(t);
  const contractName = contract && contract.name;
  if (t.k === 'in') return { sym: itemIcon(item || { name: t.n || '', g: 'in' }, contractName), tone: 'blue' };
  if (t.l) return { sym: loanIcon(loanOf(t.l) || { name: t.n }), tone: '' };
  if (t.k === 'fix') return { sym: item ? itemIcon(item, contractName) : 'receipt', tone: '' };
  return t.c && t.k !== KIND.unassigned ? { sym: categoryIcon(t.c), tone: tone(t.c) } : { sym: 'receipt', tone: '' };
}
/**
 * showDate: the day comes before the subtext (lists without day headings). dayOnly: only the day, written out, and the
 * amount without minus (search within a category). isNew: dot after the name. Anything that brings money has a blue
 * tile.
 */
export function txRow(t, { showDate = false, dayOnly = false, isNew = false } = {}) {
  const anomaly = ANOM.get(t.id);
  const amount = txAmount(t);
  const subtext = [
    showDate ? formatShortDate(t.d) : '',
    dayOnly ? dLong(t.d) : '',
    anomaly ? `<strong>${ANOM_LABEL[anomaly.type]}</strong>` : '',
    dayOnly ? '' : esc(txShortLabel(t)),
    t.from ? `from ${esc(potOf(t.from).name)}` : '',
    t.trip ? `Trip ${esc(tripName(t.trip))}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return listRow({
    t: esc(t.n || catName(t.c)) + (isNew ? '<span class="new-dot" role="img" aria-label="new"></span>' : ''),
    s: subtext,
    v: dayOnly && amount < 0 ? e2(-amount) : signed2(amount),
    ...txTile(t),
    ...(amount > 0 && { tone: 'blue' }),
    a: `data-act="${t.k ? 'txk' : 'edit'}" data-id="${t.id}"`,
    noChevron: true,
  });
}
/** Heading of a day, with the total on the right (null: none) */
export function dayHeader(d, total) {
  const name =
    d === TODAY
      ? 'Today'
      : d === addD(TODAY, -1)
        ? 'Yesterday'
        : dLong(d) + (d.slice(0, 4) === TODAY.slice(0, 4) ? '' : ` ${d.slice(0, 4)}`);
  return `<h2><span>${name}</span>${total == null ? '' : `<small>${signed0(total)}</small>`}</h2>`;
}
/**
 * entries [{d, a, html}] in the given order, one heading per day with the total of a (see txAmount; null for transfers)
 */
export function dayList(entries) {
  const days = [];
  entries.forEach(entry => {
    const current = days[days.length - 1];
    if (current && current[0].d === entry.d) current.push(entry);
    else days.push([entry]);
  });
  return days
    .map(
      day =>
        dayHeader(day[0].d, day.some(e => e.a) ? day.reduce((total, e) => total + (e.a || 0), 0) : null) +
        day.map(e => e.html).join(''),
    )
    .join('');
}
/** Order of all dated lists; open suggestions of the same day in the order of the bank sync */
export const newestFirst = (a, b) => b.d.localeCompare(a.d) || String(b.id).localeCompare(String(a.id));
export const suggestionOrder = (a, b) => b.d.localeCompare(a.d) || String(a.id).localeCompare(String(b.id));
/** A transfer (transfersIn) as a row, without a sign: the money stays yours */
export const transferRow = x =>
  listRow({
    t: esc(x.n),
    s: `Transfer, ${esc(accountName(x.from))} → ${esc(accountName(x.to))}`,
    v: e2(x.a),
    sym: potIcon(x.to || x.from),
    tone: 'mint',
    a: `data-act="pot" data-p="${x.to || x.from}"`,
    noChevron: true,
  });
/** Per active category, for month k: plan, spent, what is free, projection and warnings */
export function categoryFigures(k) {
  const figures = model(k);
  const isRunning = k === CUR && !isClosed(k);
  const pace = isRunning ? DAY / DAYS_THIS_MONTH : null;
  // Projection: single transactions above a quarter of the plan (such as a tank of fuel) don’t recur every day and are
  // not projected, only the rest is; refunds aren’t either
  const oneOffs = id => {
    const threshold = (figures.plan[id] || 0) / 4;
    return threshold > 0
      ? state.tx
          .filter(t => t.c === id && monthKey(t.d) === k && !t.from && !t.k && (t.a > threshold || t.a < 0))
          .reduce((total, t) => total + t.a, 0)
      : 0;
  };
  // Upcoming expenses count once, like large single transactions
  const upcoming = pace ? upcomingByCat(k) : {};
  // free, waiting: in the current month the same open budget as in the forecast (projectMonthEnd): open suggestions
  // already
  // use it up, a refund (back) gives none back
  const bank = isRunning && bankNow();
  const pendingCats = bank && monthKey(bank.d) === CUR ? pendingEffect(k).cats : {};
  const spentCache = new Map([[k, figures.spent]]);
  const spentIn = m => spentCache.get(m) || spentCache.set(m, spentBy(m)).get(m);
  return active().map(c => {
    const plan = figures.plan[c.id] || 0;
    const spent = figures.spent[c.id] || 0;
    const share = plan ? spent / plan : spent > 0 ? 2 : 0;
    const once = pace ? oneOffs(c.id) + (upcoming[c.id] || 0) : 0;
    const over = spent > plan + 0.005;
    const proj = pace ? once + (spent - once) / pace : spent;
    const fast = pace != null && !over && DAY >= 7 && plan > 0 && proj > plan * 1.1;
    const waiting = pendingCats[c.id] ? pendingCats[c.id].out : 0;
    const free = isRunning ? Math.max(0, figures.openByCategory[c.id] - waiting) : plan - spent;
    const result = {
      id: c.id,
      name: c.name,
      plan,
      spent,
      share,
      over,
      fast,
      warn: over || fast,
      pace,
      proj,
      free,
      waiting,
      back: figures.grossSpent[c.id] - spent,
    };
    if (!c.yearly) return result;
    // Yearly budget: bar, “over” and warning refer to the year; plan, spent and proj stay monthly values
    const year = yearInfo(c.id, k, spentIn);
    return {
      ...result,
      yearly: true,
      perYear: year,
      share: year.share,
      pace: year.pace,
      over: year.over,
      fast: year.tight,
      warn: year.over || year.tight,
    };
  });
}

/* ---------- Two numbers: account at month end and the comparison with the plan ---------- */
export const planDifferenceText = d =>
  Math.abs(d) < 1 ? 'Exactly as planned' : `${e0(Math.abs(d))} ${d > 0 ? 'better' : 'worse'} than planned`;
/** What the number assumes. Suggestions without a category don’t use up any budget (see projectMonthEnd) */
export function monthEndCondition() {
  if (isClosed(CUR)) return 'according to the bank, the month is closed';
  const forecast = projectMonthEnd();
  const rest = forecast ? forecast.open : model(CUR).open;
  return rest >= 1 ? `if you spend the remaining ${e0(rest)} of budget` : 'your budget is spent';
}
/** Replaces the comparison while the previous month isn’t closed (compareWaits), otherwise empty */
export const comparisonPendingText = () =>
  compareWaits() ? `Plan comparison once ${monthName(addM(CUR, -1))} is closed` : '';
/**
 * Already booked for a later month: missing from the account but counted only there. Without this sentence,
 * “planned”, difference and balance don’t add up for the reader.
 */
export function earlyNote() {
  const forecast = projectMonthEnd();
  const early = forecast ? forecast.end - forecast.account : 0;
  if (Math.abs(early) < 1) return '';
  const names = [...new Set(forecast.early.map(i => esc(i.name)))].join(', ');
  return early > 0
    ? `${e0(early)} already debited for later months (${names}). It’s missing from your account but doesn’t count as worse against the plan.`
    : `${e0(-early)} already received for later months (${names}). It’s in your account but doesn’t count as better against the plan.`;
}
export const monthOptions = (from, to, selected) =>
  range(from, to)
    .map(k => `<option value="${k}" ${k === selected ? 'selected' : ''}>${monthYear(k)}</option>`)
    .join('');
/** Today, yesterday and the day before as choices; a different selected day comes first */
export const dateChips = selected => {
  const days = [
    [TODAY, 'Today'],
    [addD(TODAY, -1), 'Yesterday'],
    [addD(TODAY, -2), '2 days ago'],
  ];
  if (!days.some(([day]) => day === selected)) days.unshift([selected, formatShortDate(selected)]);
  return days
    .map(
      ([day, label]) =>
        `<button class="chip" data-act="date" data-d="${day}" aria-pressed="${day === selected}">${label}</button>`,
    )
    .join('');
};
/** Button with an icon in its tone: category or account ('' is the current account) */
export const toneChip = (icon, toneName, name, attrs) =>
  `<button class="chip" ${attrs}><span class="kdot t-${toneName}">${ico(icon, 17)}</span>${esc(name)}</button>`;
export const categoryChip = (c, act) =>
  toneChip(categoryIcon(c.id), tone(c.id), c.name, `data-act="${act}" data-c="${c.id}"`);
/** Grid of chips to choose from */
export const chipGroup = (label, body, style = '') =>
  `<div class="cat-grid" role="group" aria-label="${label}"${style ? ` style="${style}"` : ''}>${body}</div>`;
/** Row of the settings page: title, subtext, value on the right; act is its data-act */
export const settingRow = (act, t, s = '', v = '', options = {}) =>
  listRow({ t, s, v, a: `data-act="${act}"`, ...options });
/**
 * Row with a switch; it must sit directly in the .row, else it loses its width. options.sym: icon of a tile in front
 */
export const switchRow = (act, on, t, s = '', options = {}) =>
  `<button class="row${options.sym ? ' with-icon' : ''}" data-act="${act}" role="switch" aria-checked="${on}">${options.sym ? iconTile(options.sym) : ''}<span class="grow"><span class="t1">${t}</span>${s ? `<span class="t2">${s}</span>` : ''}</span><span class="tgl" aria-hidden="true"></span></button>`;
