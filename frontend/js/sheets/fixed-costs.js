/**
 * The sheet “Contracts in <month>”: fixed costs, savings, loans and income, each payment with its status, as a list
 * and a calendar.
 */
import {
  addM,
  CUR,
  daysInMonth,
  dParse,
  dShort,
  dueDate,
  formatLongDay,
  monthKey,
  monthLabel,
  monthName,
  ordinal,
  pad2,
  oneTo,
  TODAY,
} from '../core/dates.js';
import { e0, e2, formatWhole, signed2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND, LOAN_ITEM } from '../core/stored.js';
import { joinWithAnd, capitalise, esc } from '../core/text.js';
import { contractAmount, isDue, isSkipped, isExpected, euroAmount, itemOf, planFor } from '../model/items.js';
import { loanInstalments, loanOf } from '../model/loans.js';
import {
  expectedAmount,
  fixedPayments,
  budgetLines,
  loanDay,
  matchTransactions,
  transactionMonth,
} from '../model/matching.js';
import { contractOf } from '../model/pending.js';
import { registerActions } from '../ui/actions.js';
import { heroNumber, listRow, masthead } from '../ui/components.js';
import { itemIcon, loanIcon } from '../ui/icons.js';
import { head, setDraft, showSheet } from '../ui/sheet.js';
import { itemsWithoutContract } from './contracts.js';

/** A month’s fixed costs, income, savings and loans with status per contract */
export function fixedStatus(k) {
  const near = new Set([addM(k, -1), k, addM(k, 1)]);
  const all = state.tx.filter(t => near.has(monthKey(t.d)) && t.k && t.k !== KIND.ignored && t.k !== KIND.unassigned);
  // Contract and month per transaction as in the actuals (txMatch), also without a fixed assignment: payments assigned
  // by hand count as arrived; loan instalments by loanMonth, otherwise the booking month
  const matched = matchTransactions(),
    monthTx = all.filter(t => transactionMonth(t, matched) === k),
    groups = [];
  const contractRow = (x, v) => {
    const hit = monthTx.filter(t => t.p === x.id && (matched.get(t.id) || {}).v === v),
      paid = hit.reduce((s, t) => s + Math.abs(t.a), 0),
      due = isExpected(v, k),
      date = dueDate(v, k);
    if (!hit.length && !due && !(isSkipped(v, k) && isDue(v, k))) return null;
    let status,
      cls = '';
    if (hit.length) {
      const diff = +v.a ? paid - contractAmount(x, v, k) : 0;
      status = `✓ ${e2(paid)}${Math.abs(diff) >= 0.5 ? `, ${signed2(diff)}` : ''}`;
      cls = Math.abs(diff) >= 0.5 && diff > 0 && x.g !== 'in' ? 'w' : 'ok';
    } else if (!due) status = 'not this month';
    else if (v.occ) status = 'occasional';
    else if (date >= TODAY)
      status = `due ${monthKey(date) === k ? `on the ${ordinal(+date.slice(8, 10))}` : dShort(date)}`;
    else {
      status = 'still missing';
      cls = 'w';
    }
    return {
      name: v.name,
      plan: contractAmount(x, v, k) || 0,
      status,
      cls,
      tickOff: !hit.length && !v.occ ? { p: x.id, v: v.id, m: k } : null,
      p: x.id,
      v: v.id,
      due: date,
      expected: expectedAmount(x, v, k),
      paid,
      tx: hit[0],
    };
  };
  state.items.forEach(x => {
    const rows = (x.contracts || []).map(v => contractRow(x, v)).filter(Boolean),
      loose = monthTx.filter(t => t.p === x.id && !matched.has(t.id));
    loose.forEach(t =>
      rows.push({
        name: t.n,
        plan: 0,
        status: `✓ ${e2(Math.abs(t.a))}`,
        cls: 'ok',
        p: x.id,
        paid: Math.abs(t.a),
        tx: t,
      }),
    );
    if (!rows.length) return;
    const actual = monthTx.filter(t => t.p === x.id).reduce((s, t) => s + Math.abs(t.a), 0);
    groups.push({
      id: x.id,
      g: x.g,
      name: x.name,
      plan: planFor(x.id, k),
      actual,
      rows,
      open: rows.filter(r => r.status === 'still missing').length,
      soon: rows.filter(r => r.status.startsWith('due')).length,
    });
  });
  const loanRows = state.loans
    .filter(l => l.match || monthTx.some(t => t.l === l.id))
    .map(l => {
      const hit = monthTx.filter(t => t.l === l.id),
        paid = hit.reduce((s, t) => s + t.a, 0);
      return {
        name: l.name,
        plan: l.rate,
        status: hit.length ? `✓ ${e2(paid)}` : k < CUR ? 'still missing' : 'due',
        cls: hit.length ? 'ok' : k < CUR ? 'w' : '',
        l: l.id,
        due: `${k}-${pad2(Math.min(loanDay(l), daysInMonth(k)))}`,
        expected: l.rate,
        paid,
        tx: hit[0],
      };
    });
  if (loanRows.length)
    groups.push({
      id: LOAN_ITEM,
      g: 'fix',
      name: 'Loan instalments',
      plan: loanInstalments(k),
      actual: monthTx.filter(t => t.l).reduce((s, t) => s + t.a, 0),
      rows: loanRows,
      open: loanRows.filter(r => r.status === 'still missing').length,
      soon: loanRows.filter(r => r.status === 'due').length,
    });
  return groups;
}
/** A future month: what falls due then, in the same groups as fixedStatus */
function fixedPlanned(k) {
  const groups = [],
    group = (id, g, name) => groups.find(x => x.id === id) || groups[groups.push({ id, g, name, rows: [] }) - 1];
  fixedPayments(k).forEach(f => {
    const x = f.l ? null : itemOf(f.p),
      target = x ? group(x.id, x.g, x.name) : group(LOAN_ITEM, 'fix', 'Loan instalments'),
      v = x && f.v && contractOf(x, f.v);
    let status = 'planned';
    if (f.notExpected) status = v && isSkipped(v, k) ? 'not this month' : 'occasional';
    target.rows.push({
      name: f.name,
      plan: Math.abs(f.a),
      expected: Math.abs(f.a),
      paid: 0,
      status,
      cls: '',
      due: f.d,
      ...(x ? { p: x.id, v: f.v } : { l: f.l, extra: f.extra }),
    });
  });
  return groups;
}
const fixedGroups = k => (k > CUR ? fixedPlanned(k) : fixedStatus(k));
/**
 * How many of the expected payments are in and what still goes out or comes in; null if there are none. For future
 * months nothing is in yet: outflow and inflow are then everything that falls due.
 */
function fixedSummary(k, groups = fixedGroups(k)) {
  const rows = groups.flatMap(g => g.rows.map(r => ({ ...r, g: g.g }))).filter(fixedCounts);
  if (!groups.length) return null;
  const open = rows.filter(r => !r.status.startsWith('✓')),
    total = f => open.filter(f).reduce((s, r) => s + r.expected, 0);
  return {
    groups,
    count: rows.length,
    arrived: rows.length - open.length,
    missing: open.filter(r => r.status === 'still missing').length,
    outflow: total(r => r.g !== 'in'),
    inflow: total(r => r.g === 'in'),
  };
}
/**
 * The same only for contracts in the narrower sense, without savings, loans and income: matches the total above.
 * If there are none, everything counts.
 */
export const contractStatus = k => {
  const groups = fixedGroups(k),
    contractsOnly = groups.filter(FIXED_PARTS[0][1]);
  return fixedSummary(k, contractsOnly.length ? contractsOnly : groups);
};
export function fixedSentence(summary, k) {
  const parts = (from, on) =>
    [
      summary.outflow >= 0.5 ? `${e0(summary.outflow)} ${from}` : '',
      summary.inflow >= 0.5 ? `${e0(summary.inflow)} ${on}` : '',
    ].filter(Boolean);
  if (k > CUR)
    return [
      `${summary.count === 1 ? 'one payment' : `${summary.count} payments`} planned`,
      ...parts('going out', 'coming in'),
    ].join(', ');
  if (summary.arrived === summary.count)
    return summary.count === 1 ? 'The one payment is in' : `All ${summary.count} are in`;
  const rest = parts('still to go out', 'still to come in');
  let tail = rest.length ? `, ${rest.join(', ')}` : '';
  if (k < CUR) tail = `, ${summary.missing === 1 ? 'one missing' : `${summary.missing} missing`}`;
  return `${summary.arrived} of ${summary.count} are in${tail}`;
}
/** What a payment counts in the list and calendar: what was booked if it has arrived, otherwise the expected amount */
const fixedAmount = r => (r.status.startsWith('✓') ? r.paid : r.expected);
/** How often and on which day it comes */
function fixedWhen(r, k) {
  const x = r.p && itemOf(r.p),
    v = x && r.v && contractOf(x, r.v),
    l = r.l && loanOf(r.l);
  if (r.extra) return 'Extra repayment, only this month';
  if (l) return loanDay(l) > 30 ? 'every month at month end' : `every month on the ${ordinal(loanDay(l))}`;
  if (!v) return r.tx ? 'no contract' : `every month on the ${ordinal((x && x.day) || 1)}`;
  const n = +v.every || 1,
    day = ordinal(+v.day || 1);
  if (n === 1) return `every month on the ${day}`;
  if (n === 12) return `once a year, on ${+v.day || 1} ${monthName(isDue(v, k) || !v.anchor ? k : v.anchor)}`;
  return `every ${n} months, on the ${day}`;
}
/** Where the payment stands: booked (and how it differs from usual), overdue, expected, or the status itself */
function progressText(r) {
  if (r.status.startsWith('✓')) {
    const diff = r.plan ? r.paid - r.plan : 0;
    const differs = Math.abs(diff) >= 0.5 ? `, ${e2(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than usual` : '';
    return `booked on ${formatLongDay(r.tx.d)}${differs}`;
  }
  if (r.status === 'still missing') return r.due ? `was due on ${formatLongDay(r.due)}, not in yet` : 'not in yet';
  if (r.status.startsWith('due')) return r.due ? `expected on ${formatLongDay(r.due)}` : 'still to come';
  return r.status === 'planned' ? '' : r.status;
}
/** What tapping a payment leads to */
function tapAction(r, k) {
  if (r.status.startsWith('✓')) return `data-act="txk" data-id="${r.tx.id}"`;
  if (r.l) return `data-act="loan" data-l="${r.l}"`;
  if (!r.v) return `data-act="plan" data-c="${r.p}"`;
  return `data-act="${k === CUR ? 'expopen' : 'contract'}" data-p="${r.p}" data-v="${r.v}"`;
}
/**
 * A fixed payment: tapping leads to what you can do with it. Up to the current month it also shows how far along it is.
 */
function fixedLine(r, g, k) {
  const progress = progressText(r);
  const x = r.p && itemOf(r.p),
    sym = r.l ? loanIcon(loanOf(r.l) || { name: r.name }) : x ? itemIcon(x, r.name) : 'receipt';
  return (
    listRow({
      t: esc(r.name),
      s: `${fixedWhen(r, k)}${progress ? `<span class="t2">${capitalise(progress)}</span>` : ''}`,
      v: euroAmount(fixedAmount(r)),
      cls: g.g === 'in' ? 'plus' : '',
      a: tapAction(r, k),
      sym,
      noChevron: true,
    }) +
    (r.tickOff && r.status === 'still missing'
      ? `<button class="link-btn fixed-debit" data-act="fixedDebit" data-p="${r.tickOff.p}" data-v="${r.tickOff.v}" data-m="${r.tickOff.m}">${esc(r.name)} is paid, tick off</button>`
      : '')
  );
}
/** The four parts of the sheet; the first is contracts in the narrower sense: without savings and loans */
export const FIXED_PARTS = [
  ['Contracts', g => g.g === 'fix' && g.id !== LOAN_ITEM],
  ['Saving', g => g.g === 'save'],
  ['Loans', g => g.id === LOAN_ITEM],
  ['Income', g => g.g === 'in'],
];
export const fixedCounts = r => r.status !== 'not this month' && r.status !== 'occasional';
/** The month as a calendar, Monday first: on each day what contracts debit then, otherwise what comes in */
function fixedCalendar(groups, k) {
  const days = new Map(),
    add = (row, direction) => {
      const d = row.tx && monthKey(row.tx.d) === k ? row.tx.d : row.due;
      if (!d || monthKey(d) !== k || !fixedCounts(row)) return;
      const t = days.get(+d.slice(8, 10)) || { outgoing: 0, incoming: 0 };
      t[direction] += fixedAmount(row);
      days.set(+d.slice(8, 10), t);
    };
  groups.filter(FIXED_PARTS[0][1]).forEach(g => g.rows.forEach(r => add(r, 'outgoing')));
  groups.filter(g => g.g === 'in').forEach(g => g.rows.forEach(r => add(r, 'incoming')));
  const before = (dParse(`${k}-01`).getDay() + 6) % 7;
  const cells = oneTo(daysInMonth(k))
    .map(n => {
      const t = days.get(n);
      if (!t) return `<span>${n}</span>`;
      const v = t.outgoing || t.incoming,
        text = `${n} ${monthName(k)}: ${[t.outgoing ? `${e0(t.outgoing)} going out` : '', t.incoming ? `${e0(t.incoming)} coming in` : ''].filter(Boolean).join(', ')}`;
      return `<span class="${t.outgoing >= 500 ? 'debit heavy' : t.outgoing ? 'debit' : 'inflow'}${v >= 99999.5 ? ' tight' : ''}" role="img" aria-label="${text}">${n}<small>${formatWhole(v)}</small></span>`;
    })
    .join('');
  return `<div class="calendar">${'Mo Tu We Th Fr Sa Su'
    .split(' ')
    .map(t => `<em aria-hidden="true">${t}</em>`)
    .join('')}${'<span></span>'.repeat(before)}${cells}</div>`;
}
/** k: month of the sheet. Opening it from a list shows the payment’s month without the page switching to it */
export function openFixedCosts(k = state.month) {
  const summary = fixedSummary(k) || { groups: [] };
  setDraft({ type: 'fixedCosts', k });
  const title = head(`Contracts in ${monthLabel(k)}`, 'Done');
  // Fixed items without a payment in the list count with their plan, so the total matches the one in Cash flow
  const fix = budgetLines(k).fix.filter(p => p.id !== LOAN_ITEM),
    unmatched = fix.filter(p => p.v >= 0.005 && !summary.groups.some(g => g.id === p.id));
  if (!summary.groups.length && !unmatched.length) {
    showSheet(`${title}<p class="empty">There are no fixed payments in ${monthLabel(k)}.</p>`);
    return;
  }
  const without = k === CUR ? itemsWithoutContract() : [];
  const contracts = summary.groups
      .filter(FIXED_PARTS[0][1])
      .flatMap(g => g.rows)
      .filter(fixedCounts),
    total = fix.reduce((sum, p) => sum + p.v, 0),
    balance = contractStatus(k);
  const yearly = contracts
    .filter(r => {
      const x = r.p && itemOf(r.p),
        v = x && r.v && contractOf(x, r.v);
      return v && +v.every >= 12;
    })
    .reduce((s, r) => s + fixedAmount(r), 0);
  const parts = FIXED_PARTS.map(([name, belongs], i) => {
    const entries = summary.groups
      .filter(belongs)
      .flatMap(g => g.rows.map(r => ({ a: fixedAmount(r), html: fixedLine(r, g, k) })))
      .concat(
        i
          ? []
          : unmatched.map(p => ({
              a: p.v,
              html: listRow({
                t: esc(p.name),
                s: 'No contract, planned',
                v: euroAmount(p.v),
                a: `data-act="plan" data-c="${p.id}"`,
                sym: itemIcon(itemOf(p.id)),
                noChevron: true,
              }),
            })),
      )
      .sort((a, b) => b.a - a.a);
    return entries.length
      ? `<h2${i ? '' : ' class="first-item"'}><span>${name}</span>${i ? '' : '<small>by amount</small>'}</h2>${entries.map(x => x.html).join('')}`
      : '';
  }).join('');
  showSheet(`${title}
  ${masthead(heroNumber(total), yearly >= 0.5 ? `of which ${e0(yearly)} only once a year.` : balance ? `${capitalise(fixedSentence(balance, k))}.` : '')}
  ${fixedCalendar(summary.groups, k)}
  ${parts}
  ${without.length ? `<h2>No contract</h2>${listRow({ t: `${joinWithAnd(without.map(x => esc(x.name)))}`, s: `The bank sync doesn’t recognise ${without.length === 1 ? 'the payment' : 'these payments'}. Create a contract?`, a: 'data-act="without-contract"', sym: 'warn' })}` : ''}`);
}

registerActions({
  fixedCosts: b => openFixedCosts(b.dataset.m),
  // Tick off as everywhere (vmark with Undo), then the sheet with the new state
  fixedDebit(b) {
    const k = b.dataset.m;
    b.dataset.act = 'vmark';
    b.click();
    openFixedCosts(k);
  },
});
