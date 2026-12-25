// Connecting the bank through Enable Banking: status, the setup sheet and the return from the consent page.

import { formatLongDay, isoDate, pad2, TODAY } from '../core/dates.js';
import { appMode, config, state } from '../core/state.js';
import { esc } from '../core/text.js';
import { Api } from '../sync/api.js';
import { Auth } from '../sync/auth.js';
import { Store } from '../sync/store.js';
import { registerActions } from '../ui/actions.js';
import { listRow } from '../ui/components.js';
import { updateLockScreen } from '../ui/lock-screen.js';
import { draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/** The last day of the bank consent, '' if unknown */
const consentEnd = () => String((state.sync && state.sync.valid_until) || '').slice(0, 10);
/** When the last sync ran and how long the bank consent is still valid */
function bankStatus() {
  if (!state.sync || !state.sync.at) return 'Not connected yet';
  const time = new Date(state.sync.at * 1000),
    day = isoDate(time),
    end = consentEnd();
  const lastSync = `Last sync ${day === TODAY ? 'today' : `on ${formatLongDay(day)}`} at ${pad2(time.getHours())}:${pad2(time.getMinutes())}`;
  if (!end) return lastSync;
  return `${lastSync}. ${end < TODAY ? 'Consent has expired' : `Consent valid until ${formatLongDay(end)}`}`;
}
/** Warning for the list: only if the consent ends within two weeks or has expired */
export function bankWarning() {
  const end = consentEnd();
  if (!end) return '';
  const days = Math.round((Date.parse(end) - Date.parse(TODAY)) / 864e5);
  if (days > 14) return '';
  let when = `expires in ${days} days`;
  if (days < 0) when = 'has expired';
  else if (days === 0) when = 'expires today';
  else if (days === 1) when = 'expires tomorrow';
  return `<b>Consent ${when}</b>`;
}
/** sessionStorage key: the bank’s answer, waiting for a sign-in */
export const PENDING_BANK_CODE = 'hb.bankcode';

/* ---------- connect bank (each person has their own Enable Banking application) ---------- */

export async function openBankLink() {
  setDraft({
    type: 'banklink',
    status: null,
    banks: null,
    bank: (state.bank && state.bank.name) || '',
    busy: false,
    err: '',
  });
  renderBankLink();
  if (appMode !== 'live') return;
  try {
    draft.status = await Api.get('/bank');
  } catch (e) {
    draft.err = 'Couldn’t load the bank connection status.';
  }
  if (draft && draft.type === 'banklink') renderBankLink();
  if (draft && draft.status && draft.status.application) loadBanks();
}
async function loadBanks() {
  try {
    const r = await Api.get('/bank/banks?country=DE');
    if (draft && draft.type === 'banklink') {
      draft.banks = r.banks;
      renderBankLink();
    }
  } catch {
    /* the list is only an aid */
  }
}
const consentUntil = d => (/^\d{4}-\d\d-\d\d/.test(d || '') ? formatLongDay(d.slice(0, 10)) : esc(d || 'unknown'));
function renderBankLink() {
  const status = draft.status,
    live = appMode === 'live';
  const linked = status && status.accounts && status.accounts.length;
  let statement = 'First, your Enable Banking application';
  if (!live) statement = 'There is no bank in the preview';
  else if (!status) statement = 'One moment …';
  else if (linked) statement = `Connected to ${esc(status.bank || 'your bank')}`;
  else if (status.application) statement = 'Now give consent at your bank';
  showSheet(`${head('Connect bank')}
  <h2 class="statement">${statement}</h2>
  ${state.sync && state.sync.at ? `<p class="lede">${esc(bankStatus())}.</p>` : ''}
  ${
    linked
      ? `${status.accounts.map(account => listRow({ t: `Account ${esc(account)}`, s: `Consent valid until ${consentUntil(status.valid_until)}` })).join('')}
    <p class="lede">The sync runs at 07:00 and 19:00. After 180 days the bank asks for consent again; renew it here.</p>`
      : ''
  }
  ${
    live && status && !status.application
      ? `<p class="lede">The app reads bank transactions through Enable Banking, read-only and only from accounts you approve yourself. For that you need your own free application there.</p>
    <ol class="steps"><li>Register on enablebanking.com and create an application: environment Production, access “Restricted”, meaning your own accounts only.</li>
      <li>Enter as redirect URL: <b>${esc((config && config.appUrl) || '')}/</b></li>
      <li>Download the private key, a .pem file, and copy the Application ID.</li>
      <li>Upload both here. The key is stored encrypted in your backend and never shown again.</li></ol>
    <label><span class="flabel">Application ID</span><input class="field" id="ebapp" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <label><span class="flabel">Private key as a .pem file</span><input class="field" id="ebkey" type="file" accept=".pem,application/x-pem-file,text/plain"></label>
    <button class="btn primary" data-act="ebkey">Check and save</button>`
      : ''
  }
  ${
    live && status && status.application
      ? `<label><span class="flabel">Bank</span><input class="field" id="ebbank" list="ebbanks" value="${esc(draft.bank)}" placeholder="Name as at Enable Banking" autocomplete="off"></label>
    <datalist id="ebbanks">${(draft.banks || []).map(b => `<option value="${esc(b)}">`).join('')}</datalist>
    <button class="btn primary" data-act="ebstart">${linked ? 'Renew consent' : 'Give consent at bank'}</button>
    <p class="hint">You’re taken to your bank and confirm there with a TAN. Then you come back here.</p>
    <button class="btn wide" data-act="ebnewkey" style="margin-top:8px">Use a different application</button>`
      : ''
  }
  ${!live ? '<p class="lede">In live mode you connect your own bank here through Enable Banking. Read-only, only accounts you approve.</p>' : ''}
  ${draft.err ? `<p class="hint warn" role="alert">${esc(draft.err)}</p>` : ''}`);
}
/** Show a problem in the bank sheet */
function showBankError(message) {
  draft.err = message;
  renderBankLink();
}
async function saveBankKey() {
  const appId = (document.getElementById('ebapp').value || '').trim(),
    keyFile = document.getElementById('ebkey').files[0];
  if (!appId || !keyFile) return showBankError('Enter the Application ID and key file.');
  if (keyFile.size > 8000) return showBankError('The file is too large for a key.');
  draft.err = '';
  toast('Checking the key with Enable Banking …');
  try {
    draft.status = await Api.post('/bank/key', { app_id: appId, private_key: await keyFile.text() });
    toast('Application saved');
    renderBankLink();
    loadBanks();
  } catch (e) {
    showBankError((e.body && e.body.error) || 'Couldn’t save.');
  }
}
async function startBankLink() {
  const bank = (document.getElementById('ebbank').value || '').trim();
  if (!bank) return showBankError('Choose your bank.');
  try {
    const r = await Api.post('/bank/start', { bank, country: 'DE' });
    state.bank.name = bank;
    Store.saveProfile();
    location.assign(r.url);
  } catch (e) {
    draft.bank = bank;
    showBankError((e.body && e.body.error) || 'Couldn’t start the consent.');
  }
}
/** Return from the bank with ?code&state: finish the consent in the backend */
export async function finishBankLink(code, consentState) {
  const toApp = text => updateLockScreen(text, 'To the app', () => location.reload());
  updateLockScreen('Your bank gave consent. One moment …', 'One moment', null);
  try {
    const r = await Api.post('/bank/finish', { code, state: consentState }),
      n = r.accounts.length;
    toApp(
      n
        ? `Connected: ${n === 1 ? 'one account' : `${n} accounts`}, valid until ${r.valid_until}. The first sync is running now.`
        : 'Consent received, but no account linked. Check in Enable Banking that the application is active.',
    );
  } catch (e) {
    toApp(
      e.status === 409
        ? 'No consent is waiting in the app, or it has expired. Start it again in Settings under Bank sync and consent.'
        : 'Couldn’t complete the consent. Try again in Settings.',
    );
  }
}
/**
 * Handle the return from the bank consent: Enable Banking redirects to the app URL with ?code=…, which is not a
 * sign-in of its own. True if it was one.
 */
export async function handleBankRedirect() {
  const query = new URLSearchParams(location.search);
  if (!(query.has('code') || query.has('error')) || Auth.expectsRedirect()) return false;
  history.replaceState(null, '', location.pathname);
  const code = query.get('code');
  if (!code) {
    updateLockScreen('The bank didn’t give consent. Start it again in Settings.', 'To the app', () =>
      location.reload(),
    );
    return true;
  }
  // iPhone: the bank may return in Safari instead of the app, where nobody is signed in. Then sign in first;
  // the code waits in this tab meanwhile (valid for a few minutes only).
  if (!Auth.token() && !(await Auth.refresh().catch(() => false))) {
    sessionStorage.setItem(PENDING_BANK_CODE, JSON.stringify({ code, state: query.get('state') }));
    updateLockScreen('Your bank gave consent. Sign in to finish.', 'Sign in and finish', () => Auth.login());
    return true;
  }
  await finishBankLink(code, query.get('state'));
  return true;
}

registerActions({
  bankinfo: () => openBankLink(),
  banklink: () => openBankLink(),
  ebkey: () => saveBankKey(),
  ebstart: () => startBankLink(),
  ebnewkey() {
    draft.status = { ...draft.status, application: false };
    renderBankLink();
  },
});
