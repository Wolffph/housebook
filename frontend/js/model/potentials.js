/**
 * Savings potential: subscriptions and the notes on plans that are off. Two measures: savings potential is real money
 * (spend less, cancel, check a contract that got dearer). Room in the plan means the plan is above the actual figures:
 * lowering it makes the buffer more honest but saves nothing.
 *
 * A note: {key, type, kind, tag, perYear, sum, text, link, detail, chart?, opts}. `kind` is 'savings' or 'slack';
 * empty counts nowhere (idle money, less income than planned). `perYear` is what the row shows, `sum` what counts
 * towards the total (for subscriptions only those marked to cancel). Every option is {id, label, hint, action} plus
 * what applying it needs (a: amount, c: item, m: month).
 */
import { addM, CUR, dParse, monthKey, monthName, monthYear, MONTH_SHORT, range, TODAY } from '../core/dates.js';
import { ceil5, e0, mean, median, pct, roundTo10, roundTo100 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { endBalance, model, planDrift } from './forecast.js';
import { active, catName, euroAmount, planFor, stageFor, toYearly, yearInfo } from './items.js';
import { merchantOf } from './matching.js';

/** At least three payments about a month apart, amounts within 10 %, the last one at most 45 days ago */
export function subscriptionList() {
  const byMerchant = new Map();
  state.tx
    .filter(t => t.a > 0 && !t.from && !t.k)
    .forEach(t => {
      const m = merchantOf(t.n).toLowerCase();
      if (!m) return;
      (byMerchant.get(m) || byMerchant.set(m, []).get(m)).push(t);
    });
  const subscriptions = [];
  byMerchant.forEach((list, m) => {
    list.sort((a, b) => a.d.localeCompare(b.d));
    const last = list.slice(-6);
    if (last.length < 3) return;
    const gapDays = last.slice(1).map((t, i) => (dParse(t.d) - dParse(last[i].d)) / 864e5);
    const typical = median(last.map(t => t.a));
    const newest = last[last.length - 1];
    if (
      gapDays.every(g => g >= 25 && g <= 35) &&
      last.every(t => Math.abs(t.a - typical) <= typical * 0.1) &&
      (dParse(TODAY) - dParse(newest.d)) / 864e5 <= 45
    )
      subscriptions.push({ m, name: merchantOf(newest.n), monthly: typical, cat: newest.c });
  });
  return subscriptions.sort((a, b) => b.monthly - a.monthly);
}

const monthLabels = months => months.map(k => MONTH_SHORT[+k.slice(5) - 1]);
const monthInitials = months => months.map(k => MONTH_SHORT[+k.slice(5) - 1][0]);

/**
 * Note for a category with a yearly budget: “Too fast” only when the yearly budget gets tight (as under Month); no
 * “Plan too high”, as half a year says nothing about rare purchases. A monthly category with no spending at all in
 * the period: instead of “lower plan to €0”, suggest switching to a yearly budget. null means no note, undefined
 * that the usual monthly rules apply.
 */
function yearlyNote(c, months, spent, plans, next) {
  const chart = { labels: monthLabels(months), vals: spent, ref: mean(plans) };
  if (c.yearly) {
    const year = yearInfo(c.id, CUR);
    if (!year.over && !year.tight) return null;
    const ahead = year.over ? year.spent - year.budget : year.spent - year.pace * year.budget;
    return {
      key: `schnell:${c.id}`,
      type: 'tooFast',
      kind: 'savings',
      cat: c.id,
      tag: 'Too fast',
      perYear: roundTo10(ahead),
      text: year.over
        ? `${esc(c.name)} is ${e0(-year.left)} over its yearly budget`
        : `${esc(c.name)} has used ${pct(year.share)} of its yearly budget`,
      link: 'Raise the yearly budget or spend less on purpose',
      detail: `${e0(year.spent)} of ${e0(year.budget)} since ${monthName(year.from)}, with ${pct(year.pace)} of the year gone. Change the yearly amount in the category’s plan.`,
      chart,
      opts: [],
    };
  }
  const planned = stageFor(c.id, next);
  if (spent.some(v => v > 0) || !(planned > 0) || mean(plans) < 10) return undefined;
  return {
    key: `jahr:${c.id}`,
    type: 'year',
    kind: '',
    cat: c.id,
    tag: 'Irregular',
    perYear: roundTo10(toYearly(planned)),
    amtLabel: `${e0(toYearly(planned))} a year`,
    text: `${esc(c.name)} has had no spending for ${months.length} months`,
    link: 'Switch to a yearly budget',
    detail: `Planned: ${e0(planned)} a month. If the spending only comes now and then, a yearly budget fits: the plan still counts a twelfth each month, purchases count in the month they happen. You’re only warned when the yearly budget gets tight.`,
    chart,
    opts: [
      {
        id: 'yearly',
        label: `Yearly budget: ${e0(toYearly(planned))}`,
        hint: `Instead of ${e0(planned)} a month. Change the amount in the category’s plan.`,
        action: 'Switch to a yearly budget',
      },
    ],
  };
}

/** Categories whose plan is too high or too low compared with the given months */
function categoryNotes(months, next) {
  const n = months.length,
    notes = [];
  active().forEach(c => {
    const spent = months.map(k =>
      state.tx.filter(t => monthKey(t.d) === k && t.c === c.id && !t.from).reduce((s, t) => s + t.a, 0),
    );
    const plans = months.map(k => planFor(c.id, k));
    // Yearly budgets and categories with no spending at all have their own rules, no monthly suggestions
    const yearly = yearlyNote(c, months, spent, plans, next);
    if (yearly !== undefined) {
      if (yearly) notes.push(yearly);
      return;
    }
    const avg = mean(spent),
      avgPlan = mean(plans),
      monthsUnder = spent.filter((v, i) => v < plans[i]).length,
      monthsOver = spent.filter((v, i) => v > plans[i]).length;
    // Compare with the stage, not with a one-off next month
    const planned = stageFor(c.id, next),
      chart = { labels: monthLabels(months), vals: spent, ref: avgPlan },
      target = ceil5(avg);
    // Plan too high; several are bundled into one note (bundleTooHigh). Categories that should be calculated
    // differently (such as a yearly budget) can be excluded here with a condition.
    // avg > 0: large refunds push the average below zero, which must not become a budget
    if (avg > 0 && monthsUnder >= n - 1 && avgPlan - avg >= Math.max(10, avgPlan * 0.15) && target < planned)
      notes.push({
        key: `hoch:${c.id}`,
        type: 'planTooHigh',
        kind: 'slack',
        cat: c.id,
        tag: 'Plan too high',
        perYear: roundTo10((avgPlan - avg) * 12),
        avg,
        avgPlan,
        cur: planned,
        target,
        text: `${esc(c.name)}: for ${n} months, on average ${e0(avgPlan - avg)} under plan`,
        link: `Lower plan to ${e0(target)}`,
        detail: `On average ${e0(avg)} against a plan of ${e0(avgPlan)}. That’s ${e0(avgPlan - avg)} a month you can plan differently. Lowering it saves no money, but makes the buffer more honest.`,
        chart,
        opts: [
          {
            id: 'set',
            label: `From ${monthName(next)}: lower plan to ${e0(target)}`,
            hint: `Your buffer rises by ${e0(planned - target)} a month.`,
            action: `Lower plan from ${monthName(next)}`,
            a: target,
          },
        ],
      });
    if (monthsOver >= Math.ceil((n * 4) / 6) && avg > avgPlan) {
      const perYear = roundTo10((avg - avgPlan) * 12);
      const raise = {
        id: 'set',
        label: `Raise plan to ${e0(target)}`,
        hint: `The plan then matches your everyday life. Your buffer drops by ${e0(target - planned)} a month.`,
        action: `Raise plan from ${monthName(next)}`,
        a: target,
      };
      notes.push({
        key: `schnell:${c.id}`,
        type: 'tooFast',
        kind: 'savings',
        cat: c.id,
        tag: 'Too fast',
        perYear,
        text: `${esc(c.name)} was over plan in ${monthsOver} of ${n} months`,
        link: 'Raise the plan or spend less on purpose',
        detail: `On average ${e0(avg)} against a plan of ${e0(avgPlan)}. That’s ${e0(avg - avgPlan)} a month, or about ${e0(perYear)} a year.`,
        chart,
        opts: target > planned ? [raise] : [],
      });
    }
  });
  return notes;
}

/**
 * “Update plan”: off in the same direction for three bank months (planDrift). Favourable drift (more income, lower
 * fixed costs) is room in the plan: the money already flows that way. A fixed cost that got dearer is savings
 * potential (check the contract, switch). Less income than planned counts nowhere: it is a note that the plan is too
 * optimistic.
 */
function driftNotes(next) {
  return planDrift().map(drift => {
    // Direction, amount and effect all come from the average against the plan from next month: bufferGain > 0 means
    // more buffer
    const item = drift.x,
      isIncome = item.g === 'in',
      planAvg = mean(drift.plan),
      diff = drift.avg - drift.cur,
      bufferGain = isIncome ? diff : -diff,
      good = bufferGain > 0;
    return {
      key: `nachziehen:${item.id}`,
      type: 'catchUp',
      kind: good ? 'slack' : isIncome ? '' : 'savings',
      tag: 'Update plan',
      perYear: roundTo10(Math.abs(bufferGain) * 12),
      text: `${esc(item.name)}: bank shows ${e0(Math.abs(diff))} ${diff > 0 ? 'over' : 'under'} plan for three months`,
      link: `Set plan to ${euroAmount(drift.avg)}`,
      detail: `According to the bank, ${euroAmount(drift.avg)} on average against a plan of ${euroAmount(planAvg)} (${drift.ms.map(monthName).join(', ')}). Every time in the same direction, so likely a new amount rather than a one-off.${!good && !isIncome ? ' Checking the contract may pay off.' : ''}`,
      chart: { labels: monthLabels(drift.ms), vals: drift.actual, ref: planAvg },
      opts: [
        {
          id: 'stage',
          c: item.id,
          a: drift.avg,
          label: `From ${monthName(next)}: set plan to ${euroAmount(drift.avg)}`,
          action: `Adjust plan from ${monthName(next)}`,
          hint: `Added as a stage in the plan. Your buffer ${bufferGain >= 0 ? 'rises' : 'drops'} by ${e0(Math.abs(bufferGain))} a month.${drift.later ? ` From ${monthYear(drift.later.from)} it stays at ${euroAmount(drift.later.a)}.` : ''}`,
        },
      ],
    };
  });
}

function subscriptionNote() {
  const subscriptions = subscriptionList();
  if (!subscriptions.length) return null;
  const monthlyTotal = subscriptions.reduce((s, x) => s + x.monthly, 0),
    flagged = subscriptions.filter(x => state.subscriptionFlags[x.m]),
    flaggedYearly = flagged.reduce((s, x) => s + x.monthly, 0) * 12;
  return {
    key: 'abos',
    type: 'subscriptions',
    kind: 'savings',
    tag: 'Running costs',
    perYear: roundTo10(flagged.length ? flaggedYearly : monthlyTotal * 12),
    sum: flagged.length ? roundTo10(flaggedYearly) : 0,
    subscriptions,
    text: `${subscriptions.length === 1 ? 'One subscription costs' : `${subscriptions.length} subscriptions cost`} ${e0(monthlyTotal)} a month`,
    link: 'Review subscriptions',
    detail: flagged.length
      ? `${flagged.length} marked to cancel, saving ${e0(flaggedYearly)} a year. You cancel with the provider.`
      : 'Found from regular payments about a month apart. Mark what you want to cancel. Only that counts towards savings potential.',
    opts: [],
  };
}

/** Buffer that stays in the current account: more than €100 left over in all months but one at most */
function bufferNote(months, next) {
  const n = months.length;
  const buffers = months.map(k => {
    const x = model(k);
    return x.income - x.fix - x.save - x.spentVar;
  });
  const monthsLeftOver = buffers.filter(b => b > 100).length;
  if (monthsLeftOver < n - 1 || !state.items.some(p => p.id === 'p_depot')) return null;
  const avg = mean(buffers),
    step = Math.max(50, Math.floor(avg / 50) * 50),
    planned = planFor('p_depot', next);
  return {
    key: 'puffer',
    type: 'buffer',
    kind: '',
    tag: 'Idle money',
    perYear: roundTo10(avg * 12),
    text: `Your buffer of about ${e0(roundTo10(avg))} sits in your account every month`,
    link: 'Save more',
    detail: `In ${monthsLeftOver} of ${n} months more than €100 was left over, on average ${e0(avg)}.`,
    chart: { labels: monthLabels(months), vals: buffers, ref: 0, refLabel: '' },
    opts: [
      {
        id: 'depot',
        label: `From ${monthName(next)}: raise investment plan by ${e0(step)}`,
        hint: `From ${e0(planned)} to ${e0(planned + step)} a month.`,
        action: 'Save more',
        a: planned + step,
      },
    ],
  };
}

/** Money above the reserve: from the first three month ends in a row above it, what stays free in the tightest one */
function reserveNote() {
  const ahead = range(CUR, addM(CUR, 11)),
    balances = ahead.map(endBalance),
    reserve = state.reserve;
  let streak = 0,
    start = -1;
  balances.forEach((b, i) => {
    if (b > reserve) {
      streak++;
      if (streak === 3 && start < 0) start = i - 2;
    } else streak = 0;
  });
  if (start < 0) return null;
  const free = Math.min(...balances.slice(start)) - reserve;
  if (free < 100) return null;
  const m = ahead[start],
    amount = Math.floor(free / 100) * 100,
    planned = planFor('p_depot', m);
  const once = {
    id: 'once',
    label: `${e0(amount)} to investments in ${monthName(m)}`,
    hint: 'As a one-off on the investment savings plan, for this month only.',
    action: 'Add to plan',
    a: planned + amount,
    m,
  };
  return {
    key: 'reserve',
    type: 'reserve',
    kind: '',
    tag: 'Idle money',
    perYear: amount,
    amtLabel: `up to ${e0(amount)}`,
    text:
      start === 0
        ? `Your account stays above the reserve for the next 12 months: ${e0(reserve)}`
        : `From ${monthYear(m)}, your account is above the reserve of ${e0(reserve)}`,
    link: 'Add to investments',
    detail: `This much stays above the reserve even in the tightest month after that. Balance at month end, next 12 months.`,
    chart: {
      labels: monthInitials(ahead),
      vals: balances,
      ref: reserve,
      refLabel: `Reserve ${e0(reserve)}`,
      isBalance: true,
    },
    opts: state.items.some(p => p.id === 'p_depot') ? [once] : [],
  };
}

/**
 * Several “Plan too high” notes become one: a tap opens “Plan month” for next month, pre-filled with each
 * category's target
 */
function bundleTooHigh(notes, monthCount, next) {
  const tooHigh = notes.filter(p => p.type === 'planTooHigh');
  if (tooHigh.length <= 1) return notes;
  const categories = tooHigh
    .sort((a, b) => b.perYear - a.perYear)
    .map(p => ({
      c: p.cat,
      key: p.key,
      name: catName(p.cat),
      avg: p.avg,
      plan: p.avgPlan,
      cur: p.cur,
      target: p.target,
      perYear: p.perYear,
    }));
  const perYear = categories.reduce((s, i) => s + i.perYear, 0),
    perMonth = categories.reduce((s, i) => s + i.cur - i.target, 0);
  return notes
    .filter(p => p.type !== 'planTooHigh')
    .concat({
      key: 'hoch',
      type: 'plansTooHigh',
      kind: 'slack',
      tag: 'Plan too high',
      perYear,
      sum: perYear,
      categories,
      text: `${categories.length} categories have been under plan for months`,
      link: `Apply to plan for ${monthName(next)}`,
      detail: `Average of the last ${monthCount === 6 ? 'six' : monthCount} months. If you lower the plans from ${monthName(next)}, your buffer rises by ${e0(perMonth)} a month. You don’t save real money, but the buffer gets more honest.`,
      opts: [],
    });
}

function headline({ savings, slack, list }, monthCount) {
  const hasIdleMoney = list.some(p => p.type === 'buffer' || p.type === 'reserve'),
    savingsText = e0(roundTo100(savings)),
    slackText = e0(roundTo100(slack));
  let head;
  if (savings > 0 && slack > 0)
    head = `About ${savingsText} a year in savings potential, plus ${slackText} of room in the plan`;
  else if (savings > 0) head = `You can save about ${savingsText} a year`;
  else if (slack > 0) head = `Your plan has about ${slackText} of room a year`;
  else head = hasIdleMoney ? 'There’s idle money in your account' : 'Nothing to free up right now';
  const sub =
    savings > 0 || slack > 0 || hasIdleMoney
      ? `Based on your last ${monthCount === 6 ? 'six' : monthCount} months.`
      : 'Every month the app checks whether plans are too high or too tight.';
  return { head, sub };
}

const RANK = { savings: 0, slack: 1, '': 2 };

/**
 * All notes, based on the last 6 months with transactions before the current month (at least 3).
 * Returns {list, savings, slack, n: months used, head, sub}. The keys are stored in the profile (dismissed): never
 * rename them.
 */
export function potentials() {
  const months = range(addM(CUR, -6), addM(CUR, -1)).filter(k => state.tx.some(t => monthKey(t.d) === k)),
    n = months.length,
    next = addM(CUR, 1);
  const result = { list: [], savings: 0, slack: 0, n, head: '', sub: '' };
  if (n < 3) {
    result.head = 'Not enough data for potential yet';
    result.sub = 'The app needs at least three months with transactions.';
    return result;
  }
  const isHidden = key => state.dismissed[key] && CUR < state.dismissed[key];
  const notes = [
    ...categoryNotes(months, next),
    ...driftNotes(next),
    subscriptionNote(),
    bufferNote(months, next),
    reserveNote(),
  ]
    .filter(p => p && !isHidden(p.key))
    .map(p => ({ sum: p.kind ? p.perYear : 0, ...p }));
  result.list = bundleTooHigh(notes, n, next).sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.perYear - a.perYear);
  const total = kind => result.list.filter(p => p.kind === kind).reduce((s, p) => s + p.sum, 0);
  result.savings = total('savings');
  result.slack = total('slack');
  return Object.assign(result, headline(result, n));
}
