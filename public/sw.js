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

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('/today'))));
});
