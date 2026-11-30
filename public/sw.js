/* Pommys ERP – lets the app open without Internet (app files + product photos are kept; Data is kept inside the app). */
const SHELL = 'pommys-shell-v1', IMG = 'pommys-img-v1';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', '/manifest.json']).catch(() => undefined))); });
self.addEventListener('activate', e => { e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== SHELL && k !== IMG) await caches.delete(k); await self.clients.claim(); })()); });
const trim = async (name, max) => { const c = await caches.open(name); const ks = await c.keys(); for (let i = 0; i < ks.length - max; i++) await c.delete(ks[i]); };
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin) {
    // app files: network first (always the newest version), saved copy when offline
    e.respondWith(fetch(r).then(res => { if (res.ok) { const cp = res.clone(); caches.open(SHELL).then(c => c.put(r, cp)); } return res; })
      .catch(() => caches.match(r).then(m => m || (r.mode === 'navigate' ? caches.match('/') : undefined) || Response.error())));
  } else if (u.hostname.endsWith('supabase.co') && u.pathname.includes('/storage/v1/object/public/')) {
    // product photos: show the saved one at once, refresh quietly
    e.respondWith(caches.open(IMG).then(async c => { const m = await c.match(r); const net = fetch(r).then(res => { if (res.ok || res.type === 'opaque') { c.put(r, res.clone()); trim(IMG, 400); } return res; }).catch(() => m); return m || net; }));
  }
});
