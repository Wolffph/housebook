/** The sheets “How this number is made up” (balance at month end) and the plan comparison */
import { addM, CUR, formatShortDate, monthKey, monthName } from '../core/dates.js';
import { e0, e2, signed0, signed2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import {
  accountEnd,
  endBalance,
  bankNow,
  bankWhen,
  DIFF_MIN,
  firstActual,
  model,
  planCompare,
  projectMonthEnd,
  unassignedNet,
} from '../model/forecast.js';
import { isClosed } from '../model/items.js';
import { potTransfers } from '../model/matching.js';
import { upcomingSum } from '../model/upcoming.js';
import { registerActions } from '../ui/actions.js';
import { earlyNote, listRow, planDifferenceText } from '../ui/components.js';
import { iconForName } from '../ui/icons.js';
import { head, setDraft, showSheet } from '../ui/sheet.js';

/** The whole sheet: the lines up to the balance at month end, then the hints */
function showBreakdown(lede, rows, hints) {
  const name = monthName(CUR);
  showSheet(`${head(`End of ${name} ${e0(accountEnd())}`)}
    <p class="lede">${lede}</p>
    ${rows.join('')}<div class="row sum"><span class="grow">End of ${name}</span><span class="amt">${e2(accountEnd())}</span></div>
    ${hints
      .filter(Boolean)
      .map(h => `<p class="hint">${h}</p>`)
      .join('')}`);
}
const line = (t, s, v, sym) => listRow({ t, s, v, sym });
/** A line with a signed amount, money coming in highlighted */
const amountLine = (t, s, v, sym) =>
  listRow({ t, s, v: signed2(v), cls: v > 0 ? 'plus' : '', sym, tone: v > 0 ? 'blue' : '' });
const budgetLine = a => line('Budget still open', 'if you spend it all', e2(-a), 'n_month');

/** With a bank balance from this month: the real balance plus what is still to come */
function showFromBank(forecast) {
  showBreakdown(
    'The calculation starts from the real balance and only adds what is still to come this month.',
    [
      line('Balance according to the bank', bankWhen(forecast.bank), e2(forecast.bank.total), 'n_account'),
      // Contract payments are tappable: already arrived, not this month, no longer coming (openExpected)
      ...forecast.expected.map(i =>
        listRow({
          t: esc(i.name),
          s: i.late ? `was due on ${formatShortDate(i.d)}, not in yet` : `expected on ${formatShortDate(i.d)}`,
          v: signed2(i.a),
          cls: i.a > 0 ? 'plus' : '',
          sym: iconForName(i.name, i.a > 0 ? 'incoming' : 'receipt'),
          tone: i.a > 0 ? 'blue' : '',
          a: i.v ? `data-act="expopen" data-p="${i.p}" data-v="${i.v}"` : '',
        }),
      ),
      forecast.upcoming ? line('Upcoming', 'not debited yet', e2(-forecast.upcoming), 'clock') : '',
      budgetLine(forecast.open),
    ],
    [
      earlyNote(),
      'Tap an expected payment if it’s already there, won’t come this month or won’t come at all. The app keeps counting overdue payments until they arrive. Occasional contracts aren’t included.',
    ],
  );
}
/** Without one: from the balance at the end of the previous month, the plan and what has been spent */
function showFromPlan() {
  const month = model(CUR),
    name = monthName(CUR),
    upcoming = upcomingSum(CUR),
    bank = bankNow(),
    previous = addM(CUR, -1),
    transfers = potTransfers(CUR),
    unassigned = unassignedNet(CUR);
  let balanceSource = 'calculated';
  if (isClosed(previous)) balanceSource = 'according to the bank';
  else if (previous < firstActual()) balanceSource = 'not known yet';
  showBreakdown(
    `Without a bank balance from ${name}, the app calculates from the end of ${monthName(previous)} using your plan and what you’ve spent.`,
    [
      line(`Balance at end of ${monthName(previous)}`, balanceSource, e2(endBalance(previous)), 'n_account'),
      amountLine('Income', 'as planned', month.income, 'incoming'),
      amountLine('Fixed costs', 'as planned', -month.fix, 'receipt'),
      amountLine('Saving', 'as planned', -month.save, 'piggyBank'),
      Math.abs(transfers) >= 0.005
        ? amountLine('Transfers', 'between pots and current account', transfers, 'swap')
        : '',
      amountLine('Spent', upcoming ? `incl. ${e0(upcoming)} upcoming` : '', -month.spentVar, 'tag'),
      Math.abs(unassigned) >= 0.005
        ? amountLine('No category', 'older advances and refunds', -unassigned, 'receipt')
        : '',
      budgetLine(month.open),
    ],
    [
      state.pending.length ? 'Open suggestions count once you confirm them.' : '',
      bank
        ? `Balance according to the bank ${e0(bank.total)}, ${bankWhen(bank)}.${monthKey(bank.d) !== CUR ? ` From the first bank sync in ${name}, the calculation starts from the real balance.` : ''}`
        : '',
    ],
  );
}
/**
 * Sheet “How this number is made up”: every line up to the balance at month end (accountEnd). With a bank balance from
 * this month it starts there, otherwise at the end of the previous month like the forecast. No comparison with the
 * plan; openCompare shows that.
 */
export function openRealistic() {
  const forecast = projectMonthEnd();
  setDraft({ type: 'info' });
  if (forecast) showFromBank(forecast);
  else showFromPlan();
}
/** The second line of a comparison row: what the difference is made of */
function comparisonDetail(r) {
  const insteadOf = `${e0(r.actual)} instead of ${e0(r.plan)}`;
  switch (r.type) {
    case 'cat': {
      const spent = r.back >= 0.5 ? `${e0(r.out)} spent, ${e0(r.back)} refunded, plan ${e0(r.plan)}` : insteadOf;
      return `${spent}${r.yearly ? ', from the yearly budget' : ''}`;
    }
    case 'items':
      return `${esc(r.label)}, ${insteadOf}`;
    case 'pend':
      return r.n === 1 ? 'One transaction without category' : `${r.n} transactions without category`;
    case 'small':
      return `each under ${e0(DIFF_MIN)}`;
    default:
      return 'such as ignored or unassigned transactions';
  }
}
/**
 * Rows of the plan comparison (planCompare), in the sheet and on the page for a closed month. Categories lead to their
 * transactions, empty groups are left out.
 */
export function compareGroups(comparison, k) {
  const row = (r, s, v, cls) =>
    listRow({
      t: esc(r.name),
      s,
      v,
      cls,
      a: r.type === 'cat' ? `data-act="category" data-c="${r.id}" data-m="${k}"` : '',
    });
  const group = (title, rows, render) => (rows.length ? `<h2>${title}</h2>${rows.map(render).join('')}` : '');
  const big = comparison.rows
      .filter(r => Math.abs(r.effect) >= 0.5)
      .sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect)),
    open = comparison.open.filter(o => o.a >= 0.5);
  return `${group(
    'Worse',
    big.filter(r => r.effect < 0),
    r => row(r, comparisonDetail(r), signed0(r.effect), ''),
  )}
  ${group(
    'Better',
    big.filter(r => r.effect > 0),
    r => row(r, comparisonDetail(r), signed0(r.effect), 'plus'),
  )}
  ${group(`Still open: ${e0(comparison.openSum)}`, open, o => row({ ...o, type: 'cat' }, `${e0(o.plan - o.a)} of ${e0(o.plan)}`, e0(o.a), ''))}
  ${open.length ? '<p class="hint">Whatever you don’t spend of this improves your result.</p>' : ''}${comparison.hasSuggestions ? '<p class="hint">Open suggestions already count.</p>' : ''}`;
}
/** What went better and worse than planned in month k and what is still open */
export function openCompare(k) {
  const comparison = planCompare(k);
  if (!comparison) return;
  setDraft({ type: 'info' });
  const note = k === CUR ? earlyNote() : '';
  showSheet(`${head(planDifferenceText(comparison.dev))}
  <p class="lede">${isClosed(k) ? `${monthName(k)} closed with ${e0(state.actual[k])}.` : `End of ${monthName(k)}: probably ${e0(accountEnd())}.`} Planned: ${e0(comparison.target)}.${note ? ` ${note}` : ''}</p>
  ${compareGroups(comparison, k)}
  ${!isClosed(k) && !projectMonthEnd() ? '<p class="hint">Without a bank balance from this month, the app only compares your budgets.</p>' : ''}`);
}

registerActions({
  realinfo: () => openRealistic(),
  plancmp: b => openCompare(b.dataset.m || CUR),
});
