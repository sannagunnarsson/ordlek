// Ordlek service worker. Hand-written, no build step.
// - App shell + static assets: cache-first (hashed filenames from Vite).
// - GET /api/today, /api/dictionary*, /api/me: network-first, fall back to the last copy so words work offline.
//   These hold only the user's own vocabulary progress — no passwords, tokens or other people's content.
// - Everything else under /api (auth, chat, matches, groups): network only, never cached.
// - On logout the page posts {type:'logout'} and all API caches are dropped.
const SHELL = 'ordlek-shell-v1';
const DATA = 'ordlek-data-v1';
let epoch = 0; // bumped on logout
const CACHEABLE_API = [/^\/api\/today(\?|$)/, /^\/api\/dictionary(\/|\?|$)/, /^\/api\/me$/, /^\/api\/meta$/];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icons/icon.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data?.type === 'logout') {
    epoch++;
    e.waitUntil(caches.delete(DATA));
  }
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (!CACHEABLE_API.some((r) => r.test(url.pathname + url.search))) return; // network only
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            const at = epoch;
            // don't write back a response that was in flight when the user logged out
            caches.open(DATA).then((c) => (at === epoch ? c.put(req, copy) : undefined));
          } else if (res.status === 401) {
            epoch++;
            caches.delete(DATA);
          }
          return res;
        })
        .catch(() => caches.open(DATA).then((c) => c.match(req)).then((hit) => hit || Response.json({ error: 'offline' }, { status: 503 }))),
    );
    return;
  }

  if (req.mode === 'navigate') {
    // SPA: always try the network for HTML, fall back to the cached shell.
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/illustrations/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/fonts/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy));
        }
        return res;
      })),
    );
  }
});

// --- Web Push -----------------------------------------------------------------------------------------------------------
// The server sends { title, body, url, id, tag }. `tag` is the event's key, so the same event never shows twice.
const appPath = (u) => { try { const x = new URL(u, location.origin); return x.origin === location.origin ? x.pathname + x.search : '/notifications'; } catch { return '/notifications'; } };

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data?.json() ?? {}; } catch { /* shown with the defaults below */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Ordlek', {
      body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', tag: d.tag || 'ordlek', data: { url: appPath(d.url || '/notifications'), id: d.id },
    }),
    // An open app updates its bell at once.
    self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'notification' }))),
  ]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url = '/today', id } = e.notification.data ?? {};
  e.waitUntil(Promise.all([
    id ? fetch('/api/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ ids: [id] }) }).catch(() => {}) : null,
    self.clients.matchAll({ type: 'window' }).then(async (cs) => {
      const c = cs.find((x) => x.visibilityState === 'visible') ?? cs[0];
      if (!c) return self.clients.openWindow(url);
      await c.focus().catch(() => {});
      return c.navigate(url).catch(() => self.clients.openWindow(url));
    }),
  ]));
});

// The browser replaced the subscription (rare): register the new one so the device keeps receiving.
self.addEventListener('pushsubscriptionchange', (e) => {
  const old = e.oldSubscription;
  e.waitUntil((async () => {
    const sub = e.newSubscription ?? (old && await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey }));
    if (!sub) return;
    const { endpoint, keys } = sub.toJSON();
    await fetch('/api/push/subscriptions', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ endpoint, keys }) });
  })().catch(() => {}));
});
