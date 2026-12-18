const CACHE_NAME = 'inkfolio-static-v5';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(['./', './app/', './manifest.webmanifest', './icon.svg', './icon.png'])
      )
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  const isHtml =
    req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html');

  // Network-first for HTML documents so app updates apply immediately
  if (isHtml) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const cacheControl = (res.headers.get('cache-control') || '').toLowerCase();
          if (
            res &&
            res.status === 200 &&
            res.type === 'basic' &&
            !cacheControl.includes('no-store')
          ) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first for hashed static assets
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        const cacheControl = (res.headers.get('cache-control') || '').toLowerCase();
        if (
          res &&
          res.status === 200 &&
          res.type === 'basic' &&
          !cacheControl.includes('no-store')
        ) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      });
    })
  );
});
