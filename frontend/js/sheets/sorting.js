/** Sheets for sorting suggestions one by one, “Something else”, the safe ones at once and a transaction’s info */
import {
  addD,
  CUR,
  dLong,
  formatLongDay,
  formatShortDate,
  monthKey,
  monthLabel,
  monthName,
  TODAY,
} from '../core/dates.js';
import { e0, e2 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { KIND, ORIGIN } from '../core/stored.js';
import { esc } from '../core/text.js';
import { active, catName, euroAmount, isYearly, itemOf } from '../model/items.js';
import { loanOf } from '../model/loans.js';
import { merchantOf } from '../model/matching.js';
import {
  contractOf,
  manualTwin,
  pendingCategory,
  pendingText,
  pendingKind,
  salarySplit,
  savingsDone,
  savingsPlan,
  splitText,
} from '../model/pending.js';
import { livePots, potFor, potOf } from '../model/pots.js';
import { upcomingForPending, upcomingLabel } from '../model/upcoming.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { categoryFigures, chevron, listRow, monoTile, suggestionOrder, txLabel } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { categoryIcon, ico, icoFilled, itemIcon, potIcon, tone } from '../ui/icons.js';
import { check, closeSheet, draft, footer, head, setCheck, setDraft, showSheet } from '../ui/sheet.js';
import { setLastMessage, setUndoAction, toast, undoAction } from '../ui/toast.js';
import { confirmPending, safeLabel, safePending } from './confirm.js';
import { openContract } from './contracts.js';
import { merchantLink } from './merchants.js';
import { openSplit, salarySplitForm, salarySplitState } from './splitting.js';
import { bookingHeader, origin } from './transactions.js';

/** Show what will be confirmed before confirming */
export function openSafe() {
  const pending = safePending().sort(suggestionOrder);
  if (!pending.length) return;
  setDraft({ type: 'safe' });
  showSheet(`${head('Safe suggestions', 'Close')}
  <h2 class="statement">${pending.length === 1 ? 'This transaction' : `These ${pending.length} transactions`} can be confirmed with one tap</h2>
  <p class="lede">Recognised by your rule, as last time or from the contract. If one is wrong, check it on its own.</p>
  ${pending
    .map(p => {
      const t = pendingText(p),
        inc = p.dir === 'in';
      return listRow({
        mono: p.n,
        t: esc(p.n),
        s: `${formatShortDate(p.d)}, ${esc(t.what)}${t.split ? `<span class="t2" data-split>${esc(t.split)}</span>` : ''}`,
        v: `${inc ? '+' : ''}${e2(p.a)}`,
        cls: inc ? 'plus' : '',
      });
    })
    .join('')}
  ${footer(`<button class="btn primary" data-act="pall">${safeLabel(pending.length)}</button><button class="btn wide" data-act="verify">Check one by one</button>`)}`);
}
function confirmSafe() {
  const pending = safePending();
  if (!pending.length) return;
  pending.forEach(p => confirmPending(p.id, { quiet: true }));
  setLastMessage(pending.length === 1 ? 'One transaction confirmed' : `${pending.length} transactions confirmed`);
  closeSheet();
  rerender();
  // The remaining ones continue one by one
  if (state.pending.length) openCheck(null, true);
  reopenOnUndo();
}
/** A sheet on top of confirming: the right side goes back to the transaction instead of cancelling */
const backHead = (title, id) => (check ? head(title, 'Back', `data-act="verify" data-id="${id}"`) : head(title));
/** As tall as the transaction before, so nothing jumps when going back and forth */
const keepHeight = html => (check ? `<div style="min-height:${check.heightPx}px">${html}</div>` : html);
const pendingById = id => state.pending.find(x => x.id === id);
/** Choice: category, item or pot for a suggestion */
export function openChooser(p, what) {
  setDraft({ type: 'choose', id: p.id, what });
  let title, opts, list;
  if (what === 'cat') {
    title = 'Choose category';
    opts = active()
      .map(c => categoryButton(c, 'data-act="pchoose"'))
      .join('');
  } else if (what === 'pot') {
    title = p.dir === 'in' ? 'From which pot?' : 'Into which pot?';
    opts = livePots()
      .map(q => potButton(q, 'data-act="pchoose"'))
      .join('');
  } else {
    const groups = what === 'in' ? ['in'] : ['fix', 'save'];
    title = what === 'in' ? 'Which income?' : what === 'contract' ? 'Which item is it for?' : 'Which item?';
    list = state.items
      .filter(x => groups.includes(x.g))
      .map(x =>
        listRow({
          t: esc(x.name),
          a: `data-act="pchoose" data-p="${x.id}"`,
          sym: itemIcon(x),
          tone: x.g === 'in' ? 'blue' : '',
        }),
      )
      .join('');
  }
  showSheet(
    `${backHead(title, p.id)}${keepHeight(`${bookingHeader(p.n, p.a, p.dir === 'in')}<p class="sentence">${dLong(p.d)}.</p>
  ${list != null ? `<div style="margin-top:8px">${list}</div>` : keyGrid(title, opts)}
  ${(list ?? opts) ? '' : '<p class="empty">Nothing set up yet.</p>'}`)}`,
  );
}
/** “Something else”: everything else a suggestion can become */
export function openPendingMenu(id) {
  const p = pendingById(id);
  if (!p) return;
  const inc = p.dir === 'in',
    merchantName = p.n,
    kind = pendingKind(p),
    whileConfirming = !!check,
    twin = manualTwin(p);
  // While confirming, the categories for variable spending are already in the sheet before
  const offerCategory = !inc && !(whileConfirming && kind === 'var' && !twin),
    canSplit = !inc && kind === 'var' && !twin && (pendingCategory(p) || (check && check.cat));
  setDraft({ type: 'pmenu', id });
  // Kept short: one-line entries without subtitles; Ignore as one row with “Just this one” / “Always”
  const item = (act, t) => listRow({ t, a: `data-act="${act}" data-id="${id}"` });
  showSheet(`${backHead('Something else', id)}
  ${keepHeight(`${bookingHeader(p.n, p.a, inc)}<p class="sentence">${dLong(p.d)}.</p>
  <div class="opts">
    ${offerCategory ? item('pm-cat', twin ? 'Book as extra, pick category' : 'Different category') : ''}
    ${canSplit ? item('pm-split', 'Split across categories') : ''}
    ${inc ? item('pm-refund-cat', 'Refund of an expense') + item('spreadRefund', 'Spread across categories') : ''}
    ${item('pm-contract', inc ? 'Regular income' : 'It’s a contract')}
    ${inc ? item('pm-in', 'One-off income') : ''}
    ${item('pm-pot', 'Transfer, own account')}
    <div class="row" role="group" aria-label="Ignore"><span class="grow">Ignore</span><button class="btn" data-act="pas" data-id="${id}" data-k="ign" aria-label="Ignore only this transaction">Just this one</button>${merchantName ? `<button class="btn" data-act="pm-ignall" data-id="${id}" aria-label="${esc(merchantName)}: always ignore">Always</button>` : ''}</div>
  </div>`)}`);
}
export function openTxInfo(id) {
  const t = state.tx.find(x => x.id === id),
    split = salarySplitState(t);
  setDraft({ type: 'info', id });
  showSheet(`${head('Transaction')}
  ${bookingHeader(t.n || txLabel(t), split ? split.total : t.a, t.k === 'in' || t.a < 0)}
  <p class="sentence">${dLong(t.d)}, ${origin(t)}. ${esc(txLabel(t))}.</p>
  ${split ? salarySplitForm(t, split) : ''}
  <div style="margin-top:16px">${merchantLink(t)}
  <button class="btn danger" data-act="txkdel" data-id="${t.id}">Delete transaction</button></div>
  <p class="hint">Once deleted, the bank sync won’t bring it back.</p>`);
}
/* ---------- Confirming: one transaction after another ----------
Newest first. check (ui/sheet.js) remembers that you came from this sheet: after every choice, also in the sheets
opened from it, it continues with the next one. */
const stillPending = id => state.pending.some(p => p.id === id);
/** Buttons in three columns: category or pot in its tone, the chosen one in ink with a filled symbol */
const keyGrid = (label, body) => `<div class="keypad" role="group" aria-label="${label}">${body}</div>`;
const keyButton = (attrs, sym, t, name) =>
  `<button class="key t-${t}" ${attrs}><span class="i-d">${ico(sym, 26)}</span><span class="i-v">${icoFilled(sym, 26)}</span><span>${esc(name)}</span></button>`;
const categoryButton = (c, attrs) => keyButton(`${attrs} data-c="${c.id}"`, categoryIcon(c.id), tone(c.id), c.name);
const potButton = (q, attrs) => keyButton(`${attrs} data-pot="${q.id}"`, potIcon(q.id), 'mint', q.name);
/** Today, Yesterday or the weekday with date */
const checkDate = d => (d === TODAY ? 'Today' : d === addD(TODAY, -1) ? 'Yesterday' : dLong(d));
/** What the main button says: the choice */
const checkButtonLabel = choice =>
  choice === 'cat'
    ? draft.cat
      ? catName(draft.cat)
      : 'Choose category'
    : choice === 'pot'
      ? draft.pot
        ? potOf(draft.pot).name
        : 'Choose pot'
      : 'Looks right';
/** “Always like this”: on if the merchant’s rule names exactly this category, unless you set the switch yourself */
const checkAlways = m => check.always ?? (!!draft.cat && state.rules[m] === draft.cat);
/** continued: coming from the previous transaction; then without the offer to confirm the safe ones all at once */
export function openCheck(id, continued) {
  const pending = state.pending.slice().sort(suggestionOrder);
  if (!pending.length) {
    closeSheet();
    return;
  }
  const i = Math.max(
      0,
      pending.findIndex(p => p.id === id),
    ),
    p = pending[i],
    kind = pendingKind(p),
    previous = check;
  const returning = previous && previous.id === p.id,
    choice = checkChoice(p),
    c = pendingCategory(p);
  const cat = returning && previous.cat ? previous.cat : choice === 'cat' && active().some(x => x.id === c) ? c : '';
  const pot =
    returning && previous.pot ? previous.pot : choice === 'pot' && livePots().some(q => q.id === p.pot) ? p.pot : '';
  setDraft({ type: 'verify', id: p.id, cat, pot });
  // The offer belongs to the first transaction, also when you come back to it from another sheet
  const offerSafe = previous ? !!returning && previous.offerSafe : !continued;
  setCheck({
    id: p.id,
    cat,
    pot,
    offerSafe,
    queue: pending
      .slice(i + 1)
      .concat(pending.slice(0, i))
      .map(q => q.id),
    heightPx: previous ? previous.heightPx : 0,
    name: returning ? previous.name : undefined,
    renaming: !!returning && previous.renaming,
    always: returning ? previous.always : null,
  });
  const count = pending.length,
    inc = p.dir === 'in',
    manual = manualTwin(p),
    safeCount = offerSafe ? safePending().length : 0,
    merchantName = merchantOf(p.n),
    reason = checkReason(p);
  const renaming = check.renaming,
    name = (check.name || '').trim() || p.n;
  const canSplit = kind === 'var' && !manual;
  // At least as tall as the transactions before: the sheet doesn’t jump and the buttons stay where your thumb is
  showSheet(`${head('Sort transactions', 'Close')}
  <div id="check" style="display:flex;flex-direction:column;min-height:${check.heightPx}px">
  ${safeCount > 1 ? listRow({ t: `${safeCount} safe: confirm all at once`, a: 'data-act="psafe"', sym: 'check' }) : ''}
  <div class="stack${['', ' single', ' double'][Math.min(2, count - 1)]}"><div class="transaction">
    <div class="b-top">${monoTile(p.n)}<span class="grow"><span class="t1">${esc(name)}</span><span class="t2">${checkDate(p.d)}, current account</span></span><span class="from">${i + 1} of ${count}</span></div>
    <p class="b-amount${inc ? ' plus' : ''}">${inc ? '+' : ''}${e2(p.a)}</p>
  </div></div>
  ${reason ? `<p class="hint">${reason}</p>` : ''}
  ${manual ? `<p class="outcome">Already booked as “${esc(manual.n)}” on ${formatLongDay(manual.d)} under ${esc(catName(manual.c))}. Merge them so it only counts once.</p>` : checkBody(p, choice)}
  ${choice === 'cat' && merchantName ? `<button class="p-row" role="switch" aria-checked="${checkAlways(merchantName)}" data-act="pAlways"><span>${esc(merchantName)}: always sort like this</span><span class="tgl"></span></button>` : ''}
  ${
    manual
      ? ''
      : `<button class="p-row" data-act="pname" aria-expanded="${renaming}"><span>Name</span><span class="value">${esc(name)}</span>${chevron}</button>
  <input class="field" id="pname" value="${esc(check.name ?? p.n)}" autocomplete="off" aria-label="Transaction name"${renaming ? '' : ' hidden'}>`
  }
  ${choice === 'cat' ? `<p class="hint" id="pbudget" aria-live="polite">${budgetSentence(p, draft.cat)}</p>` : ''}
  ${footer(
    `<div class="btn-row">${
      manual
        ? `<button class="btn primary" data-act="pmerge" data-id="${p.id}" data-t="${manual.id}">Merge</button>`
        : `${canSplit ? `<button class="btn p-split" data-act="pm-split" data-id="${p.id}" ${cat || c ? '' : 'disabled'}>Split</button>` : ''}<button class="btn primary" data-act="pok" data-id="${p.id}" ${isCheckReady(choice) ? '' : 'disabled'}>${esc(checkButtonLabel(choice))}</button>`
    }</div>
  <div class="p-options"><button class="link-btn" data-act="pmore" data-id="${p.id}">Something else</button>
  <button class="link-btn muted" data-act="pskip"${count > 1 ? '' : ' style="visibility:hidden"'}>Skip</button></div>`,
    'auto',
  )}
  </div>`);
  check.heightPx = Math.max(check.heightPx, document.getElementById('check').offsetHeight);
  // Every transaction starts at the top, its name is always visible
  if (!returning) sheetEl.scrollTop = 0;
  lockBriefly();
}
/** What is still to be chosen in the sheet: 'cat', 'pot' or nothing */
const checkChoice = p => {
  if (manualTwin(p)) return '';
  const kind = pendingKind(p);
  if (['var', KIND.credit, KIND.refund].includes(kind)) return 'cat';
  return kind === 'pot' && livePots().length ? 'pot' : '';
};
const isCheckReady = choice => (choice === 'cat' ? !!draft.cat : choice === 'pot' ? !!draft.pot : true);
/** Why this suggestion: rule, upcoming expense or the source */
function checkReason(p) {
  const kind = pendingKind(p),
    merchantName = merchantOf(p.n),
    upcoming = kind === 'var' && upcomingForPending(p.id),
    rule = (kind === 'var' || kind === KIND.credit) && state.rules[merchantName];
  if (upcoming)
    return rule
      ? `By your rule for ${esc(merchantName)}. This settles the upcoming expense “${esc(upcomingLabel(upcoming))}”.`
      : `Matches the upcoming expense “${esc(upcomingLabel(upcoming))}”.`;
  if (rule) return `By your rule for ${esc(merchantName)}.`;
  if (kind === KIND.refund || kind === 'pot') return '';
  switch (p.src) {
    case ORIGIN.rule:
      return 'By your rule.';
    case ORIGIN.history:
      return `This is how you last assigned ${esc(p.n)}.`;
    case ORIGIN.contract:
      return 'Recognised from the contract.';
    case ORIGIN.ai:
      return pendingCategory(p) ? 'AI suggestion.' : '';
    default:
      return kind === 'var' && !pendingCategory(p) ? 'No suggestion yet.' : '';
  }
}
/** The choice as buttons, otherwise one sentence on what happens */
function checkBody(p, choice) {
  const refund = pendingKind(p) === KIND.credit || pendingKind(p) === KIND.refund;
  if (choice === 'cat')
    return `<h2>What was this for?</h2>${refund ? '<p class="lede">A refund. Choose the category you booked the expense in.</p>' : ''}
    ${keyGrid(
      'Category',
      active()
        .map(c => categoryButton(c, `data-act="pCategory" aria-pressed="${draft.cat === c.id}"`))
        .join(''),
    )}
    ${refund ? `<button class="link-btn" data-act="spreadRefund" data-id="${p.id}">Spread across several categories</button>` : ''}`;
  if (choice === 'pot')
    return `<h2>${p.dir === 'in' ? 'From which pot?' : 'Into which pot?'}</h2><p class="lede">${p.dir === 'in' ? 'Money from your own account.' : 'A transfer to your own account.'}</p>
    ${keyGrid(
      'Pot',
      livePots()
        .map(q => potButton(q, `data-act="pCategory" aria-pressed="${draft.pot === q.id}"`))
        .join(''),
    )}`;
  return `<p class="outcome">${checkOutcome(p)}</p>`;
}
/** One sentence on what confirming does, where there is nothing to choose */
function checkOutcome(p) {
  const kind = pendingKind(p);
  if (kind === KIND.loan) return `Counts as an instalment for ${esc((loanOf(p.l) || { name: 'your loan' }).name)}.`;
  if (kind === 'pot') return 'You don’t have a pot yet. Choose what it is under “Something else”.';
  const salary = kind === 'in' && salarySplit(p),
    item = salary ? salary.x : itemOf(p.p),
    v = salary ? salary.v : contractOf(item, p.v);
  if (!item) return 'Its item is missing. You choose it in the next step.';
  if (salary && salary.rest) return `Will be split: ${esc(splitText(salary.fix, item, salary.rest, salary.y))}.`;
  if (salary && salary.full) return `${esc(salary.y.name)} gets everything; the fixed pay is already booked.`;
  const saving = kind === 'save' && savingsPlan(p);
  if (saving) {
    const pot = esc(potOf(potFor(item.id)).name),
      differs = saving.same ? '' : `Planned: ${euroAmount(saving.plan)}, received: ${euroAmount(p.a)}. `;
    if (savingsDone(p, saving))
      return `${differs}For ${monthName(saving.m)}, money has already been moved to ${pot}. If you confirm, it is moved again.`;
    return `${differs}${euroAmount(p.a)} goes to ${pot}.`;
  }
  return `Counts as ${esc(v ? v.name : item.name)}.`;
}
/**
 * What the chosen category has left afterwards, calculated as on its page (categoryFigures). In the current month a
 * suggestion has already taken its budget there (`waiting`), and a refund gives none back.
 */
function budgetSentence(p, id) {
  if (!id) return '';
  const k = monthKey(p.d),
    year = isYearly(id) && k.slice(0, 4) === CUR.slice(0, 4),
    ref = year ? CUR : k,
    c = categoryFigures(ref).find(x => x.id === id);
  if (!c) return '';
  const amount = pendingKind(p) === 'var' ? p.a : -p.a,
    name = esc(c.name),
    when = ref === CUR ? '' : ` in ${monthLabel(k)}`,
    exceeded = t => `<span class="warn">${t}</span>`;
  if (c.yearly) {
    const rest = c.perYear.left - amount;
    return rest > -0.5
      ? `${name}: after this ${e0(Math.max(0, rest))} left for the year.`
      : exceeded(`${name}: after this ${e0(-rest)} over the yearly budget.`);
  }
  if (!c.plan) return `${name} has no budget${when}; after this: ${e0(c.spent + amount)}.`;
  const more = c.spent + amount - c.plan,
    already = c.waiting && pendingKind(p) === 'var' && pendingCategory(p) === id;
  let rest = c.free - Math.max(0, amount);
  if (c.pace == null) rest = -more;
  else if (already) rest = c.free;
  return more < 0.5
    ? `${name}${when}: after this you have ${e0(Math.max(0, rest))}.`
    : exceeded(`${name}${when}: after this ${e0(more)} over budget.`);
}
export function checkNext(previous) {
  const id = previous.queue.find(stillPending) || (state.pending.slice().sort(suggestionOrder)[0] || {}).id;
  if (id) openCheck(id, true);
  else closeSheet();
}
/** A double tap would otherwise hit the button of the next transaction, not yet seen: accept nothing for a moment */
let tapLock = 0;
function lockBriefly() {
  clearTimeout(tapLock);
  tapLock = setTimeout(() => {
    tapLock = 0;
  }, 280);
}
sheetEl.addEventListener(
  'click',
  e => {
    if (tapLock && draft && draft.type === 'verify') {
      e.stopPropagation();
      e.preventDefault();
    }
  },
  true,
);
/** Set while a wrapping of the undo action is queued: one per turn */
let queuedUndoId;
/**
 * Undo only restores the data (ui/toast.js). If you were confirming, the sheet then shows the restored transaction;
 * after the last one it opens again, after “Close” it doesn’t.
 */
export function reopenOnUndo(id) {
  if (queuedUndoId !== undefined) return;
  queuedUndoId = id || '';
  // The notice with “Undo” only exists after this turn
  queueMicrotask(() => {
    const target = queuedUndoId,
      undo = undoAction,
      wasLast = !state.pending.length;
    queuedUndoId = undefined;
    if (!undo) return;
    setUndoAction(() => {
      const wasOpen = !!(draft && check),
        shownId = wasOpen ? check.id : '';
      undo();
      if (wasOpen || wasLast) {
        setCheck(null);
        openCheck(stillPending(target) ? target : shownId, true);
      }
    });
  });
}
/** Book the suggestion first, then split it right away; splitting then leads on to the next one */
function confirmAndSplit(id, overrides, message) {
  const sorting = check;
  confirmPending(id, { ...overrides, quiet: true });
  setLastMessage(message);
  rerender();
  openSplit(id);
  if (sorting) reopenOnUndo(id);
}

/** A category or pot key tapped in the sorting sheet: mark it and update the sentence and buttons in place */
function chooseKey(button) {
  const p = pendingById(draft.id);
  if (!p) return;
  if (button.dataset.pot) draft.pot = check.pot = button.dataset.pot;
  else draft.cat = check.cat = button.dataset.c;
  sheetEl.querySelectorAll('[data-act="pCategory"]').forEach(x => x.setAttribute('aria-pressed', x === button));
  const budget = document.getElementById('pbudget');
  if (budget) budget.innerHTML = budgetSentence(p, draft.cat);
  const ok = sheetEl.querySelector('[data-act="pok"]'),
    split = sheetEl.querySelector('[data-act="pm-split"]');
  ok.disabled = false;
  ok.textContent = checkButtonLabel(checkChoice(p));
  if (split) split.disabled = false;
  const always = sheetEl.querySelector('[data-act="pAlways"]');
  if (always) always.setAttribute('aria-checked', checkAlways(merchantOf(p.n)));
}
/** The main button: confirm the transaction shown with what was chosen */
function confirmShown(button) {
  // Only the transaction shown: anything else (already done, stale button) only shows the current state
  if (!draft || draft.type !== 'verify' || button.dataset.id !== draft.id) return;
  const p = pendingById(draft.id);
  if (!p) {
    checkNext(check);
    return;
  }
  const kind = pendingKind(p);
  let overrides = {};
  if (kind === 'var') overrides = { c: draft.cat };
  else if (kind === KIND.credit || kind === KIND.refund) overrides = { k: KIND.credit, c: draft.cat };
  else if (kind === 'pot') overrides = { pot: draft.pot };
  // Only a switch you set yourself changes the merchant’s rule: an exception leaves it alone. Undo takes it back too
  const merchantName = merchantOf(p.n);
  if (check.always != null && checkChoice(p) === 'cat' && merchantName) {
    if (check.always) state.rules[merchantName] = draft.cat;
    else if (state.rules[merchantName] === draft.cat) delete state.rules[merchantName];
    overrides.saveProfile = true;
  }
  confirmPending(p.id, overrides);
}
/** The same transaction is already entered by hand: keep that one and drop the suggestion */
function mergeWithManual(button) {
  const t = state.tx.find(x => x.id === button.dataset.t),
    p = pendingById(button.dataset.id),
    i = state.tx.indexOf(t);
  state.tx[i] = { ...t, ref: p.ref || p.id };
  Store.putTx(state.tx[i]);
  confirmPending(button.dataset.id, { k: KIND.ignored });
  toast(`Merged with “${t.n}”`);
}
function alwaysIgnore(button) {
  const p = pendingById(button.dataset.id),
    payee = p.n.toLowerCase();
  state.bank.ignore = [...new Set((state.bank.ignore || []).concat(payee))];
  confirmPending(button.dataset.id, { k: KIND.ignored, saveProfile: true });
  state.pending.filter(x => x.n.toLowerCase() === payee).forEach(x => confirmPending(x.id, { k: KIND.ignored }));
}
/** A category, pot or item picked in the chooser */
function applyChoice(button) {
  const p = pendingById(draft.id),
    d = button.dataset;
  if (draft.contract && d.p) {
    const item = itemOf(d.p);
    openContract(d.p, null, {
      pending: p.id,
      name: p.n,
      a: item.g === 'in' ? null : p.a,
      day: +p.d.slice(8, 10),
      match: merchantOf(p.n).toLowerCase(),
    });
    return;
  }
  if (d.c) confirmPending(draft.id, { k: draft.k || (p.dir === 'in' ? KIND.credit : 'var'), c: d.c });
  else if (d.pot) confirmPending(draft.id, { k: 'pot', pot: d.pot });
  else if (d.p) confirmPending(draft.id, { k: itemOf(d.p).g === 'in' ? 'in' : 'fix', p: d.p });
}

registerActions({
  verify: b => openCheck(b.dataset.id),
  pCategory: b => chooseKey(b),
  pAlways(b) {
    check.always = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', check.always);
  },
  // The field unfolds below the row; the keyboard only appears with this tap
  pname(b) {
    const field = document.getElementById('pname');
    field.hidden = !field.hidden;
    b.setAttribute('aria-expanded', !field.hidden);
    check.renaming = !field.hidden;
    if (check.renaming) field.focus({ preventScroll: true });
  },
  pskip: () => openCheck(check.queue.find(stillPending), true),
  psafe: () => openSafe(),
  pmore: b => openPendingMenu(b.dataset.id),
  'pm-cat': b => openChooser(pendingById(b.dataset.id), 'cat'),
  'pm-refund-cat'(b) {
    openChooser(pendingById(b.dataset.id), 'cat');
    draft.k = KIND.credit;
  },
  'pm-in': b => openChooser(pendingById(b.dataset.id), 'in'),
  'pm-pot': b => openChooser(pendingById(b.dataset.id), 'pot'),
  'pm-contract'(b) {
    const p = pendingById(b.dataset.id);
    openChooser(p, p.dir === 'in' ? 'in' : 'contract');
    draft.contract = true;
  },
});
registerUndoable({
  pok: b => confirmShown(b),
  'pm-split'(b) {
    const p = pendingById(b.dataset.id);
    if (!p || pendingKind(p) !== 'var') return;
    const c = (check && check.id === p.id && check.cat) || pendingCategory(p);
    if (!c) return;
    confirmAndSplit(p.id, { c }, `${e2(p.a)} booked under ${catName(c)}`);
  },
  spreadRefund(b) {
    const p = pendingById(b.dataset.id);
    if (!p || p.dir !== 'in') return;
    confirmAndSplit(p.id, { k: KIND.unassigned }, `${e2(p.a)} booked as a refund`);
  },
  pall: () => confirmSafe(),
  pas: b => confirmPending(b.dataset.id, { k: b.dataset.k }),
  pmerge: b => mergeWithManual(b),
  'pm-ignall': b => alwaysIgnore(b),
  pchoose: b => applyChoice(b),
});
registerInputs({
  pname(f) {
    check.name = f.value;
    const name = f.value.trim() || (pendingById(draft.id) || {}).n;
    sheetEl.querySelector('.transaction .t1').textContent = name;
    sheetEl.querySelector('[data-act="pname"] .value').textContent = name;
  },
});
