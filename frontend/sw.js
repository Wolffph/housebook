/**
 * App files: immediately from the cache, then checked as a whole in the background. A new version goes into a new
 * cache and only applies once all files are in it (marked by COMPLETE_MARK). So a mix of old and new never stays.
 * API calls (other domain), config.json, demo.json and changelog.md never go through the cache.
 */
/** Prefix of the cache names; each version of the files gets a cache of its own, named prefix.timestamp */
const PREFIX = 'hb-v16';
const COMPLETE_MARK = './__complete';
/** The files of the app (a test compares the list with the files on disk) */
const SHELL = [
  './',
  'index.html',
  'app.css',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-180.png',
  'icons/icon.svg',
  'icons/icon-small.svg',
  'fonts/geist.woff2',
  'js/core/dates.js',
  'js/core/migrations.js',
  'js/core/numbers.js',
  'js/core/state.js',
  'js/core/stored.js',
  'js/core/text.js',
  'js/core/version.js',
  'js/core/visits.js',
  'js/events.js',
  'js/main.js',
  'js/model/anomalies.js',
  'js/model/forecast.js',
  'js/model/init.js',
  'js/model/items.js',
  'js/model/loans.js',
  'js/model/matching.js',
  'js/model/pending.js',
  'js/model/potentials.js',
  'js/model/pots.js',
  'js/model/timeline.js',
  'js/model/upcoming.js',
  'js/pages/account.js',
  'js/pages/cash-flow.js',
  'js/pages/category.js',
  'js/pages/month.js',
  'js/pages/review.js',
  'js/pages/search.js',
  'js/pages/settings.js',
  'js/pages/setup.js',
  'js/pages/tasks.js',
  'js/pages/wealth.js',
  'js/pages/year.js',
  'js/router.js',
  'js/sheets/about.js',
  'js/sheets/afford.js',
  'js/sheets/bank-link.js',
  'js/sheets/categories.js',
  'js/sheets/confirm.js',
  'js/sheets/contracts.js',
  'js/sheets/expected.js',
  'js/sheets/export.js',
  'js/sheets/fixed-costs.js',
  'js/sheets/forecast.js',
  'js/sheets/insights.js',
  'js/sheets/loans.js',
  'js/sheets/merchants.js',
  'js/sheets/month-plan.js',
  'js/sheets/notifications.js',
  'js/sheets/plan.js',
  'js/sheets/pots.js',
  'js/sheets/reserve.js',
  'js/sheets/shift-budget.js',
  'js/sheets/sorting.js',
  'js/sheets/splitting.js',
  'js/sheets/test-person.js',
  'js/sheets/transactions.js',
  'js/sheets/trips.js',
  'js/sheets/unassigned.js',
  'js/sheets/upcoming.js',
  'js/sync/api.js',
  'js/sync/app-lock.js',
  'js/sync/auth.js',
  'js/sync/device-store.js',
  'js/sync/lifecycle.js',
  'js/sync/merge.js',
  'js/sync/store.js',
  'js/sync/sync.js',
  'js/ui/actions.js',
  'js/ui/charts.js',
  'js/ui/components.js',
  'js/ui/dom.js',
  'js/ui/icons.js',
  'js/ui/lock-screen.js',
  'js/ui/sheet.js',
  'js/ui/toast.js',
  'js/ui/undo.js',
];
const PATHS = new Set(SHELL.map(u => new URL(u, self.registration.scope).pathname));

/** Fetches a file past the HTTP cache; throws unless it is really that file */
const fetchFile = async url => {
  const r = await fetch(url, { cache: 'no-cache' });
  // Error, redirect or a Wi-Fi login page instead of a file: take nothing
  if (!r.ok || r.redirected || (/\.(js|css)$/.test(url) && (r.headers.get('content-type') || '').includes('text/html')))
    throw new Error('incomplete');
  return r;
};
/** Finished versions, newest first */
async function releases() {
  const out = [];
  for (const k of (await caches.keys())
    .filter(name => name.startsWith(`${PREFIX}.`))
    .sort()
    .reverse())
    if (await (await caches.open(k)).match(COMPLETE_MARK)) out.push(k);
  return out;
}
/** Puts the files into a new cache; the mark comes last */
async function writeCache(responses) {
  const name = `${PREFIX}.${Date.now()}`,
    c = await caches.open(name);
  await Promise.all(SHELL.map((u, i) => c.put(u, responses[i])));
  await c.put(COMPLETE_MARK, new Response('ok'));
  return name;
}
/**
 * Remove old caches. What stays are the newest and the previous version (an open page may still load from it) and
 * one that is just being written (no mark yet, but newer).
 */
async function cleanUp() {
  const complete = await releases();
  const isOld = k =>
    !k.startsWith(`${PREFIX}.`) || (complete.length && k < complete[0] && !complete.slice(0, 2).includes(k));
  await Promise.all((await caches.keys()).filter(isOld).map(k => caches.delete(k)));
}
async function isSameContent(cached, fetched) {
  const [a, b] = (await Promise.all([cached.arrayBuffer(), fetched.clone().arrayBuffer()])).map(
    buffer => new Uint8Array(buffer),
  );
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}
let running = null;
/** Compares all files with the newest version; if any differs, caches the new version and tells the pages */
function checkForUpdate() {
  if (!running)
    running = (async () => {
      const [newest] = await releases();
      const cache = newest && (await caches.open(newest));
      const fetched = await Promise.all(SHELL.map(fetchFile));
      const unchanged = await Promise.all(
        SHELL.map(async (url, i) => {
          const cached = cache && (await cache.match(url, { ignoreVary: true }));
          return !!cached && isSameContent(cached, fetched[i]);
        }),
      );
      if (!unchanged.includes(false)) return;
      await writeCache(fetched);
      await cleanUp();
      (await self.clients.matchAll({ type: 'window' })).forEach(c => c.postMessage({ type: 'fresh' }));
    })()
      .catch(() => {
        /* offline or incomplete: next time */
      })
      .finally(() => {
        running = null;
      });
  return running;
}

self.addEventListener('install', e => {
  e.waitUntil(
    Promise.all(SHELL.map(fetchFile))
      .then(writeCache)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(cleanUp().then(() => self.clients.claim()));
});

self.addEventListener('message', e => {
  if ((e.data || {}).type !== 'verify') return;
  e.waitUntil(checkForUpdate().then(() => e.ports[0] && e.ports[0].postMessage('verified')));
});

/** Cache name per page (client id): a page stays with the version it was loaded with */
const pageVersions = new Map();
async function fromCache(e, file) {
  // A page load always takes the newest (clientId names the old page there)
  const complete = await releases();
  const isPageLoad = e.request.mode === 'navigate';
  const own = isPageLoad ? null : pageVersions.get(e.clientId);
  const name = complete.includes(own) ? own : complete[0];
  if (isPageLoad && name) pageVersions.set(e.resultingClientId, name);
  const cached = name && (await (await caches.open(name)).match(file, { ignoreSearch: true, ignoreVary: true }));
  return cached || fetch(e.request);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const start = new URL('./', self.registration.scope).pathname;
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (!PATHS.has(url.pathname)) return;
  const file = url.pathname === start ? 'index.html' : url.pathname;
  e.respondWith(fromCache(e, file));
  // The page reports itself after loading; if it doesn’t get that far (broken version), this checks
  if (e.request.mode === 'navigate') e.waitUntil(new Promise(ok => setTimeout(ok, 8000)).then(checkForUpdate));
});

/** Push notifications from the backend: title and text without amounts; a tap opens the app at the right place */
self.addEventListener('push', e => {
  let d;
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'Haushaltsbuch', {
      body: d.body || '',
      tag: d.tag || 'hb',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      data: { url: d.url || './' },
    }),
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const w = list.find(c => c.url.startsWith(self.registration.scope));
      // Bring the open app to the front and tell it: navigate() to the same address with a # part would not
      // reload anything
      if (w)
        return w
          .focus()
          .catch(() => w)
          .then(() => w.postMessage({ type: 'push', url }));
      return self.clients.openWindow(url);
    }),
  );
});
