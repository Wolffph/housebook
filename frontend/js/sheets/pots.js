// Pots: the sheet of one pot (balance, history, settings), a new pot and moving money between accounts.

import { CUR, formatShortDate, monthKey, TODAY } from '../core/dates.js';
import { inputAmount, e0, e2, parseAmount, signed2 } from '../core/numbers.js';
import { newId, POTS, state } from '../core/state.js';
import { POT_MOVE } from '../core/stored.js';
import { joinWithAnd, esc } from '../core/text.js';
import { budgetLines } from '../model/matching.js';
import { accountName, livePots, potBal, potFor, potEntries, potOf, savingsWaiting } from '../model/pots.js';
import { rerender } from '../router.js';
import { Store } from '../sync/store.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { dateChips, heroNumber, listRow, masthead, chipGroup, toneChip } from '../ui/components.js';
import { sheetEl } from '../ui/dom.js';
import { potIcon } from '../ui/icons.js';
import { closeSheet, draft, footer, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/** This month’s saving instalments that still have to be moved into their pot */
export const pendingSavingTransfers = () =>
  budgetLines(CUR, true)
    .save.filter(
      x =>
        x.v > 0 &&
        potFor(x.id) &&
        !state.potTx.some(t => t.k === 'template' && t.pot === potFor(x.id) && (t.for || monthKey(t.d)) === CUR) &&
        !savingsWaiting(x.id),
    )
    .map(x => ({ label: x.name, pot: potFor(x.id), a: x.v }));

/* ---------- one pot ---------- */
/** Name and net worth switch. The pot’s icon is kept as it is; it can only be chosen in setup */
function potForm() {
  return `<label><span class="flabel">Name</span><input class="field" id="potname" value="${esc(draft.name)}" placeholder="e.g. Wedding" autocomplete="off"></label>
  <label class="check"><input type="checkbox" id="potnw" ${draft.nw ? 'checked' : ''}><span>Counts towards net worth</span></label>`;
}
/** Movement kind (potTx.k) → its caption */
const POT_KIND = { spend: 'Expense', template: 'Saving instalment', korr: 'Balance adjusted' };
/** Movements shown before “Show all” */
const POT_ROWS = 6;
function movementRow(t) {
  const year = monthKey(t.d).slice(0, 4) === CUR.slice(0, 4) ? '' : ` ${t.d.slice(0, 4)}`;
  const kind = POT_KIND[t.k] !== t.n && POT_KIND[t.k];
  return listRow({
    t: esc(t.n),
    s: [formatShortDate(t.d) + year, kind].filter(Boolean).join(', '),
    v: signed2(t.a),
    cls: t.a > 0 ? 'plus' : '',
  });
}
function potHistory(id) {
  const entries = potEntries(id),
    visible = draft.showAll ? entries : entries.slice(0, POT_ROWS);
  return `${visible.map(movementRow).join('') || '<p class="empty">No movements yet.</p>'}
  ${entries.length > visible.length ? `<button class="link-btn" data-act="potAll">Show all ${entries.length}</button>` : ''}`;
}
export function openPot(id) {
  const p = potOf(id),
    bal = potBal(id);
  setDraft({ type: 'pot', id, name: p.name, icon: p.icon, nw: !!p.nw, confirmDelete: false, showAll: false });
  const linked = state.items.filter(x => x.pot === id).map(x => x.name);
  showSheet(`${head(esc(p.name))}
  ${masthead(heroNumber(bal), `You track this by hand.${linked.length ? ` Fed by ${joinWithAnd(linked.map(esc))}.` : ''}`)}
  <div class="btn-row"><button class="btn primary" data-act="transfer" data-from="" data-to="${id}">Pay in</button><button class="btn" data-act="transfer" data-from="${id}" data-to="">Withdraw</button></div>
  <label><span class="flabel">Actual balance</span>
    <span class="potset"><input class="field" id="pot-actual" inputmode="decimal" placeholder="${inputAmount(bal)}" aria-label="Current balance of ${esc(p.name)} in euros"><button class="btn" data-act="pot-actual">Apply</button></span></label>
  <p class="hint">Enter what’s really in there. The app books the difference as “Balance adjusted”; your current account stays the same.</p>
  <h2>History</h2>
  <div id="pot-history">${potHistory(id)}</div>
  <h2>Settings</h2>
  ${potForm()}
  <button class="btn wide" style="margin-top:12px" data-act="potsave">Save</button>
  <button class="btn danger" data-act="potdel" id="potdel">Delete pot</button>
  <p class="hint">${bal ? `The ${e2(bal)} goes back to your current account as a transfer. ` : ''}The history is kept.</p>`);
}

/** Set the pot to its real balance: difference as a correction, with no effect on the current account */
function setPotActual() {
  const entered = (document.getElementById('pot-actual') || {}).value || '';
  if (!entered.trim()) {
    toast('Enter the current balance');
    return;
  }
  const id = draft.id,
    target = parseAmount(entered),
    diff = Math.round((target - potBal(id)) * 100) / 100;
  if (!diff) {
    toast('The balance is already right');
    return;
  }
  state.potTx.push({ id: newId('pt'), pot: id, d: TODAY, a: diff, k: POT_MOVE.correction, n: 'Balance adjusted' });
  Store.saveProfile();
  toast(`${potOf(id).name} is now at ${e2(target)}`);
  openPot(id);
  rerender();
}

/* ---------- create, save, delete ---------- */
function openPotNew() {
  setDraft({ type: 'potnew', name: '', icon: 'case', nw: true });
  showSheet(
    `${head('New pot')}<p class="lede" style="margin-top:8px">Money you set aside for something.</p>${potForm()}<button class="btn primary" data-act="potsave">Create pot</button>`,
  );
}
function savePot() {
  const name = (document.getElementById('potname').value || '').trim(),
    nw = document.getElementById('potnw').checked;
  if (!name) {
    toast('Give the pot a name');
    return;
  }
  if (livePots().some(p => p.name.toLowerCase() === name.toLowerCase() && p.id !== draft.id)) {
    toast('A pot already has this name');
    return;
  }
  if (draft.type === 'potnew') {
    POTS.push({ id: newId('pot'), name, icon: draft.icon, nw });
    toast(`Pot ${name} created`);
  } else {
    Object.assign(potOf(draft.id), { name, icon: draft.icon, nw });
    toast('Pot saved');
  }
  Store.saveProfile();
  closeSheet();
  rerender();
}
function deletePot() {
  if (!draft.confirmDelete) {
    draft.confirmDelete = true;
    document.getElementById('potdel').textContent = 'Really delete';
    return;
  }
  const p = potOf(draft.id),
    bal = potBal(draft.id);
  if (Math.abs(bal) > 0.004)
    state.potTx.push({
      id: newId('q'),
      pot: p.id,
      d: TODAY,
      a: -bal,
      n: `${p.name} closed, rest to current account`,
      k: 'transfer',
      giro: true,
    });
  p.archived = true;
  state.items.forEach(x => {
    if (x.pot === p.id) x.pot = null;
  });
  Store.saveProfile();
  closeSheet();
  toast(bal ? `${p.name} deleted, ${e0(bal)} to current account` : `${p.name} deleted`);
  rerender();
}
/* ---------- move money ---------- */

/** The chips to choose the source or target; '' is the current account */
function accountChips(label, action) {
  const chips = [''].concat(livePots().map(p => p.id)).map(id => {
    const [icon, color] = id ? [potIcon(id), 'mint'] : ['n_account', 'blue'];
    return toneChip(icon, color, accountName(id), `data-act="${action}" data-p="${id}"`);
  });
  return `<span class="flabel">${label}</span>${chipGroup(label, chips.join(''), 'margin-top:0')}`;
}
export function openTransfer(from = '', to = null) {
  const first = (livePots()[0] || {}).id || '';
  if (to == null) to = from ? '' : first;
  // Never the same account on both sides
  if (to === from) to = from ? '' : first;
  setDraft({ type: 'transfer', from, to, amount: '', note: '', date: TODAY });
  showSheet(`${head('Move')}
  <div class="amount-input"><label><span aria-hidden="true">€</span><input id="tamt" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="Amount in euros"></label></div>
  ${accountChips('From', 'tfrom')}
  ${accountChips('To', 'tto')}
  <label><span class="flabel">Note</span><input class="field" id="tnote" placeholder="e.g. deposit for Vienna hotel" autocomplete="off"></label>
  <span class="flabel">When</span>
  <div class="dates" style="margin-top:0" role="group" aria-label="Date">${dateChips(draft.date)}</div>
  <p class="hint" id="thint"></p>
  ${footer('<button class="btn primary" data-act="tsave" id="tsave">Move</button>')}`);
  updateTransfer();
}
/** Mark the chips of one group that carry the chosen value */
function markPressed(action, key, value) {
  sheetEl
    .querySelectorAll(`[data-act="${action}"]`)
    .forEach(b => b.setAttribute('aria-pressed', b.dataset[key] === value));
}
function updateTransfer() {
  markPressed('tfrom', 'p', draft.from);
  markPressed('tto', 'p', draft.to);
  markPressed('date', 'd', draft.date);
  const same = draft.from === draft.to,
    a = parseAmount(draft.amount),
    overdrawn = draft.from && a > potBal(draft.from) + 0.005;
  // The field is as wide as the number, so it sits centred together with the euro sign
  const input = document.getElementById('tamt');
  input.style.width = `${Math.max(1, input.value.length)}ch`;
  let hint = '';
  if (same) hint = 'From and To must be different.';
  else if (overdrawn) hint = `${accountName(draft.from)} only holds ${e0(potBal(draft.from))}.`;
  document.getElementById('thint').textContent = hint;
  document.getElementById('tsave').disabled = same || !(a > 0) || overdrawn;
}
function saveTransfer() {
  const a = parseAmount(draft.amount),
    n = draft.note.trim() || `Transfer ${accountName(draft.from)} → ${accountName(draft.to)}`,
    giro = !draft.from || !draft.to;
  if (draft.from) state.potTx.push({ id: newId('q'), pot: draft.from, d: draft.date, a: -a, n, k: 'transfer', giro });
  if (draft.to) state.potTx.push({ id: newId('q'), pot: draft.to, d: draft.date, a, n, k: 'transfer', giro });
  toast(`${e0(a)} moved from ${accountName(draft.from)} to ${accountName(draft.to)}`);
  Store.saveProfile();
  closeSheet();
  rerender();
}
registerActions({
  potAll() {
    draft.showAll = true;
    document.getElementById('pot-history').innerHTML = potHistory(draft.id);
  },
  date(b) {
    draft.date = b.dataset.d;
    updateTransfer();
  },
  pot: b => openPot(b.dataset.p),
  transfer: b => openTransfer(b.dataset.from ?? '', b.dataset.to ?? null),
  'pot-new': () => openPotNew(),
  tfrom(b) {
    draft.from = b.dataset.p;
    updateTransfer();
  },
  tto(b) {
    draft.to = b.dataset.p;
    updateTransfer();
  },
});
registerUndoable({
  potsave: () => savePot(),
  'pot-actual': () => setPotActual(),
  potdel: () => deletePot(),
  tsave: () => saveTransfer(),
});
registerInputs({
  tamt(f) {
    draft.amount = f.value;
    updateTransfer();
  },
  tnote(f) {
    draft.note = f.value;
  },
});
