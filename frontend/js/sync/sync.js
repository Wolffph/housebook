/** The outbox and the loading of data: what is stored on the device, when it is sent and when it is drawn. */
import { CUR, isoDate, monthKey, MONTH_SHORT, pad2 } from '../core/dates.js';
import { migrateProfile, SCHEMA } from '../core/migrations.js';
import {
  merchantAlias,
  appMode,
  captureModel,
  migrationNote,
  restoreModel,
  setMigrationNote,
  state,
} from '../core/state.js';
import { setLastVisit, visitKey } from '../core/visits.js';
import { init } from '../model/init.js';
import { cleanUpUpcoming } from '../model/upcoming.js';
import { makeReview } from '../pages/review.js';
import { startWizard, wizard } from '../pages/setup.js';
import { render, route } from '../router.js';
import { newsAfterUpdate } from '../sheets/about.js';
import { autoMessage, autoSavings, setAutoMessage } from '../sheets/confirm.js';
import { Api } from './api.js';
import { Auth } from './auth.js';
import { DeviceStore } from './device-store.js';
import { isBusy, updateApp } from './lifecycle.js';
import { canonicalJson, clone, isEqual, mergeProfiles } from './merge.js';
import { Store } from './store.js';
import { showLockScreen, updateLockScreen, unlockUI } from '../ui/lock-screen.js';
import { toast } from '../ui/toast.js';

/** Fields of `state` that come from the data; all others describe the view and survive a redraw with new data */
const DATA_KEYS = new Set([
  'cats',
  'plans',
  'items',
  'loans',
  'networth',
  'trips',
  'setup',
  'tx',
  'pending',
  'potTx',
  'actual',
  'rules',
  'reserve',
  'dismissed',
  'subscriptionFlags',
  'anomOk',
  'reviews',
  'upcoming',
  'version',
  'sync',
  'bals',
  'bank',
]);
/** Seconds to wait after the first, second and every further failed attempt */
const RETRY_DELAYS = [5, 15, 60];
/** Milliseconds a loaded snapshot counts as current: returning to the app sooner doesn’t load again */
const LOAD_PAUSE = 20000;

/**
 * Keeps the app and the backend in step, reliably even with a poor or missing connection:
 * - The last snapshot is on the device (per person) and is there immediately on start.
 * - Every change first goes into a queue on the device and is sent in order.
 * - Send first, then load; shown is the server’s state with the waiting changes on top.
 * - If the bank sync or another device has changed the profile meanwhile, mergeProfiles() merges both.
 */
export const Sync = (() => {
  let person = '';
  let isActive = false;
  let isStopped = false;
  /** Changes waiting to be sent, oldest first */
  let queue = [];
  /** Last state loaded from the server: {data, at} */
  let snapshot = null;
  /** The profile as last shown or saved: the base of the next profile change */
  let shownProfile = null;
  let isOffline = navigator.onLine === false;
  let lastLoad = 0;
  /** True once data has been loaded from the server in this app run */
  let isFresh = false;
  let isCleanUpDue = false;
  let hasCleanedUp = false;
  /** The stored snapshot had to be migrated, so the fresh one is drawn even if it looks the same */
  let wasMigrated = false;
  let isOutdated = false;
  let sequence = 0;
  let syncChain = Promise.resolve();
  let isSyncScheduled = false;
  let retryTimer = null;
  let failures = 0;
  let showTimer = null;
  let previousVisit;

  /* ----- Storage ----- */
  const snapshotKey = () => `stand:${person}`;
  const queueKey = entry => `q:${person}:${entry.k}`;
  const persistEntry = entry => {
    const { inFlight, ...stored } = entry;
    return isStopped ? null : DeviceStore.set(queueKey(entry), stored);
  };
  const persistSnapshot = () => (snapshot && !isStopped ? DeviceStore.set(snapshotKey(), snapshot) : null);
  /** Puts a change at the end of the queue; its key `k` sorts by time */
  const appendEntry = entry => {
    entry.k = String(Date.now()).padStart(14, '0') + String(sequence++).padStart(5, '0');
    queue.push(entry);
    persistEntry(entry);
  };
  const removeEntry = entry => {
    queue = queue.filter(x => x !== entry);
    return DeviceStore.del(queueKey(entry));
  };

  /** Removes everything belonging to the person from the device (sign-out or a different person) */
  async function wipeDevice(keepKeys) {
    await DeviceStore.clearAll(keepKeys);
    try {
      localStorage.removeItem('hb.visit');
      localStorage.removeItem('hb.visit.test');
    } catch {
      /* private mode */
    }
  }
  /** Changes queued by a version before 4.0 have German field names */
  const readEntry = ({ art, basis, profil, versucht, ...entry }) =>
    art
      ? {
          ...entry,
          type: art === 'profil' ? 'profile' : art,
          ...(profil && { base: basis, profile: profil, attempts: versucht }),
        }
      : entry;
  /** Loads the signed-in person’s snapshot and queue; another person’s data is deleted first */
  async function openOutbox() {
    const sub = Auth.sub();
    const owner = await DeviceStore.get('wer');
    if (owner !== undefined && owner !== sub) await wipeDevice(['config']);
    await DeviceStore.set('wer', sub);
    person = sub + (Auth.usingTest() ? '|test' : '');
    snapshot = (await DeviceStore.get(snapshotKey())) || null;
    queue = [];
    for (const key of await DeviceStore.keys())
      if (key.startsWith(`q:${person}:`)) queue.push(readEntry(await DeviceStore.get(key)));
    isActive = true;
  }

  /* ----- Assembling the state ----- */
  /** Runs fn with transaction saving switched off: migrations in init() must not send the stored snapshot back */
  function withoutSaving(fn) {
    const putTx = Store.putTx;
    Store.putTx = () => {};
    try {
      return fn();
    } finally {
      Store.putTx = putTx;
    }
  }
  /** What state and profile would look like if init() got this data, without touching the current state */
  function preview(data) {
    const before = captureModel();
    try {
      return withoutSaving(() => {
        init(clone(data));
        return {
          profile: clone(Store.profile()),
          tx: state.tx,
          pending: state.pending,
          sync: state.sync,
          bals: state.bals,
        };
      });
    } finally {
      restoreModel(before);
    }
  }
  /** Equal for two views that show the same, whatever the order of the lists */
  const fingerprint = view => {
    const sortedById = list => clone(list).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return canonicalJson([view.profile, sortedById(view.tx), sortedById(view.pending), view.sync, view.bals]);
  };
  const currentView = () => ({
    profile: clone(Store.profile()),
    tx: state.tx,
    pending: state.pending,
    sync: state.sync,
    bals: state.bals,
  });
  const profileFrom = data => (data && data.profile ? preview(data).profile : null);
  const upgraded = profile => (profile ? migrateProfile(clone(profile)) : profile);
  const replaceById = (list, id, replacement) => list.filter(x => x.id !== id).concat(replacement ? [replacement] : []);
  /** Applies a queued change (other than a profile change) to snapshot data; response: what the server stored */
  function applyEntry(data, entry, response) {
    if (entry.type === 'put') data.tx = replaceById(data.tx, entry.tx.id, response || entry.tx);
    else if (entry.type === 'del') data.tx = replaceById(data.tx, entry.id);
    else if (entry.type === 'confirm') {
      data.pending = replaceById(data.pending, entry.pid);
      data.tx = replaceById(data.tx, entry.tx.id, response || entry.tx);
    } else if (entry.type === 'undo') {
      data.tx = replaceById(data.tx, entry.pid);
      data.pending = replaceById(data.pending, entry.pid, response || { ...entry.pending, id: entry.pid });
    }
  }
  /** Server snapshot with the waiting changes on top */
  function currentData() {
    if (!snapshot && !queue.length) return null;
    const data = clone(snapshot ? snapshot.data : { profile: null });
    data.tx = data.tx || [];
    data.pending = data.pending || [];
    let profile;
    queue.forEach(entry => {
      if (entry.type !== 'profile') {
        applyEntry(data, entry);
        return;
      }
      if (profile === undefined) profile = profileFrom(snapshot && snapshot.data);
      profile = mergeProfiles(upgraded(entry.base), upgraded(entry.profile), profile);
    });
    if (profile !== undefined) data.profile = profile;
    return data;
  }

  /* ----- Sending ----- */
  /** Merges the change into the server’s profile and saves it; after a version conflict (409) with fresh data */
  async function sendProfile(entry) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const server = profileFrom(snapshot && snapshot.data);
      // If an earlier attempt arrived and only the response did not, mine is already on the server
      const base = server && (entry.attempts || []).some(x => isEqual(x, server)) ? server : upgraded(entry.base);
      const mine = mergeProfiles(base, upgraded(entry.profile), server);
      entry.attempts = (entry.attempts || []).concat([mine]).slice(-3);
      persistEntry(entry);
      let response;
      try {
        const version = (snapshot && snapshot.data.version) || 0;
        response = await Api.put('/profile', { profile: mine, version });
      } catch (error) {
        if (error.status !== 409) throw error;
        snapshot = { data: await Api.get('/state'), at: Date.now() };
        continue;
      }
      if (snapshot) {
        snapshot.data.profile = mine;
        snapshot.data.version = response.version;
      }
      if (state) state.version = response.version;
      return;
    }
    const error = new Error('api 409');
    error.status = 409;
    throw error;
  }
  async function send(entry) {
    if (entry.type === 'profile') return sendProfile(entry);
    const id = encodeURIComponent(entry.type === 'put' ? entry.tx.id : entry.type === 'del' ? entry.id : entry.pid);
    let response;
    if (entry.type === 'put') response = await Api.put(`/tx/${id}`, { ...entry.tx, prev_d: entry.prevD });
    else if (entry.type === 'del') response = await Api.del(`/tx/${id}?d=${entry.d}`);
    else if (entry.type === 'confirm') response = await Api.post(`/pending/${id}/confirm`, entry.tx);
    else response = await Api.post(`/pending/${id}/undo`, { d: entry.d, pending: entry.pending });
    if (snapshot) {
      snapshot.data.tx = snapshot.data.tx || [];
      snapshot.data.pending = snapshot.data.pending || [];
      applyEntry(snapshot.data, entry, response);
    }
  }
  /** The server rejects for good; retrying doesn’t help */
  const isPermanent = status => status >= 400 && status < 500 && ![401, 403, 408, 409, 426, 429].includes(status);
  async function discardEntry(entry) {
    await removeEntry(entry);
    if (entry.type !== 'confirm') return;
    // Whatever builds on the confirmation goes with it: undo, part of a salary, transfer into the pot
    for (const later of [...queue]) {
      if (
        (later.type === 'undo' && later.pid === entry.pid) ||
        (later.type === 'put' && (later.tx.id === entry.pid || later.tx.of === entry.pid))
      )
        await removeEntry(later);
      else if (later.type === 'profile' && later.profile.potTx) {
        const before = new Set(((later.base && later.base.potTx) || []).map(movement => movement.id));
        later.profile.potTx = later.profile.potTx.filter(m => m.txId !== entry.pid || before.has(m.id));
        persistEntry(later);
      }
    }
  }
  /** If more profile changes arrived right behind during a failed attempt: make them one */
  async function coalesce(entry) {
    while (entry.type === 'profile' && queue[0] === entry && queue[1] && queue[1].type === 'profile') {
      entry.profile = queue[1].profile;
      await persistEntry(entry);
      await removeEntry(queue[1]);
    }
  }
  /** Sends the queue in order. Returns whether the server rejected a change for good; other errors are thrown */
  async function sendQueue() {
    let wasRejected = false;
    while (queue.length && !isStopped) {
      const entry = queue[0];
      if (isOutdated) {
        const error = new Error('api 426');
        error.status = 426;
        throw error;
      }
      entry.inFlight = true;
      try {
        await send(entry);
      } catch (error) {
        entry.inFlight = false;
        if (!isPermanent(error.status)) {
          await coalesce(entry);
          throw error;
        }
        await discardEntry(entry);
        wasRejected = true;
        continue;
      }
      isOffline = false;
      await persistSnapshot();
      await removeEntry(entry);
    }
    return wasRejected;
  }

  /* ----- Loading ----- */
  async function load() {
    const data = await Api.get('/state');
    if (isStopped) return;
    // Backend knows a newer profile version: this app is outdated, reload once
    if ((data.schema || 1) > SCHEMA && !sessionStorage.getItem('hb.reloaded')) {
      sessionStorage.setItem('hb.reloaded', '1');
      await updateApp();
      location.reload();
      return new Promise(() => {});
    }
    snapshot = { data, at: Date.now() };
    lastLoad = Date.now();
    isOffline = false;
    isFresh = true;
    isCleanUpDue = true;
    await persistSnapshot();
  }
  /** One round: send what is waiting, then load if asked for and due, then show the result */
  async function syncOnce(download, isForced) {
    if (!isActive || isStopped) return;
    const wasOffline = isOffline;
    try {
      const wasRejected = await sendQueue();
      if (wasRejected || (download && (isForced || wasOffline || Date.now() - lastLoad >= LOAD_PAUSE))) await load();
      if (!isOffline) {
        failures = 0;
        clearTimeout(retryTimer);
      }
      showData();
      if (wasRejected) toast('The server didn’t accept a change; you now see the actual data.');
    } catch (error) {
      handleSyncError(error);
    }
    updateNotice();
  }
  /** Rounds run one after the other. isForced loads even if the snapshot is still current */
  function syncNow({ download = true, isForced = false } = {}) {
    syncChain = syncChain.then(() => syncOnce(download, isForced)).catch(e => console.error('Sync', e && e.name));
    return syncChain;
  }
  /** Sends right after the current task, once for all changes made in it */
  function scheduleSync() {
    if (isSyncScheduled) return;
    isSyncScheduled = true;
    setTimeout(() => {
      isSyncScheduled = false;
      syncNow({ download: false });
    }, 0);
  }
  function handleSyncError(error) {
    showData();
    if (error.status === 401) {
      showLockScreen('Your sign-in has expired.', 'Sign in', () => Auth.login());
      return;
    }
    if (error.status === 403) {
      showLockScreen(
        'No Haushaltsbuch has been enabled for your account yet. Contact the operator.',
        'Sign out',
        signOut,
      );
      return;
    }
    if (error.status === 426) {
      handleOutdated();
      return;
    }
    const isNetworkError = error.network || error.status >= 500 || error.status === 408;
    if (isNetworkError) isOffline = true;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => syncNow(), RETRY_DELAYS[Math.min(failures++, RETRY_DELAYS.length - 1)] * 1000);
    if (!state && !wizard)
      showLockScreen(
        isNetworkError ? 'Your data can’t be loaded yet while you’re offline.' : 'The data couldn’t be loaded.',
        'Try again',
        () => {
          updateLockScreen('Loading your data …', 'One moment', null);
          syncNow({ isForced: true });
        },
      );
  }
  /** 426: the app is outdated. It fetches the new version and reloads; the queue stays. */
  async function handleOutdated() {
    if (isOutdated) return;
    isOutdated = true;
    toast('New app version, reloading');
    let lastReload = 0;
    try {
      lastReload = +sessionStorage.getItem('hb.426') || 0;
    } catch {
      /* private mode */
    }
    if (Date.now() - lastReload < 60000) return; // don’t reload in a loop
    try {
      sessionStorage.setItem('hb.426', String(Date.now()));
    } catch {
      /* private mode */
    }
    await Promise.all([updateApp(), new Promise(ok => setTimeout(ok, 1500))]);
    location.reload();
  }

  /* ----- Showing ----- */
  /** On start: draws the stored snapshot without waiting for the network. False if there is none */
  function showSaved() {
    const data = currentData();
    if (!data || !data.profile) return false;
    try {
      previousVisit = localStorage.getItem(visitKey());
    } catch {
      /* private mode */
    }
    withoutSaving(() => init(clone(data)));
    wasMigrated = !!migrationNote;
    setMigrationNote(false);
    shownProfile = clone(Store.profile());
    unlockUI();
    route();
    updateNotice();
    return true;
  }
  const showLater = () => {
    clearTimeout(showTimer);
    showTimer = setTimeout(showData, 400);
  };
  /** Draws the current data if it differs from what is on screen; waits while a sheet is open or someone types */
  function showData() {
    if (isStopped || wizard) return;
    const data = currentData();
    if (!data) return;
    if (!data.profile) {
      // a new person
      if (isFresh) {
        isCleanUpDue = false;
        unlockUI();
        startWizard(false);
      }
      return;
    }
    const applyData = () => (isFresh ? init(clone(data)) : withoutSaving(() => init(clone(data))));
    if (!state) {
      applyData();
      shownProfile = clone(Store.profile());
      unlockUI();
      route();
      if (isCleanUpDue) cleanUp();
      return;
    }
    const differs = (wasMigrated && isFresh) || fingerprint(preview(data)) !== fingerprint(currentView());
    if (!differs && !isCleanUpDue) {
      state.version = data.version || 0;
      return;
    }
    if (isBusy()) {
      showLater();
      return;
    }
    if (differs) {
      // “Since your last visit” should compare with the fresh snapshot, not the stored one
      if (isFresh && previousVisit !== undefined) {
        try {
          previousVisit === null
            ? localStorage.removeItem(visitKey())
            : localStorage.setItem(visitKey(), previousVisit);
          setLastVisit(null);
        } catch {
          /* private mode */
        }
        previousVisit = undefined;
      }
      const before = state;
      applyData();
      Object.keys(before).forEach(key => {
        if (!DATA_KEYS.has(key)) state[key] = before[key];
      });
      shownProfile = clone(Store.profile());
      if (state.route) render(state.route, true);
    } else state.version = data.version || 0;
    if (isCleanUpDue) cleanUp();
  }
  /** Tidying up that writes something: only with a freshly loaded snapshot */
  function cleanUp() {
    isCleanUpDue = false;
    wasMigrated = false;
    let changes = autoSavings() + cleanUpUpcoming();
    if (migrationNote) {
      Store.saveProfile();
      toast(migrationNote);
      setMigrationNote(false);
    }
    state.tx.forEach(t => {
      const alias = merchantAlias(t.n);
      if (alias) {
        t.n = alias;
        Store.putTx(t, t.d);
        changes++;
      }
    });
    if (changes && state.route) render(state.route, true);
    if (autoMessage) {
      const message = autoMessage;
      setAutoMessage('');
      setTimeout(() => toast(message), 500);
    }
    if (hasCleanedUp) return;
    hasCleanedUp = true;
    newsAfterUpdate();
    const lastClosed = Object.keys(state.actual)
      .filter(k => k < CUR)
      .sort()
      .pop();
    if (lastClosed && !state.reviews[lastClosed] && state.tx.some(t => monthKey(t.d) === lastClosed))
      makeReview(lastClosed);
  }
  function updateNotice() {
    const element = document.getElementById('network');
    if (!element) return;
    const text = offlineNotice();
    if (element.textContent !== text) element.textContent = text;
    element.hidden = !text;
  }

  /* ----- Accepting changes (for Store) ----- */
  function enqueue(entry) {
    if (!isActive || isStopped) return;
    appendEntry(clone(entry));
    updateNotice();
    scheduleSync();
  }
  function enqueueProfile() {
    if (!isActive || isStopped) return;
    // Consecutive profile changes collapse into one; what is currently in flight stays as it is
    const record = () => {
      const profile = clone(Store.profile());
      const last = queue[queue.length - 1];
      if (last && last.type === 'profile' && !last.inFlight) {
        last.profile = profile;
        persistEntry(last);
      } else appendEntry({ type: 'profile', base: shownProfile, profile });
      shownProfile = profile;
      return queue[queue.length - 1];
    };
    const entry = record();
    // If the caller changes something else in the same go, it belongs to it
    queueMicrotask(() => {
      if (queue[queue.length - 1] === entry && !entry.inFlight) record();
    });
    updateNotice();
    scheduleSync();
  }

  /** Nothing is sent, stored or drawn after this */
  function stop() {
    isStopped = true;
    clearTimeout(retryTimer);
    clearTimeout(showTimer);
  }

  return {
    openOutbox,
    showSaved,
    syncNow,
    enqueue,
    enqueueProfile,
    updateNotice,
    isActive: () => isActive && !isStopped,
    pendingCount: () => queue.length,
    isOffline: () => isOffline,
    snapshotTime: () => snapshot && snapshot.at,
    markOffline() {
      isOffline = true;
      updateNotice();
    },
    /** Network or app is back: don’t wait for the retry interval */
    reconnect() {
      failures = 0;
      return syncNow();
    },
    async forgetAll() {
      stop();
      await wipeDevice([]);
    },
    /** The server has deleted this person’s data (test person reset): snapshot and waiting changes are obsolete */
    async startOver() {
      stop();
      for (const key of await DeviceStore.keys())
        if (key === snapshotKey() || key.startsWith(`q:${person}:`)) await DeviceStore.del(key);
    },
  };
})();

/** The quiet note above the content: empty while all is well */
export function offlineNotice() {
  const loadedAt = appMode === 'live' && Sync.snapshotTime();
  if (!loadedAt || !Sync.isOffline()) return '';
  const loaded = new Date(loadedAt);
  const time = `${pad2(loaded.getHours())}:${pad2(loaded.getMinutes())}`;
  const month = MONTH_SHORT[loaded.getMonth()];
  const from = isoDate(loaded) === isoDate(new Date()) ? `from ${time}` : `from ${loaded.getDate()} ${month}, ${time}`;
  const n = Sync.pendingCount();
  return `Offline, snapshot ${from}${n ? `. ${n === 1 ? '1 change will be' : `${n} changes will be`} sent once you’re back online` : ''}`;
}
export async function signOut() {
  const n = Sync.pendingCount();
  if (
    n &&
    !confirm(
      `${n === 1 ? '1 change hasn’t been sent yet and will be' : `${n} changes haven’t been sent yet and will be`} lost if you sign out. Sign out anyway?`,
    )
  )
    return;
  await Sync.forgetAll();
  Auth.logout();
}
window.addEventListener('offline', () => Sync.markOffline());
