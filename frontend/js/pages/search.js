/** Search page: transactions, transfers and open suggestions of all months, with filters and a bar chart. */
import {
  addD,
  addM,
  CUR,
  dParse,
  formatLongDay,
  formatShortDate,
  monthKey,
  monthLabel,
  monthName,
  MONTH_SHORT,
  range,
  TODAY,
} from '../core/dates.js';
import { e0, e2, formatWhole, parseAmount, signed2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { esc } from '../core/text.js';
import { active, catName, catOf, isCat, itemOf } from '../model/items.js';
import { pendingCategory, pendingKind } from '../model/pending.js';
import { accountName } from '../model/pots.js';
import { enterRoute, render } from '../router.js';
import { ACTIONS, registerActions, registerInputs } from '../ui/actions.js';
import { chartFrame, chartWidth, svgE, textWidth, svgText } from '../ui/charts.js';
import {
  dayList,
  heroNumber,
  listRow,
  masthead,
  newestFirst,
  roundButton,
  transferRow,
  txLabel,
  txRow,
} from '../ui/components.js';
import { categoryIcon, ico, itemIcon, potIcon, tone } from '../ui/icons.js';
import { closeSheet, draft } from '../ui/sheet.js';
import { isVisible, transfersIn } from './month.js';

/** A suggestion as a row: doesn’t count yet, tapping opens confirmation */
export function onHold(p, showDate) {
  const isIncoming = p.dir === 'in',
    item = itemOf(p.p),
    c = pendingCategory(p),
    category = !item && c && isCat(c);
  const label = item ? item.name : category ? catName(c) : '';
  return listRow({
    t: esc(p.n),
    s: [showDate ? formatShortDate(p.d) : '', esc(label), 'not confirmed yet'].filter(Boolean).join(', '),
    v: signed2(isIncoming ? p.a : -p.a),
    cls: isIncoming ? 'plus' : '',
    sym: item ? itemIcon(item) : category ? categoryIcon(c) : 'receipt',
    tone: isIncoming ? 'blue' : category ? tone(c) : '',
    a: `data-act="verify" data-id="${p.id}"`,
    noChevron: true,
  });
}
/** Everything search finds: transactions, transfers and open suggestions. net: expense positive, incoming negative */
export function searchData() {
  const tx = state.tx.filter(isVisible).map(t => ({
    entryType: t.k === 'fix' || t.k === 'in' ? 'fixin' : 'tx',
    c: t.k ? '' : t.c,
    d: t.d,
    id: t.id,
    text: `${t.n || ''} ${txLabel(t)}`,
    incoming: t.k === 'in',
    a: t.ta != null ? t.ta : t.a,
    net: t.k === 'in' ? -Math.abs(t.a) : t.a,
    html: o => txRow(t, o),
  }));
  const transfers = [...new Set(state.potTx.map(t => monthKey(t.d)))].flatMap(transfersIn).map(x => ({
    entryType: 'transfer',
    c: '',
    d: x.d,
    id: x.id,
    text: `${x.n} transfer ${accountName(x.from)} ${accountName(x.to)}`,
    a: x.a,
    net: 0,
    html: o =>
      o.showDate || o.dayOnly
        ? listRow({
            t: esc(x.n),
            s: `${formatShortDate(x.d)}, transfer, ${esc(accountName(x.from))} → ${esc(accountName(x.to))}`,
            v: e2(x.a),
            cls: 'muted',
            sym: potIcon(x.to || x.from),
            tone: 'mint',
            a: `data-act="pot" data-p="${x.to || x.from}"`,
            noChevron: true,
          })
        : transferRow(x),
  }));
  const open = state.pending.map(p => {
    const x = itemOf(p.p),
      c = pendingCategory(p),
      sub = p.sub && ((catOf(c).subs || []).find(s => s.id === p.sub) || {}).name;
    return {
      entryType: 'unconfirmed',
      c,
      d: p.d,
      id: p.id,
      incoming: p.dir === 'in' && ![KIND.credit, KIND.refund].includes(pendingKind(p)),
      text: `${p.n} ${x ? x.name : ''} ${c && isCat(c) ? catName(c) : ''} ${sub || ''}`,
      a: p.a,
      net: p.dir === 'in' ? -p.a : p.a,
      html: o => onHold(p, o.showDate || o.dayOnly),
    };
  });
  return tx.concat(transfers, open).sort(newestFirst);
}
/** Period and amount filters: value, name, condition */
const SEARCH_PERIOD = [
  ['', 'All time', () => true],
  ['month', 'This month', k => k === CUR],
  ['3', 'Last 3 months', k => k >= addM(CUR, -2) && k <= CUR],
  ['year', 'This year', k => k.slice(0, 4) === CUR.slice(0, 4)],
  ['lastYear', 'Last year', k => +k.slice(0, 4) === +CUR.slice(0, 4) - 1],
];
const SEARCH_AMOUNT = [
  ['', 'All', () => true],
  ['20', 'up to €20', a => a <= 20],
  ['100', '€20 to €100', a => a > 20 && a <= 100],
  ['500', '€100 to €500', a => a > 100 && a <= 500],
  ['over', 'over €500', a => a > 500],
];
/**
 * Every word must match: in the text or as the start of the amount (“42” finds 42.50 and 421.00, “42.50” only the
 * former)
 */
export function searchFilter(entries) {
  const filter = state.searchCategory,
    words = state.searchText.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const period = (SEARCH_PERIOD.find(z => z[0] === state.searchPeriod) || SEARCH_PERIOD[0])[2],
    amount = (SEARCH_AMOUNT.find(z => z[0] === state.searchAmount) || SEARCH_AMOUNT[0])[2];
  const matches = (e, w) => {
    const z = w.replace(/€/g, ''),
      cents = z.match(/[.,](\d{0,2})$/);
    return (
      e.text.toLowerCase().includes(w) ||
      (/^\d[\d.,]*$/.test(z) &&
        Math.abs(e.a)
          .toFixed(2)
          .startsWith(`${parseAmount(cents ? z.slice(0, cents.index) : z)}${cents ? `.${cents[1]}` : ''}`))
    );
  };
  return entries.filter(
    e =>
      (filter === 'all' ||
        (filter === 'fixin' || filter === 'transfer' || filter === 'unconfirmed'
          ? e.entryType === filter
          : e.c === filter)) &&
      period(monthKey(e.d)) &&
      amount(Math.abs(e.a)) &&
      words.every(w => matches(e, w)),
  );
}
const isSearchActive = () =>
  !!(state.searchText.trim() || state.searchCategory !== 'all' || state.searchPeriod || state.searchAmount);
/** Three selects as chips. With nothing chosen they say what they are about */
function searchChips(entries) {
  const oldest = entries.length ? entries[entries.length - 1].d : TODAY;
  const cats = [
    ['all', 'All'],
    ...active().map(c => [c.id, c.name]),
    ['fixin', 'Contracts and income'],
    ['transfer', 'Transfers'],
    ['unconfirmed', 'Not confirmed yet'],
  ];
  if (!cats.some(([c]) => c === state.searchCategory)) state.searchCategory = 'all';
  const chip = (id, name, opts, value, empty) =>
    `<label class="chip select-chip"><span class="value">${esc(value === opts[0][0] ? empty : opts.find(o => o[0] === value)[1])}</span>${ico('down', 13, 2)}<select id="${id}" aria-label="${name}">${opts.map(([w, t]) => `<option value="${esc(w)}"${w === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  return `<div class="search-chips" role="group" aria-label="Filters">${chip('filter-period', 'Period', SEARCH_PERIOD, state.searchPeriod || '', `Since ${monthLabel(monthKey(oldest))}`)}${chip('filter-category', 'Category', cats, state.searchCategory, 'Category')}${chip('filter-amount', 'Amount', SEARCH_AMOUNT, state.searchAmount || '', 'Amount')}</div>`;
}
/** One bar per week, per month beyond ten weeks (twelve at most), in the category’s tone if everything is from one */
function searchBars(entries, value) {
  const monday = d => addD(d, -((dParse(d).getDay() + 6) % 7)),
    from = entries[entries.length - 1].d,
    to = entries[0].d;
  const weeks = Math.round((dParse(monday(to)) - dParse(monday(from))) / 6048e5) + 1,
    perWeek = weeks <= 10;
  const keys = perWeek
    ? Array.from({ length: weeks }, (_, i) => addD(monday(from), 7 * i))
    : range(monthKey(from), monthKey(to)).slice(-12);
  if (keys.length < 2) return '';
  const sums = keys.map(k =>
    entries.filter(e => (perWeek ? monday(e.d) : monthKey(e.d)) === k).reduce((svg, e) => svg + value(e), 0),
  );
  const single = entries.every(e => e.c && e.c === entries[0].c) && isCat(entries[0].c) ? tone(entries[0].c) : '';
  const width = chartWidth(),
    n = keys.length,
    slot = (width - 40) / n,
    barWidth = Math.min(56, slot * 0.62),
    base = 148,
    max = Math.max(1, ...sums);
  let svg = '',
    occupied = 0;
  keys.forEach((k, i) => {
    const X = 20 + i * slot + slot / 2,
      h = Math.max(sums[i] > 0 ? 4 : 0, (sums[i] / max) * 118),
      z = formatWhole(sums[i]);
    if (h)
      svg += svgE('rect', {
        x: X - barWidth / 2,
        y: base - h,
        width: barWidth,
        height: h,
        rx: Math.min(6, h / 2),
        fill: single ? `var(--${single}-2)` : 'var(--blue)',
      });
    if (sums[i] > 0.5 && (textWidth(z, 1) * 14) / 15 <= slot - 2)
      svg += svgText(X, base - h - 8, z, { a: 'middle', g: 14, w: 600, f: 'ink' });
    let label = MONTH_SHORT[+k.slice(5, 7) - 1];
    if (perWeek) {
      const newMonth = !i || k.slice(5, 7) !== keys[i - 1].slice(5, 7);
      label = `${+k.slice(8, 10)}${newMonth ? ` ${label}` : ''}`;
    }
    const labelWidth = textWidth(label);
    if (X - labelWidth / 2 >= occupied + 3) {
      svg += svgText(X, base + 20, label, { a: 'middle' });
      occupied = X + labelWidth / 2;
    }
  });
  return chartFrame(174, svg, {
    aria: `${perWeek ? 'Per week' : 'Per month'}: ${keys.map((k, i) => `${perWeek ? `from ${formatLongDay(k)}` : monthName(k)} ${e0(sums[i])}`).join(', ')}`,
  });
}
const SEARCH_PAGE = 60,
  RECENT_PAGE = 20;
function searchHits() {
  const all = searchData(),
    chips = searchChips(all);
  const more = n => (n ? '<button class="btn wide" data-act="sMore" style="margin-top:14px">Show more</button>' : '');
  if (!isSearchActive()) {
    if (!all.length) return `${chips}<p class="empty">No transactions yet.</p>`;
    const n = state.searchLimit || RECENT_PAGE,
      recent = all.slice(0, n).map(e => ({ d: e.d, a: e.entryType === 'transfer' ? null : -e.net, html: e.html({}) }));
    return `${chips}<p class="flabel">Recent</p>${dayList(recent)}${more(all.length > n)}`;
  }
  const hits = searchFilter(all);
  if (!hits.length) return `${chips}<p class="empty">Nothing found. Try a shorter term or choose “All”.</p>`;
  // Income and expenses are not offset against each other, refunds are
  const payments = hits.filter(e => e.entryType !== 'transfer'),
    incoming = payments.filter(e => e.incoming),
    expenses = payments.filter(e => !e.incoming),
    onlyTransfers = !payments.length;
  const counted = onlyTransfers ? hits : expenses.length ? expenses : incoming,
    value = e => (onlyTransfers ? e.a : e.incoming ? -e.net : e.net),
    total = l => l.reduce((s, e) => s + value(e), 0);
  const k = monthKey(counted[counted.length - 1].d),
    sinceText = k === monthKey(counted[0].d) ? `in ${monthLabel(k)}` : `since ${monthLabel(k)}`,
    count = counted.length;
  const verb = onlyTransfers ? ' moved' : expenses.length ? '' : ' received';
  const sentence = [
    count === 1
      ? `Once${verb} ${sinceText}.`
      : `${count} times${verb} ${sinceText}, on average ${e0(total(counted) / count)}.`,
    expenses.length && incoming.length ? `Also ${e2(total(incoming))} received.` : '',
    !onlyTransfers && payments.length < hits.length ? 'Transfers aren’t counted.' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const n = state.searchLimit || SEARCH_PAGE,
    shown = hits.slice(0, n),
    months = [...new Set(shown.map(e => monthKey(e.d)))];
  // All expenses of one category: the row only names the day
  const single = !incoming.length && !onlyTransfers && hits.every(e => e.c && e.c === hits[0].c);
  return `${masthead(heroNumber(total(counted), true), sentence)}${chips}${searchBars(counted, value)}
  ${months
    .map(
      j =>
        `<h2><span>${monthLabel(j)}</span><small>${e2(total(counted.filter(e => monthKey(e.d) === j)))}</small></h2>${shown
          .filter(e => monthKey(e.d) === j)
          .map(e => e.html(single ? { dayOnly: true } : { showDate: true }))
          .join('')}`,
    )
    .join('')}
  ${more(hits.length > n)}`;
}
export function searchPage() {
  // Focus the field on entering, not on redraw: otherwise the keyboard pops up after every change
  const isEntering = !document.getElementById('q');
  requestAnimationFrame(() => {
    const f = document.getElementById('q');
    if (isEntering && f && !draft) f.focus({ preventScroll: true });
  });
  return `<div class="top-line search-row"><label class="search-field">${ico('search', 19)}<input id="q" type="search" placeholder="Merchant or amount" value="${esc(state.searchText)}" aria-label="Search transactions" autocomplete="off" enterkeyhint="search"></label>${roundButton('x', 'Close', 'data-act="finishSearch"')}</div>
  <div id="results">${searchHits()}</div>`;
}
/** Redraws only the results, so field and keyboard stay */
const redrawHits = () => {
  document.getElementById('results').innerHTML = searchHits();
};

/** A selection redraws the results and keeps focus */
const searchChoice = (field, el) => {
  if (state[field] === el.value) return;
  state[field] = el.value;
  state.searchLimit = 0;
  redrawHits();
  document.getElementById(el.id).focus({ preventScroll: true });
};

registerActions({
  sMore() {
    state.searchLimit = state.searchLimit
      ? state.searchLimit + SEARCH_PAGE
      : isSearchActive()
        ? 2 * SEARCH_PAGE
        : SEARCH_PAGE;
    redrawHits();
  },
  // Draw right within the tap and focus the field: only then does the iPhone open the keyboard
  searchOpen() {
    history.pushState(null, '', '#search');
    enterRoute('search', '');
    if (draft) closeSheet();
    render('search');
    document.getElementById('q').focus({ preventScroll: true });
  },
  finishSearch() {
    state.searchText = '';
    state.searchCategory = 'all';
    state.searchPeriod = state.searchAmount = '';
    state.searchLimit = 0;
    ACTIONS.closeOverlay();
  },
});
registerInputs({
  q(el) {
    if (state.searchText === el.value) return;
    state.searchText = el.value;
    state.searchLimit = 0;
    redrawHits();
  },
  'filter-period': el => searchChoice('searchPeriod', el),
  'filter-category': el => searchChoice('searchCategory', el),
  'filter-amount': el => searchChoice('searchAmount', el),
});
