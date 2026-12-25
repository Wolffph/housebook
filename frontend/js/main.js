/** Start: demo or live, sign-in, first snapshot. Loads every other module. */
// No other module imports these: they only register what their buttons do
import './events.js';
import './sheets/afford.js';
import './sheets/categories.js';
import './sheets/expected.js';
import './sheets/export.js';
import './sheets/reserve.js';
import { config, setAppMode, setConfig } from './core/state.js';
import { init } from './model/init.js';
import { startWizard } from './pages/setup.js';
import { route } from './router.js';
import { PENDING_BANK_CODE, handleBankRedirect, finishBankLink } from './sheets/bank-link.js';
import { autoSavings } from './sheets/confirm.js';
import { showTestBar } from './sheets/test-person.js';
import { appLockCredential, showAppLock } from './sync/app-lock.js';
import { Auth } from './sync/auth.js';
import { reloadOnNewDay, loadConfig, removeObsoleteKeys, startServiceWorker } from './sync/lifecycle.js';
import { Sync } from './sync/sync.js';
import { updateLockScreen, unlockUI } from './ui/lock-screen.js';
import { toast } from './ui/toast.js';

async function boot() {
  removeObsoleteKeys();
  startServiceWorker();
  const isDemo = new URLSearchParams(location.search).has('demo');
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  setConfig(isDemo ? null : await loadConfig());
  if (!config && !isDemo && !isLocal) {
    updateLockScreen('The app needs a connection on first start. Check your network.', 'Try again', () =>
      location.reload(),
    );
    return;
  }
  if (!config) {
    setAppMode('demo');
    // ?demo&setup: view the setup for a new person without saving anything
    if (new URLSearchParams(location.search).has('setup')) {
      updateLockScreen('Setup preview, without backend.', 'View setup', () => {
        unlockUI();
        startWizard(true);
      });
      return;
    }
    try {
      const response = await fetch('demo.json', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      init(await response.json());
      autoSavings();
    } catch {
      updateLockScreen(
        isLocal
          ? 'No config.json found. For a local preview, create demo.json with scripts/demo_data.py.'
          : 'The preview isn’t available here.',
        'Not available',
        null,
      );
      return;
    }
    updateLockScreen('Preview with local data, without backend.', 'Open preview', () => {
      unlockUI();
      route();
    });
    return;
  }
  Auth.configure(config);
  // /?person=<name> picks the test person for this tab, /?person= returns to your own account
  const params = new URLSearchParams(location.search);
  if (params.has('person')) {
    try {
      params.get('person')
        ? sessionStorage.setItem('hb.person', params.get('person'))
        : sessionStorage.removeItem('hb.person');
    } catch {
      /* private mode */
    }
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if (await handleBankRedirect()) return;
  try {
    await Auth.handleRedirect();
  } catch (e) {
    updateLockScreen(
      'Sign-in failed.',
      'Sign in again',
      () => Auth.login(),
      `Reason: ${(e && e.message) || 'unknown'}`,
    );
    return;
  }
  // Back from the bank’s consent page: finish linking the account
  const bankConsent = sessionStorage.getItem(PENDING_BANK_CODE);
  if (bankConsent && Auth.isSignedIn()) {
    sessionStorage.removeItem(PENDING_BANK_CODE);
    const { code, state } = JSON.parse(bankConsent);
    await finishBankLink(code, state);
    return;
  }
  if (!Auth.isSignedIn()) {
    updateLockScreen(
      'Your finances, without Excel. Sign in with email and password.',
      'Sign in',
      () => Auth.login(),
      config.authDomain,
    );
    return;
  }
  // Test person chosen but the token doesn’t know them yet (issued before the update): renew once
  let chosenTest = null;
  try {
    chosenTest = sessionStorage.getItem('hb.person');
  } catch {
    /* private mode */
  }
  if (chosenTest && !Auth.testName()) await Auth.refresh().catch(() => false);
  // Older sessions don’t know the email address yet: renew once in the background
  if (!Auth.user()) Auth.refresh().catch(() => false);
  if (chosenTest && !Auth.usingTest()) {
    try {
      sessionStorage.removeItem('hb.person');
    } catch {
      /* private mode */
    }
    toast('This test person doesn’t exist for your account');
  }
  if (Auth.usingTest()) showTestBar();
  if (appLockCredential()) showAppLock(true); // always first: only then may the saved snapshot appear underneath
  updateLockScreen('Loading your data …', 'One moment', null);
  await Sync.openOutbox();
  setInterval(reloadOnNewDay, 1000);
  // First the saved snapshot, then the new one in the background
  Sync.showSaved();
  Sync.syncNow({ isForced: true });
}
boot();
