/*
 * Service worker för förarappen. Körlistan ska gå att öppna utan täckning:
 * sidan hämtas från nätet när det går och från cachen annars. Händelser och
 * foton köas av appen själv i IndexedDB, så API-anrop passerar orörda.
 */
const CACHE = 'slinga-forare-v1';
const SHELL = ['/forare'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Förarens sida: nätet först, cachen om nätet inte svarar.
  if (request.mode === 'navigate' && url.pathname.startsWith('/forare')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && !response.redirected) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put('/forare', copy));
          }
          return response;
        })
        .catch(() => caches.match('/forare').then((cached) => cached || Response.error())),
    );
    return;
  }

  // Byggda filer ändrar namn när innehållet ändras, så de kan tas från cachen direkt.
  if (url.pathname.startsWith('/_next/static/') || url.pathname === '/icon.svg' || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              void caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
