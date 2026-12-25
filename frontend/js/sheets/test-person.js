// The test person of the main account: a second, separate backend to try things out. Only if the stack has one.

import { appMode } from '../core/state.js';
import { esc } from '../core/text.js';
import { Api } from '../sync/api.js';
import { Auth } from '../sync/auth.js';
import { Sync } from '../sync/sync.js';
import { registerActions } from '../ui/actions.js';
import { iconTile, settingRow } from '../ui/components.js';
import { toast } from '../ui/toast.js';

/** The bar across the app that says you are the test person */
export function showTestBar() {
  if (document.getElementById('testbar')) return;
  const bar = document.createElement('div');
  bar.id = 'testbar';
  bar.className = 'testbar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>Test person <b>${esc(Auth.testName())}</b>, own backend</span><button data-act="test-person">Back to me</button>`;
  document.body.prepend(bar);
  document.body.classList.add('testmode');
}
function switchTestPerson(on) {
  try {
    if (on) sessionStorage.setItem('hb.person', Auth.testName());
    else sessionStorage.removeItem('hb.person');
  } catch {
    toast('Not possible in private mode');
    return;
  }
  // Always reload: changing only the # part doesn’t load the page, the app would stay in the test person
  history.replaceState(null, '', location.pathname + (on ? '#account' : '#settings'));
  location.reload();
}
/** Set by the first tap on “Reset”; the second tap within 4 s deletes */
let confirmReset = false;
export async function resetTestPerson() {
  if (!Auth.usingTest()) return;
  if (!confirmReset) {
    confirmReset = true;
    toast('Tap again: all test person data will be deleted');
    setTimeout(() => {
      confirmReset = false;
    }, 4000);
    return;
  }
  try {
    await Api.post('/reset', { confirm: 'DELETE' });
    await Sync.startOver();
    history.replaceState(null, '', location.pathname);
    location.reload();
  } catch (e) {
    toast(`Reset failed${e && e.status ? ` (${e.status})` : ''}`);
  }
}
/** The rows of Settings to open, leave and reset the test person */
export function testPersonRows() {
  if (appMode !== 'live' || !Auth.testName()) return '';
  return Auth.usingTest()
    ? `${settingRow('test-person', 'Back to your account', '', '', { sym: 'person' })}<button class="row with-icon warn" data-act="testreset">${iconTile('undo')}<span class="grow"><span class="t1">Reset test person</span></span></button>`
    : settingRow('test-person', 'Open test person', esc(Auth.testName()), '', { sym: 'person' });
}

registerActions({
  'test-person': () => switchTestPerson(!Auth.usingTest()),
  testreset: () => resetTestPerson(),
});
