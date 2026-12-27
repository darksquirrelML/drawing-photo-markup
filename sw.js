// Drawing Photo Markup - offline helper
// Keeps the app itself and the photos you have seen on the phone, so the app
// can open and work with no signal. Database calls are never touched here.
const SHELL_CACHE = 'markup-shell-v1';
const PHOTO_CACHE = 'markup-photos-v1';
const LIB_CACHE = 'markup-libs-v1';
const LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js'
];
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net'];

function indexUrl() { return new URL('./index.html', self.registration.scope).href; }

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    const base = self.registration.scope;
    for (const f of ['./index.html', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './favicon-32.png']) {
      try { await shell.add(new URL(f, base).href); } catch (e) {}
    }
    const libs = await caches.open(LIB_CACHE);
    for (const u of LIBS) {
      try { const r = await fetch(u, { mode: 'cors' }); if (r.ok) await libs.put(u, r); } catch (e) {}
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, PHOTO_CACHE, LIB_CACHE];
    for (const k of await caches.keys()) if (!keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

// the page: try the internet for a few seconds (so updates arrive), otherwise use the phone's copy
async function networkFirstPage(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), 4000))
    ]);
    if (res && res.ok) cache.put(indexUrl(), res.clone());
    return res;
  } catch (e) {
    const hit = (await cache.match(indexUrl())) || (await cache.match(req, { ignoreSearch: true }));
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    // ask in "cors" mode so the saved copy is a normal (not opaque) response
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res && res.ok) cache.put(req.url, res.clone());
    return res;
  } catch (e) {
    return fetch(req);
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname.endsWith('.supabase.co')) {
    // only photos / drawings (public storage files) are kept; database, login and live updates are left alone
    if (url.pathname.startsWith('/storage/v1/object/public/')) event.respondWith(cacheFirst(req, PHOTO_CACHE));
    return;
  }
  if (url.origin === self.location.origin) {
    const isPage = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    event.respondWith(isPage ? networkFirstPage(req) : staleWhileRevalidate(req));
    return;
  }
  if (LIB_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(req, LIB_CACHE));
  }
});
