/** The app’s life on the device: configuration, reloading for a new day or version and the service worker. */
import { isoDate, TODAY } from '../core/dates.js';
import { wizard } from '../pages/setup.js';
import { DeviceStore } from './device-store.js';
import { Sync } from './sync.js';
import { draft } from '../ui/sheet.js';
import { undoAction } from '../ui/toast.js';

/** The app remembers config.json: the next start needs no network for it, a new version applies from the one after */
export async function loadConfig() {
  const remembered = await DeviceStore.get('config');
  const fetched = fetch('config.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
    .then(r => (r.ok ? r.json() : null))
    .then(c => {
      if (!c || !c.apiUrl) return null;
      DeviceStore.set('config', c);
      return c;
    })
    .catch(() => null);
  return remembered || fetched;
}
/** localStorage keys of versions before 4.0; nothing reads them any more */
const OBSOLETE_KEYS = ['hb.besuch', 'hb.besuch.test', 'hb.neu'];
export function removeObsoleteKeys() {
  try {
    OBSOLETE_KEYS.forEach(key => localStorage.removeItem(key));
  } catch {
    /* private mode */
  }
}

/* ---------- Reload: new day, new version ---------- */
const isTyping = () => {
  const focused = document.activeElement;
  return (
    !!focused &&
    focused.matches(
      'input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select, [contenteditable]',
    )
  );
};
/** A sheet, the setup or an Undo offer is open, or someone is typing: not a moment to redraw or reload */
export const isBusy = () => !!draft || !!wizard || !!undoAction || isTyping();
let isReloading = false,
  isAppUpdateDue = false;
/**
 * TODAY, CUR and DAY apply since loading, so after midnight the whole page reloads (unless busy). Returns whether it is
 * a new day.
 */
export function reloadOnNewDay() {
  if (isoDate(new Date()) === TODAY) return false;
  // Without network and without a service worker, nothing would come after reloading
  if (
    !isReloading &&
    !isBusy() &&
    (navigator.onLine || (navigator.serviceWorker && navigator.serviceWorker.controller))
  ) {
    isReloading = true;
    location.reload();
  }
  return true;
}
function reloadApp() {
  let lastReload = 0;
  try {
    lastReload = +sessionStorage.getItem('hb.new') || 0;
  } catch {
    /* private mode */
  }
  if (isReloading || Date.now() - lastReload < 30000) return; // don’t reload in a loop
  // Without sign-in the lock screen may show something a reload would lose (bank consent code)
  const info = document.getElementById('lockinfo');
  if (!Sync.isActive() && info && info.textContent) return;
  isReloading = true;
  try {
    sessionStorage.setItem('hb.new', String(Date.now()));
  } catch {
    /* private mode */
  }
  location.reload();
}
function onNewRelease() {
  isAppUpdateDue = true;
  if (!isBusy()) reloadApp();
}
/** False if no service worker controls the page */
const postToWorker = (message, ports) => {
  const worker = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (worker) worker.postMessage(message, ports);
  return !!worker;
};
/** Before reloading because of an outdated app: fetch the new version into the cache first (at most 8 seconds) */
export function updateApp() {
  return new Promise(ok => {
    const channel = new MessageChannel();
    channel.port1.onmessage = ok;
    if (!postToWorker({ type: 'verify' }, [channel.port2])) ok();
    else setTimeout(ok, 8000);
  });
}
function onForeground() {
  if (!Sync.isActive() || reloadOnNewDay()) return;
  Sync.reconnect();
  postToWorker({ type: 'verify' });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (isAppUpdateDue) reloadApp();
    return;
  }
  onForeground();
});
window.addEventListener('pageshow', e => {
  if (e.persisted) onForeground();
});
window.addEventListener('online', onForeground);
export function startServiceWorker() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const hadController = !!sw.controller;
  sw.addEventListener('message', e => {
    const message = e.data || {};
    if (message.type === 'fresh') onNewRelease();
    // Tap on a notification: go to the target page and fetch fresh data, even if the address is the same
    if (message.type === 'push') {
      const target = new URL(message.url, location.href).hash || '#account';
      if (location.hash !== target) location.hash = target;
      if (Sync.isActive() && !reloadOnNewDay()) Sync.syncNow({ isForced: true });
    }
  });
  if (sw.startMessages) sw.startMessages();
  sw.addEventListener('controllerchange', () => {
    if (hadController) onNewRelease();
  });
  sw.register('sw.js').catch(() => {});
  // Only have it check for a new version once the page is fully there
  const checkForUpdate = () => sw.ready.then(r => r.active && r.active.postMessage({ type: 'verify' })).catch(() => {});
  if (document.readyState === 'complete') checkForUpdate();
  else window.addEventListener('load', checkForUpdate);
}
