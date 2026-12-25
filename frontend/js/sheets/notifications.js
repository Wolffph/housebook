// Push notifications on this device: the sheet, turning them on and off, and a test message.

import { appMode } from '../core/state.js';
import { rerender } from '../router.js';
import { Api } from '../sync/api.js';
import { registerActions } from '../ui/actions.js';
import { listRow } from '../ui/components.js';
import { head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';

/**
 * Per device: the browser holds the subscription, the backend only knows address and key. The localStorage marker
 * only serves to show “on” or “off” quickly in Settings; the sheet checks the real state.
 */
const PUSH_KEY = 'hb.push';
export const isPushOn = () => {
  try {
    return localStorage.getItem(PUSH_KEY) === '1';
  } catch {
    return false;
  }
};
const rememberPush = on => {
  try {
    if (on) localStorage.setItem(PUSH_KEY, '1');
    else localStorage.removeItem(PUSH_KEY);
  } catch {
    /* no storage: the button then asks the browser again */
  }
};
const isPushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function currentSubscription() {
  if (!isPushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
/** The server’s public key (base64url) as the bytes the push manager wants */
const keyBytes = key => {
  const binary = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
};
/** What the sheet offers below the explanation */
function pushControls({ live, supported, denied, on }) {
  if (!live) return '<p class="hint">Not available in the preview.</p>';
  if (!supported)
    return '<p class="hint">On iPhone this only works if you open the app from the Home Screen (iOS 16.4 or later).</p>';
  if (denied)
    return '<p class="hint">Notifications are turned off for the app. Allow them in iPhone Settings under Notifications.</p>';
  if (on)
    return `<button class="btn wide" data-act="pushprobe">Send a test</button><button class="btn danger" data-act="pushoff">Turn off notifications</button>`;
  return '<button class="btn primary" data-act="pushon">Turn on notifications</button>';
}
export async function openPush() {
  setDraft({ type: 'push' });
  const live = appMode === 'live',
    supported = isPushSupported(),
    denied = supported && Notification.permission === 'denied';
  let on = false;
  if (live && supported && !denied) {
    try {
      on = !!(await currentSubscription());
    } catch {
      on = false;
    }
    rememberPush(on);
  }
  showSheet(`${head('Notifications')}
  <h2 class="statement">${on ? 'Notifications are on for this device' : 'The app notifies you when there’s something to do'}</h2>
  ${listRow({ t: 'New transactions to confirm', s: 'After the bank sync at 07:00 and 19:00' })}
  ${listRow({ t: 'Bank consent expiring', s: 'A week before, the day before and afterwards' })}
  <p class="hint">Notifications show on the lock screen, so they contain no amounts or merchants. They apply to this device.</p>
  <div style="margin-top:14px">${pushControls({ live, supported, denied, on })}</div>`);
}
/** This device’s subscription for the server key `key`; one made for another key is replaced */
async function subscribeWith(key) {
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && subscription.options && subscription.options.applicationServerKey) {
    const have = new Uint8Array(subscription.options.applicationServerKey),
      want = keyBytes(key);
    if (have.length !== want.length || have.some((b, i) => b !== want[i])) {
      await subscription.unsubscribe();
      subscription = null;
    }
  }
  return (
    subscription ||
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }))
  );
}
async function enablePush() {
  try {
    if ((await Notification.requestPermission()) !== 'granted') {
      toast('No notifications without permission');
      openPush();
      return;
    }
    const { key } = await Api.get('/push'),
      subscription = await subscribeWith(key);
    await Api.post('/push', subscription.toJSON());
    rememberPush(true);
    toast('Notifications are on');
    openPush();
    rerender();
  } catch {
    toast('Couldn’t turn them on');
  }
}
async function disablePush() {
  try {
    const sub = await currentSubscription();
    if (sub) {
      await Api.post('/push/off', { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    }
    rememberPush(false);
    toast('Notifications are off');
    openPush();
    rerender();
  } catch {
    toast('Couldn’t turn them off');
  }
}
async function sendTestPush() {
  try {
    const r = await Api.post('/push/test');
    toast(r.sent ? 'Test is on its way' : 'No device reached. Turn notifications on again.');
  } catch {
    toast('Test failed');
  }
}

registerActions({
  push: () => openPush(),
  pushon: () => enablePush(),
  pushoff: () => disablePush(),
  pushprobe: () => sendTestPush(),
});
