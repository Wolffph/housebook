// Loans: the overview with its instalment chart, and the sheet of one loan with extra repayments and details.

import { addM, CUR, monthsBetween, monthYear, shortMonth } from '../core/dates.js';
import { inputAmount, e0, nf1, parseAmount, sum } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc, NUMBER_WORDS } from '../core/text.js';
import { lastClosed } from '../model/forecast.js';
import { interestRate, loanOf, simulateLoan, payoffMonth } from '../model/loans.js';
import { loansByPriority, baseTimeline, debtNow } from '../model/timeline.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { chartFrame, chartWidth, svgE, textWidth, svgText, yearAxis } from '../ui/charts.js';
import { heroNumber, listRow, masthead, monthOptions } from '../ui/components.js';
import { ico, loanIcon } from '../ui/icons.js';
import { draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/* ---------- all loans ---------- */

/**
 * Per open loan: the month it ends, whether debt is left then, and the interest from now on. With `all`, future
 * extra repayments count too.
 */
const loanPayoffs = all =>
  state.loans
    .filter(l => l.bal > 0.005)
    .map(loan => {
      const rows = simulateLoan({ ...loan, all }),
        last = rows[rows.length - 1];
      return {
        loan,
        end: last ? last.k : loan.asOf || CUR,
        unpaid: !!last && last.bal > 0.5,
        interest: sum(rows.filter(r => r.k >= CUR).map(r => r.interest)),
      };
    });
const latestEnd = payoffs =>
  payoffs
    .map(p => p.end)
    .sort()
    .pop();
/** All instalments per month as steps: rose what still goes out, green what is freed up with each end */
function instalmentChart(payoffs) {
  const running = payoffs.filter(p => p.end >= CUR),
    monthlyAt = m => sum(running.filter(p => monthsBetween(CUR, p.end) >= m).map(p => p.loan.rate)),
    monthlyNow = monthlyAt(0);
  if (!(monthlyNow > 0)) return '';
  const w = chartWidth(),
    top = 14,
    bottom = 166,
    steps = [...new Set(running.map(p => monthsBetween(CUR, p.end) + 1))].sort((a, b) => a - b);
  const lastStep = steps[steps.length - 1],
    months = lastStep + Math.max(2, Math.round(lastStep * 0.08)),
    X = m => 20 + (m / months) * (w - 20),
    Y = v => bottom - (v / monthlyNow) * (bottom - top),
    f = v => v.toFixed(1);
  const stairs = list => list.map(m => `H${f(X(m))}V${f(Y(monthlyAt(m)))}`).join(''),
    outline = `M20 ${f(Y(monthlyNow))}${stairs(steps)}`,
    first = steps[0];
  let svg =
    svgE('path', { d: `M20 ${bottom}V${f(Y(monthlyNow))}${stairs(steps)}H20Z`, fill: 'var(--rose-1)' }) +
    svgE('path', {
      d: `M${f(X(first))} ${f(Y(monthlyNow))}V${f(Y(monthlyAt(first)))}${stairs(steps.slice(1))}H${w}V${f(Y(monthlyNow))}Z`,
      fill: 'var(--mint-1)',
    }) +
    yearAxis(CUR, months, X, bottom) +
    svgE('path', {
      d: outline,
      fill: 'none',
      stroke: 'var(--ink)',
      'stroke-width': 2.5,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
    }) +
    svgE('circle', { cx: 20, cy: Y(monthlyNow), r: 6, fill: 'var(--ink)', stroke: 'var(--bg)', 'stroke-width': 2.5 });
  const count = running.length,
    amountText = `${e0(monthlyNow)} a month`,
    countText = `for ${NUMBER_WORDS[count] || count} ${count === 1 ? 'instalment' : 'instalments'}`,
    amountWidth = textWidth(amountText, true);
  const monthlyAtX = px => monthlyAt(Math.floor(((px - 20) / (w - 20)) * months));
  // The label sits in the pink area under the line, even if the first instalment already ends there
  const lineY = Y(monthlyAtX(34 + amountWidth)),
    y = Math.min(lineY + 28, bottom - 26);
  if (lineY < y - 12) svg += svgText(34, y, amountText, { g: 15, w: 600, f: 'ink' }) + svgText(34, y + 18, countText);
  const freedWidth = textWidth('freed up', true);
  if (Y(monthlyAtX(w - 16 - freedWidth)) > top + 40 && X(first) < w - 16 - freedWidth)
    svg += svgText(w - 12, top + 28, 'freed up', { a: 'end', g: 15, w: 600, f: 'mint-3' });
  return chartFrame(194, svg, {
    aria: `${amountText} ${countText}, all paid off by ${shortMonth(latestEnd(running))}`,
  });
}
/** The switch that adds the planned extra repayments to the view; nothing is saved */
function extrasSwitch(withExtras, scheduled) {
  const payoffs = loanPayoffs(true);
  const outcome = payoffs.some(p => p.unpaid)
    ? 'still not finished even then'
    : `finished in ${monthYear(latestEnd(payoffs))}`;
  return `<button class="info-card kr-with" data-act="loanWith" role="switch" aria-checked="${withExtras}"><span class="grow"><span class="t1">With extra repayments</span><span class="t2">${e0(scheduled)} planned, ${outcome}</span></span><span class="tgl" aria-hidden="true"></span></button>`;
}
/** The overview of all loans; `withExtras` also counts the planned extra repayments */
export function openDebt(withExtras = false) {
  setDraft({ type: 'debt', withIt: withExtras, fresh: () => openDebt(draft.withIt) });
  const timeline = baseTimeline(),
    owed = sum(state.loans.map(l => debtNow(l, timeline))),
    payoffs = loanPayoffs(withExtras),
    end = latestEnd(payoffs);
  const scheduled = sum(state.loans.flatMap(l => l.extras.filter(x => x.m > CUR).map(x => x.a)));
  let sentence = `owed, all paid off by ${end && monthYear(end)}.`;
  if (!payoffs.length) sentence = 'Everything is paid off.';
  else if (payoffs.some(p => p.unpaid)) sentence = 'owed. These instalments won’t pay it all off.';
  const row = loan => {
    const payoff = payoffs.find(p => p.loan === loan),
      sym = loanIcon(loan);
    return listRow({
      t: esc(loan.name),
      s: !payoff ? 'paid off' : `${e0(loan.rate)} a month${payoff.unpaid ? '' : ` until ${shortMonth(payoff.end)}`}`,
      v: e0(debtNow(loan, timeline)),
      sym,
      tone: sym === 'mo' ? 'aqua' : '',
      a: `data-act="loan" data-l="${loan.id}"`,
    });
  };
  showSheet(`${head('Loans', 'Done')}
  ${masthead(heroNumber(owed), sentence)}
  ${instalmentChart(payoffs)}
  <div class="kr-list">${loansByPriority()
    .concat(state.loans.filter(l => l.bal <= 0.005))
    .map(row)
    .join('')}
  ${listRow({ t: 'Interest until the end', v: e0(sum(payoffs.map(p => p.interest))) })}</div>
  ${scheduled > 0.5 ? extrasSwitch(withExtras, scheduled) : ''}
  ${payoffs.length ? '<button class="btn primary" data-act="canAfford" data-v="repay">Check extra repayment</button>' : ''}
  <p class="hint">Extra repayments are voluntary. A future one only counts in Account and the plan once its month arrives.</p>`);
}

/* ---------- one loan ---------- */

/** Remaining debt until the end: area and line with the planned extra repayments, dashed without them */
function remainingDebtChart(loan, withExtras, without) {
  const asOf = loan.asOf || CUR,
    w = chartWidth(),
    top = 10,
    bottom = 130,
    length = Math.max(withExtras.length, without.length, 1),
    months = length + Math.max(1, Math.round(length * 0.04));
  const X = m => 20 + (m / months) * (w - 20),
    Y = v => bottom - (v / (loan.bal || 1)) * (bottom - top);
  const line = rows =>
    [loan.bal, ...rows.map(r => r.bal)].map((v, m) => `${m ? 'L' : 'M'}${X(m).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  return chartFrame(
    158,
    svgE('path', { d: `${line(withExtras)}L${X(withExtras.length).toFixed(1)} ${bottom}H20Z`, fill: 'var(--rose-1)' }) +
      yearAxis(asOf, months, X, bottom) +
      (without.length > withExtras.length
        ? svgE('path', {
            d: line(without),
            fill: 'none',
            stroke: 'var(--ink2)',
            'stroke-width': 1.5,
            'stroke-dasharray': '3 4',
          })
        : '') +
      svgE('path', {
        d: line(withExtras),
        fill: 'none',
        stroke: 'var(--ink)',
        'stroke-width': 2.5,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }),
    { aria: `${loan.name}: remaining debt of ${e0(loan.bal)} until ${monthYear(withExtras[withExtras.length - 1].k)}` },
  );
}
/** What is left to repay in month k, not counting an extra repayment already planned for it */
export function payoffAmountAt(loan, k) {
  const row = simulateLoan({ ...loan, all: true, extras: loan.extras.filter(x => x.m !== k) }).find(r => r.k === k);
  return row ? row.bal : 0;
}
export function openLoan(id) {
  const loan = loanOf(id),
    sim = simulateLoan({ ...loan, all: true }),
    without = simulateLoan({ ...loan, extras: [] }),
    payoff = payoffMonth(loan),
    interest = interestRate(loan),
    asOf = loan.asOf || CUR,
    extras = loan.extras.slice().sort((a, b) => a.m.localeCompare(b.m));
  setDraft(
    draft && draft.type === 'loan' && draft.id === id
      ? draft
      : {
          type: 'loan',
          id,
          bal: inputAmount(loan.bal),
          asOf: loan.asOf || lastClosed(),
          rate: inputAmount(loan.rate),
          til: inputAmount(loan.til),
          extraMonth: addM(CUR, 1),
          extraAmount: '',
        },
  );
  let sentence = `Paid off in ${payoff && monthYear(payoff)}.`;
  if (!sim.length) sentence = 'Already paid off.';
  else if (payoff >= '2045-12' && sim[sim.length - 1].bal > 0.5) sentence = 'The loan won’t be paid off this way.';
  const interestText = interest > 0.05 ? `About ${nf1.format(interest)}% interest a year.` : 'Interest-free.';
  const slower =
    sim.length && without.length > sim.length
      ? ` Without extra repayments, not until ${monthYear(without[without.length - 1].k)}.`
      : '';
  showSheet(`${head(esc(loan.name), 'Done')}
  ${masthead(heroNumber(loan.bal), `Remaining debt at end of ${monthYear(asOf)}. ${sentence} ${interestText}${slower}`)}
  ${sim.length ? remainingDebtChart(loan, sim, without) : ''}
  <h2>Extra repayments</h2>${extras.some(x => x.m > CUR) ? '<p class="hint">Extra repayments are voluntary. A future one only counts in Account and the plan once its month arrives.</p>' : ''}
  ${extras.map(x => `<div class="row"><span class="grow"><span class="t1">${monthYear(x.m)}</span>${x.m < CUR ? '<span class="t2">already paid</span>' : ''}</span><span class="amt">${e0(x.a)}</span><button class="x" data-act="lxdel" data-k="${x.m}" aria-label="Delete extra repayment, ${monthYear(x.m)}">${ico('x', 18, 2)}</button></div>`).join('')}
  <div class="two"><label><span class="flabel">Month</span><select class="field" id="lxm">${monthOptions(CUR, payoff > addM(CUR, 12) ? payoff : addM(CUR, 12), draft.extraMonth)}</select></label>
  <label><span class="flabel">Amount in €</span><input class="field" id="lxa" inputmode="decimal" placeholder="e.g. 2,000" value="${esc(draft.extraAmount)}"></label></div>
  <div class="btn-row"><button class="btn" data-act="lrest">Pay off in full</button><button class="btn primary" data-act="lxsave" id="lxsave">Add to plan</button></div>
  <h2>Loan details</h2>
  <div class="two"><label><span class="flabel">Remaining debt in €</span><input class="field" id="lbal" inputmode="decimal" value="${esc(draft.bal)}"></label>
  <label><span class="flabel">As of end of</span><select class="field" id="lasof">${monthOptions(addM(CUR, -12), CUR, draft.asOf)}</select></label></div>
  <div class="two"><label><span class="flabel">Monthly instalment in €</span><input class="field" id="lrate" inputmode="decimal" value="${esc(draft.rate)}"></label>
  <label><span class="flabel">of which repayment in €</span><input class="field" id="ltil" inputmode="decimal" value="${esc(draft.til)}"></label></div>
  <p class="hint">The instalment counts as a fixed cost; the repayment lowers the remaining debt.${interest > 0.05 ? ' Interest follows from this, and the repayment grows with each instalment.' : ''}</p>
  <button class="btn wide" data-act="lsave" style="margin-top:14px">Save loan details</button>`);
  updateExtraButton();
}
function updateExtraButton() {
  document.getElementById('lxsave').disabled = !(parseAmount(draft.extraAmount) > 0);
}
function saveLoanDetails() {
  const loan = loanOf(draft.id),
    instalment = parseAmount(draft.rate),
    repayment = parseAmount(draft.til),
    bal = parseAmount(draft.bal);
  if (!(instalment > 0) || !(repayment > 0) || repayment > instalment || !(bal >= 0)) {
    toast('Repayment must be above 0 and at most the instalment');
    return;
  }
  loan.rate = instalment;
  loan.til = repayment;
  loan.bal = bal;
  loan.asOf = draft.asOf;
  Store.saveProfile();
  toast(`${loan.name}: instalment ${e0(instalment)}, paid off in ${monthYear(payoffMonth(loan))}`);
  openLoan(draft.id);
  rerender();
}
function addExtraRepayment() {
  const loan = loanOf(draft.id),
    a = parseAmount(draft.extraAmount),
    m = draft.extraMonth;
  loan.extras = loan.extras.filter(x => x.m !== m).concat({ m, a });
  draft.extraAmount = '';
  toast(`Extra repayment ${e0(a)} in ${monthYear(m)}, paid off in ${monthYear(payoffMonth(loan))}`);
  Store.saveProfile();
  openLoan(draft.id);
  rerender();
}
function deleteExtraRepayment(k) {
  const loan = loanOf(draft.id);
  loan.extras = loan.extras.filter(x => x.m !== k);
  toast(`Extra repayment deleted, paid off in ${monthYear(payoffMonth(loan))}`);
  Store.saveProfile();
  openLoan(draft.id);
  rerender();
}

registerActions({
  loan(b) {
    setDraft(null);
    openLoan(b.dataset.l);
  },
  lrest() {
    draft.extraAmount = inputAmount(payoffAmountAt(loanOf(draft.id), draft.extraMonth));
    openLoan(draft.id);
  },
});
registerUndoable({
  lsave: () => saveLoanDetails(),
  lxsave: () => addExtraRepayment(),
  lxdel: b => deleteExtraRepayment(b.dataset.k),
});
registerInputs({
  lrate(f) {
    draft.rate = f.value;
  },
  ltil(f) {
    draft.til = f.value;
  },
  lbal(f) {
    draft.bal = f.value;
  },
  lasof(f) {
    draft.asOf = f.value;
  },
  lxm(f) {
    draft.extraMonth = f.value;
  },
  lxa(f) {
    draft.extraAmount = f.value;
    updateExtraButton();
  },
});
