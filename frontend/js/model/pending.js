/**
 * Suggestions from the bank sync: their kind and category, contracts, saving instalments into pots, the split of a
 * salary and how a suggestion reads.
 */
import { dParse, monthKey } from '../core/dates.js';
import { e0, roundCents } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { assignMonth, catName, catOf, contractAmount, euroAmount, itemOf, planFor } from './items.js';
import { loanOf } from './loans.js';
import { expectedAmount, contractHits, matchContracts, merchantOf } from './matching.js';
import { potFor } from './pots.js';
import { upcomingForPending } from './upcoming.js';

/**
 * Kinds of suggestion: var (expense), gut (credit), fix/in/save (contract of an item), kredit, pot (own account),
 * erst (expense reimbursement)
 */
export const pendingKind = p => p.k || (p.dir === 'in' ? KIND.credit : 'var');
/** Own rule first, then the category of a matching upcoming expense, then the suggestion */
export const pendingCategory = p =>
  state.rules[merchantOf(p.n)] || (pendingKind(p) === 'var' && (upcomingForPending(p.id) || {}).c) || p.c || '';
export const contractOf = (x, vid) => x && (x.contracts || []).find(v => v.id === vid);
/** Saving instalment into a pot from the bank: planned amount for the month the payment counts for */
export function savingsPlan(p) {
  const x = itemOf(p.p);
  if (!x || x.g !== 'save' || !potFor(x.id)) return null;
  const v = contractOf(x, p.v),
    m = v ? assignMonth(p, v) : monthKey(p.d),
    plan = v && +v.a > 0 ? contractAmount(x, v, m) : planFor(x.id, m);
  return { x, m, plan, same: Math.abs(p.a - plan) < 0.005 };
}
/** Already moved for this pot and month (e.g. by hand via the to-do)? Then don’t do it again automatically */
export const savingsDone = (p, sp) =>
  state.potTx.some(
    t => t.k === 'template' && (t.txId === p.id || (t.pot === potFor(sp.x.id) && (t.for || monthKey(t.d)) === sp.m)),
  );

/* ---------- Split salary: income contract with “fixed pay as planned, rest as <item>” (v.rest) ---------- */
/** Rest item of a contract: another income item */
export const restTarget = (x, v) => {
  const y = v && v.rest && itemOf(v.rest);
  return y && y.g === 'in' && (!x || y.id !== x.id) ? y : null;
};
/** A contract’s keyword for comparison: alternatives in lower case, spaces normalised, sorted */
export const keywordKey = m =>
  (m || '')
    .toLowerCase()
    .split(/[|,]/)
    .map(a => a.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .sort()
    .join('|');
/**
 * The contract with rest option for an incoming payment t on item x: its own contract (t.v), otherwise (without an
 * explicit choice, own) an income contract with the same keyword, as in the bank sync, where the rest option wins for
 * an equal keyword. If t.v is orphaned (second contract deleted since) or a suggestion only has the item, the rest
 * contract applies that points to x and whose keyword or earlier transactions match the merchant. So this also holds
 * for suggestions made before the option was set.
 */
function restContract(x, t, own) {
  if (!x || x.g !== 'in') return null;
  const v = contractOf(x, t.v);
  if (v && restTarget(x, v)) return { x, v };
  if (own) return null;
  const candidates = [];
  state.items.forEach(y => {
    if (y.g === 'in')
      (y.contracts || []).forEach(w => {
        if (restTarget(y, w)) candidates.push({ x: y, v: w });
      });
  });
  // an existing contract with an amount that the payment fits stays (like amount_fits in the bank sync: ±20 %, at
  // least €5)
  const expected = v && +v.a > 0 ? contractAmount(x, v, assignMonth(t, v)) : 0;
  if (expected > 0 && Math.abs(Math.abs(t.a) - expected) <= Math.max(expected * 0.2, 5)) return null;
  if (v) {
    const key = keywordKey(v.match);
    return (key && candidates.find(c => keywordKey(c.v.match) === key)) || null;
  }
  const merchant = merchantOf(t.n).toLowerCase();
  const paidBefore = c =>
    state.tx.some(q => q.p === c.x.id && q.v === c.v.id && merchantOf(q.n).toLowerCase() === merchant);
  return (
    candidates.find(
      c => restTarget(c.x, c.v).id === x.id && (contractHits(c.v.match, t.n) || (merchant && paidBefore(c))),
    ) || null
  );
}
/**
 * Split of an incoming payment t (suggestion or transaction with d, p, v, n) with amount a. Fixed pay is the expected
 * amount of the contract (expectedAmount) in the month the payment counts for, minus what is already booked there.
 * Without fixed pay everything stays on the contract’s item; if the fixed pay is already full, everything goes to the
 * rest item (to its own contract if the suggestion was on it). prior: earlier suggestions that already take part of
 * the fixed pay. Returns {x, v: item and contract, y: rest item, fix, rest, full}, or null without a rest contract.
 */
export function salarySplit(t, a = t.a, own = false, prior = []) {
  const source = restContract(itemOf(t.p), t, own);
  if (!source) return null;
  const y = restTarget(source.x, source.v),
    m = assignMonth(t, source.v),
    plan = expectedAmount(source.x, source.v, m);
  if (!(plan > 0)) return { x: source.x, v: source.v, y, fix: a, rest: 0 };
  const others = state.tx.filter(q => q.id !== t.id && !q.of);
  const booked = [...matchContracts(source.x, others, prior)]
    .filter(([, e]) => e.v === source.v && e.m === m)
    .reduce((s, [q]) => s + Math.abs(q.a), 0);
  const fix = Math.max(0, roundCents(plan - booked));
  if (fix < 0.005) return { x: y, v: t.p === y.id ? contractOf(y, t.v) || null : null, y, fix: 0, rest: 0, full: true };
  const rest = roundCents(a - fix);
  return { x: source.x, v: source.v, y, fix, rest: rest > 0.005 ? rest : 0 };
}
export const splitText = (fix, x, rest, y) => `${euroAmount(fix)} ${x.name} + ${euroAmount(rest)} ${y.name}`;
/** What a suggestion becomes: what in words; split: the split of a salary as its own line */
export function pendingText(p) {
  const k = pendingKind(p),
    c = pendingCategory(p),
    split = k === 'in' && salarySplit(p),
    x = split ? split.x : itemOf(p.p),
    v = split ? split.v : contractOf(x, p.v);
  switch (k) {
    case 'fix':
    case 'in':
    case 'save': {
      const saving = k === 'save' && savingsPlan(p);
      const contractName = v && v.name !== x.name ? `, ${v.name}` : '';
      const booked = split && split.full ? ', fixed pay already booked' : '';
      const deviation = saving && !saving.same ? `, ${e0(p.a)} instead of ${e0(saving.plan)} planned` : '';
      return {
        what: `${x ? x.name : 'Item'}${contractName}${booked}${deviation}`,
        split: split && split.rest ? splitText(split.fix, x, split.rest, split.y) : '',
      };
    }
    case KIND.loan:
      return { what: `Instalment: ${(loanOf(p.l) || { name: 'Loan' }).name}`, split: '' };
    case KIND.refund:
      return { what: 'Refund', split: '' };
    case 'pot':
      return { what: p.dir === 'in' ? 'Money from your own account' : 'Transfer to your own account', split: '' };
    case KIND.credit:
      return { what: c ? `Refund for ${catName(c)}` : 'Credit', split: '' };
    default: {
      if (!c) return { what: 'No category found', split: '' };
      const sub = p.sub && (catOf(c).subs || []).find(entry => entry.id === p.sub);
      return { what: `${catName(c)}${p.sub ? `, ${sub ? sub.name : ''}` : ''}`, split: '' };
    }
  }
}
/** Already recorded by hand or via Apple Pay: same amount, at most three days apart, not yet linked to the bank */
export const manualTwin = p =>
  p.dir === 'in'
    ? null
    : state.tx.find(
        t =>
          !t.k &&
          !t.ref &&
          t.s !== 'bank' &&
          Math.abs(t.a - p.a) < 0.005 &&
          Math.abs(dParse(t.d) - dParse(p.d)) <= 3 * 864e5,
      );
