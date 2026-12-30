const CACHE_NAME = /* __INKFOLIO_CACHE_NAME__ */ 'inkfolio-static-v6';
const CORE_PRECACHE_URLS = [
  './',
  './app/',
  './manifest.webmanifest',
  './icon.svg',
  './icon.png',
  './icon-192.png',
  /* __INKFOLIO_PRECACHE_ASSETS__ */
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(CORE_PRECACHE_URLS.map((url) => cache.add(url))))
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;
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
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, clone))
              .catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const exact = await caches.match(req, { ignoreVary: true });
          if (exact) return exact;
          const noSearch = await caches.match(req, { ignoreSearch: true, ignoreVary: true });
          if (noSearch) return noSearch;
          const appFallback = await caches.match('./app/', { ignoreVary: true });
          if (appFallback) return appFallback;
          return (await caches.match('./', { ignoreVary: true })) || Response.error();
        })
    );
    return;
  }

  // Cache-first for hashed static assets (ignoreVary prevents Vary: Origin misses on module/crossorigin fetches)
  event.respondWith(
    caches.match(req, { ignoreVary: true }).then((cached) => {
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
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(req, clone))
            .catch(() => {});
        }
        return res;
      });
    })
  );
});
