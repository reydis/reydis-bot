// Service worker mínimo: guarda la pantalla de la app para que abra rápido y funcione si se cae la conexión. Los datos siempre vienen del servidor.
const CACHE = 'reydis-app2-v1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/app2', '/app2-assets/icon-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/')) return; // los resultados nunca se guardan: siempre frescos
  if (e.request.mode === 'navigate' || u.pathname === '/app2') {
    e.respondWith(fetch(e.request).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put('/app2', cp)); return r; }).catch(() => caches.match('/app2')));
  }
});
