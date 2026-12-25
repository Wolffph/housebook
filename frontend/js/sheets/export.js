// Export and import: all data as a file, and the structure (categories, plans, items, rules) out and back in.

import { TODAY } from '../core/dates.js';
import { moveToPaymentMonth, SCHEMA } from '../core/migrations.js';
import { appMode, POTS, state } from '../core/state.js';
import { decodeProfile, encodeProfile } from '../core/stored.js';
import { esc } from '../core/text.js';
import { rerender } from '../router.js';
import { Api } from '../sync/api.js';
import { Store } from '../sync/store.js';
import { registerActions, registerChanges, registerUndoable } from '../ui/actions.js';
import { listRow, settingRow } from '../ui/components.js';
import { closeSheet, draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

export function openDataSheet() {
  setDraft({ type: 'datasheet' });
  showSheet(`${head('Export and import')}
  ${settingRow('exportall', 'Export all data', 'Profile, transactions, suggestions, balances', '', { sym: 'download' })}
  <h2>Structure</h2>
  <p class="lede">Categories, plans, items with contracts and rules. To back up, or to re-import after editing.</p>
  ${settingRow('sexport', 'Export structure', '', '', { sym: 'shapes' })}
  ${settingRow('simport', 'Import structure', 'You see the changes first', '', { sym: 'receipt' })}`);
}
/* ---------- the structure as a file ---------- */

function currentStructure() {
  return encodeProfile({
    cats: state.cats,
    plans: state.plans,
    items: state.items,
    bank: state.bank,
    loanMatch: Object.fromEntries(state.loans.filter(l => l.match).map(l => [l.name, l.match])),
  });
}
/** Offer `data` as a JSON file to download */
function downloadJson(data, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
function exportStructure() {
  downloadJson(currentStructure(), `haushaltsbuch-struktur-${TODAY}.json`);
}
/** Files are in the stored format; very old ones still book contracts in the previous month */
function decodeStructure(file) {
  if (file && Array.isArray(file.posten)) file.posten.forEach(x => moveToPaymentMonth(x, false));
  return decodeProfile(file);
}
/** Why the file can’t be imported, or null */
function structureError(structure) {
  const missing = ['cats', 'plans', 'items', 'bank'].filter(k => !structure || structure[k] == null);
  if (missing.length || !Array.isArray(structure.cats) || !Array.isArray(structure.items))
    return `Missing in the file: ${missing.join(', ') || 'categories or items'}`;
  const bad =
    structure.items.find(x => !x.id || !['in', 'fix', 'save'].includes(x.g) || !x.plan) ||
    structure.cats.find(c => !c.id || !c.name || !structure.plans[c.id]);
  return bad ? `Incomplete entry: ${bad.name || bad.id || '?'}` : null;
}
/** The pot an imported item refers to, by ID or else by name; null if there is none */
function resolvePot(ref) {
  if (!ref) return null;
  if (POTS.some(q => q.id === ref && !q.archived)) return ref;
  const byName = POTS.find(q => !q.archived && q.name.toLowerCase() === String(ref).toLowerCase());
  return (byName || {}).id || null;
}
/** Read a structure file and show what importing it would change */
export async function readStructure(file) {
  if (!file) return;
  let structure;
  try {
    structure = decodeStructure(JSON.parse(await file.text()));
  } catch {
    toast('The file isn’t valid JSON');
    return;
  }
  const error = structureError(structure);
  if (error) {
    toast(error);
    return;
  }
  const loanMatch = Object.fromEntries(
    Object.entries(structure.loanMatch || {}).map(([name, match]) => [name.toLowerCase(), match]),
  );
  setDraft({ type: 'import', structure, loanMatch });
  showImportPreview(structure, loanMatch);
}
function showImportPreview({ cats, items, bank }, loanMatch) {
  const oldIds = new Set(state.cats.filter(c => !c.archived).map(c => c.id)),
    newIds = new Set(cats.filter(c => !c.archived).map(c => c.id));
  const added = cats.filter(c => !oldIds.has(c.id)).map(c => c.name),
    dropped = state.cats.filter(c => !c.archived && !newIds.has(c.id)).map(c => c.name),
    lostPots = items.filter(x => x.pot && !resolvePot(x.pot)).map(x => `${x.name} → ${x.pot}`),
    loans = state.loans.filter(l => loanMatch[l.name.toLowerCase()]).map(l => l.name);
  const contractCount = items.reduce((n, x) => n + (x.contracts || []).length, 0),
    row = (title, text) => listRow({ t: title, s: text }),
    names = list => (list.length ? esc(list.join(', ')) : 'none');
  showSheet(`${head('Import structure')}
  <h2 class="statement">${cats.length} categories, ${items.length} items, ${contractCount} contracts</h2>
  ${row('New categories', names(added))}${row('Being dropped', names(dropped))}${row('Loans with detection', names(loans))}${row('Bank rules', `${(bank.ignore || []).length} ignored, ${bank.refundMatch ? 'with refunds' : 'no refunds'}`)}
  ${lostPots.length ? `<p class="hint warn">These pots don’t exist, so their items will go into no pot: ${esc(lostPots.join(', '))}. Add them under Wealth first.</p>` : ''}
  <p class="hint">Replaces categories, plans, items and bank rules. Pots, loans, transactions and month closes stay unchanged. Dropped categories are archived; their transactions stay.</p>
  <button class="btn primary" data-act="simportgo">Apply structure</button>`);
}
export function applyStructure() {
  const { structure, loanMatch } = draft,
    ids = new Set(structure.cats.map(c => c.id));
  const dropped = state.cats.filter(c => !ids.has(c.id)).map(c => ({ ...c, archived: true }));
  state.cats = structure.cats.map(c => ({ archived: false, icon: 'tag', ...c })).concat(dropped);
  state.plans = {
    ...Object.fromEntries(dropped.map(c => [c.id, state.plans[c.id] || { stages: [], outliers: [] }])),
    ...structure.plans,
  };
  state.items = structure.items.map(x => structuredClone({ ...x, pot: resolvePot(x.pot) }));
  state.bank = structure.bank || {};
  state.loans.forEach(l => {
    if (loanMatch[l.name.toLowerCase()]) l.match = loanMatch[l.name.toLowerCase()];
  });
  Store.saveProfile();
  closeSheet();
  toast('Structure applied');
  rerender();
}

/* ---------- all data ---------- */

async function exportAll() {
  let data;
  if (appMode === 'live') {
    try {
      data = await Api.get('/export');
    } catch {
      toast('Export failed. Check your connection.');
      return;
    }
  } else
    data = {
      exported: Math.floor(Date.now() / 1000),
      schema: SCHEMA,
      profile: Store.profile(),
      tx: state.tx,
      pending: state.pending,
      bal: state.bals,
      sync: state.sync,
    };
  downloadJson(data, `haushaltsbuch-export-${TODAY}.json`);
  toast('Export with all data downloaded');
}

registerActions({
  simport: () => document.getElementById('simportf').click(),
  sexport: () => exportStructure(),
  datasheet: () => openDataSheet(),
  exportall: () => exportAll(),
});
registerUndoable({
  simportgo: () => applyStructure(),
});
registerChanges({
  simportf(f) {
    readStructure(f.files && f.files[0]);
    f.value = '';
  },
});
