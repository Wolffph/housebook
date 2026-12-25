// Merchants: the learned category rules, the ignored ones and the history of one merchant.

import { addM, CUR, monthKey, monthLabel, monthYear, range } from '../core/dates.js';
import { e0, e2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND } from '../core/stored.js';
import { esc } from '../core/text.js';
import { active, catName, dataStart } from '../model/items.js';
import { learnedMerchants, merchantOf } from '../model/matching.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { columns, chartFrame } from '../ui/charts.js';
import { categoryChip, heroNumber, listRow, masthead, newestFirst, chipGroup, txRow } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { closeSheet, draft, footer, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/* ---------- the rule of a merchant ---------- */

/** Also for a merchant without a learned rule: then the earlier choice or the first category is preselected */
export function openRule(m) {
  const rule = learnedMerchants().find(x => x.n === m),
    count = state.tx.filter(t => merchantOf(t.n) === m).length;
  setDraft({ type: 'rule', m, cat: state.rules[m] || (rule && rule.cat) || (active()[0] || {}).id, move: true, count });
  showSheet(`${head(esc(m))}
  <h2 class="statement">${rule || state.rules[m] ? `${esc(m)} currently goes to ${esc(catName(draft.cat))}` : `Which category for ${esc(m)}?`}</h2>
  <p class="lede">New transactions from ${esc(m)} will go into the chosen category.</p>
  ${chipGroup(
    'Category',
    active()
      .map(c => categoryChip(c, 'rcat'))
      .join(''),
  )}
  <label class="check"><input type="checkbox" id="rmove" checked><span>${count === 1 ? 'Also move the earlier transaction' : `Also move the ${count} earlier transactions`}</span></label>
  ${footer('<button class="btn primary" data-act="rsave">Save rule</button>')}`);
  updateRule();
}
function updateRule() {
  sheetEl.querySelectorAll('[data-act="rcat"]').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === draft.cat));
}
function saveRule() {
  state.rules[draft.m] = draft.cat;
  let moved = 0;
  if (document.getElementById('rmove').checked)
    state.tx.forEach(t => {
      if (merchantOf(t.n) === draft.m && t.c !== draft.cat) {
        t.c = draft.cat;
        moved++;
        Store.putTx(t);
      }
    });
  Store.saveProfile();
  toast(`${draft.m} now goes to ${catName(draft.cat)}${moved ? `, ${moved} moved` : ''}`);
  closeSheet();
  rerender();
}

/* ---------- the history of a merchant ---------- */

/**
 * A merchant’s transactions of the last 12 months (first word of the name as in merchantOf, ignoring case),
 * without transfers and ignored ones. Sensitive categories are included as everywhere in the app: sens only
 * applies to AI and Claude.
 */
const merchantTransactions = m => {
  const first = addM(CUR, -11),
    key = (m || '').toLowerCase();
  return state.tx
    .filter(
      t =>
        t.k !== KIND.transfer &&
        t.k !== KIND.ignored &&
        monthKey(t.d) >= first &&
        monthKey(t.d) <= CUR &&
        merchantOf(t.n).toLowerCase() === key,
    )
    .sort(newestFirst);
};
/** Link in the transaction window: tapping the name leads to the merchant */
export const merchantLink = t => {
  const m = merchantOf(t.n);
  return m ? listRow({ t: `Everything from ${esc(m)}`, a: `data-act="merchant" data-m="${esc(m)}"` }) : '';
};
/** Amount from the account’s point of view: income negative, like refunds */
const accountAmount = t => (t.k === 'in' ? -Math.abs(t.a) : t.a);
export function merchantMonths(m) {
  const ks = range(addM(CUR, -11), CUR),
    list = merchantTransactions(m);
  const vals = ks.map(k => list.filter(t => monthKey(t.d) === k).reduce((s, t) => s + accountAmount(t), 0));
  return { ks, list, vals };
}
export function openMerchant(m) {
  const { ks, list, vals } = merchantMonths(m),
    total = vals.reduce((s, v) => s + v, 0),
    received = total < 0,
    sign = received ? -1 : 1;
  // Average over the months with data: from the first month with any transaction, at most 12
  const from = ks.find(k => k >= dataStart()) || CUR,
    monthCount = ks.filter(k => k >= from).length,
    average = Math.abs(total) / monthCount;
  // Figures only on the highest and the current month, there is no room for more with twelve columns
  const rows = ks.map((k, i) => ({ k, v: Math.max(0, sign * vals[i]) })),
    highest = rows.reduce((a, r) => (r.v > a.v ? r : a), rows[0]),
    current = rows[rows.length - 1];
  const label = r => {
    const labelled = r === highest || (r === current && rows.indexOf(highest) < rows.length - 2);
    return r.v >= 0.5 && labelled ? e0(r.v) : '';
  };
  setDraft({ type: 'merchant', m, fresh: () => openMerchant(m) });
  const count = list.length,
    monthsWithEntries = ks.filter(k => list.some(t => monthKey(t.d) === k)).reverse();
  showSheet(`${head(esc(m))}
  ${
    count
      ? masthead(
          heroNumber(Math.abs(total)),
          `${received ? 'received' : 'spent'} in the last 12 months. ${count === 1 ? 'One transaction' : `${count} transactions`}, on average ${e0(average)} a month${monthCount < 12 ? ` since ${monthLabel(from)}` : ''}.`,
        )
      : masthead('No transaction', 'in the last 12 months')
  }
  ${count ? chartFrame(150, columns({ rows, label, height: 150 }), { aria: `${m} by month: ${rows.map(r => `${monthYear(r.k)} ${e0(r.v)}`).join(', ')}` }) : ''}
  ${monthsWithEntries
    .map(
      k =>
        `<div class="day"><span>${monthYear(k)}</span><span>${e2(Math.abs(vals[ks.indexOf(k)]))}</span></div>${list
          .filter(t => monthKey(t.d) === k)
          .map(t => txRow(t, { showDate: true }))
          .join('')}`,
    )
    .join('')}`);
}

/* ---------- all rules ---------- */
/** Merchants assigned the same way at least twice, most frequent first */
const repeatedRules = () =>
  learnedMerchants()
    .filter(r => r.count >= 2)
    .sort((a, b) => b.count - a.count);
export function openMerchants() {
  setDraft({ type: 'merchants' });
  const rules = repeatedRules(),
    ignored = state.bank.ignore || [];
  showSheet(`${head('Merchants and rules')}
  <p class="lede">The bank sync assigns these merchants itself, learned from your transactions. Tap to change the category.</p>
  ${
    rules
      .map(r =>
        listRow({
          t: esc(r.n),
          s: `${r.count} transactions`,
          v: esc(catName(r.cat)),
          mono: r.n,
          a: `data-act="rule" data-m="${esc(r.n)}"`,
        }),
      )
      .join('') || '<p class="empty">None yet. Rules appear once you assign a merchant the same way twice.</p>'
  }
  ${
    ignored.length
      ? `<h2>Ignored</h2><p class="lede">Their bank transactions don’t even arrive as suggestions. Tap to bring them back.</p>
  ${ignored.map(m => listRow({ t: esc(m), v: 'sync again', cls: 'muted', mono: m, a: `data-act="unignore" data-m="${esc(m)}"`, noChevron: true })).join('')}`
      : ''
  }`);
}

function unignore(merchant) {
  state.bank.ignore = (state.bank.ignore || []).filter(m => m !== merchant);
  Store.saveProfile();
  toast(`${merchant} will be synced again`);
  rerender();
  if (draft && draft.type === 'merchants') openMerchants();
}

registerActions({
  rule: b => openRule(b.dataset.m),
  rcat(b) {
    draft.cat = b.dataset.c;
    updateRule();
  },
  merchants: () => openMerchants(),
  merchant: b => openMerchant(b.dataset.m),
});
registerUndoable({
  unignore: b => unignore(b.dataset.m),
  rsave: () => saveRule(),
});
