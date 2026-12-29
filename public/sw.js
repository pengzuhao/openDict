const CACHE_NAME = 'opendict-pwa-v7';

const CORE_ASSETS = [
  './',
  './index.html',
  './theme-init.js',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
];

const PRECACHE_BUILD_ASSETS = /*__PRECACHE_BUILD_ASSETS__*/ [];

function resolveInScope(relativePath) {
  return new URL(relativePath, self.registration.scope).href;
}

self.addEventListener('install', (event) => {
  const assetsToCache = Array.from(new Set([...CORE_ASSETS, ...PRECACHE_BUILD_ASSETS]));
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          assetsToCache.map(async (assetPath) => {
            const url = resolveInScope(assetPath);
            let parsedUrl;
            try {
              parsedUrl = new URL(url);
            } catch {
              return;
            }
            if (
              parsedUrl.pathname.includes('/api/') ||
              parsedUrl.pathname.includes('/data/packs/') ||
              parsedUrl.pathname.endsWith('/sw.js')
            ) {
              return;
            }
            const isSameOrigin = parsedUrl.origin === self.location.origin;
            let response;
            if (isSameOrigin) {
              try {
                response = await fetch(
                  new Request(url, { mode: 'cors', credentials: 'same-origin' }),
                );
              } catch {
                response = await fetch(url);
              }
            } else {
              response = await fetch(url);
            }
            if (response && response.ok) {
              await cache.put(url, response);
            }
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Only intercept same-origin requests; external APIs (OpenAI/Gemini/GitHub/Youdao/Wiktionary) bypass SW completely.
  if (url.origin !== self.location.origin) return;

  // Never cache local Admin middleware, any /api/ endpoints, sw.js itself, or vocab pack shards (IndexedDB is the single offline store).
  if (
    url.pathname.includes('/api/') ||
    url.pathname.includes('/data/packs/') ||
    url.pathname.endsWith('/sw.js')
  ) {
    return;
  }

  const scopeUrl = new URL(self.registration.scope);
  const scopePath = scopeUrl.pathname.endsWith('/')
    ? scopeUrl.pathname
    : `${scopeUrl.pathname}/`;

  // Navigation requests: Network-First with cached index.html offline fallback.
  if (request.mode === 'navigate') {
    const indexUrl = resolveInScope('./index.html');
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(indexUrl, copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches
            .match(indexUrl, { ignoreVary: true })
            .then(
              (cached) =>
                cached || caches.match(resolveInScope('./'), { ignoreVary: true }),
            ),
        ),
    );
    return;
  }

  // Hashed Vite bundles (./assets/*) and app icons/manifest: Cache-First with miss fetch & cache.
  const isHashedAsset = url.pathname.startsWith(`${scopePath}assets/`);
  const isStaticPwaFile =
    url.pathname.startsWith(`${scopePath}icons/`) ||
    url.pathname === `${scopePath}manifest.webmanifest` ||
    url.pathname === `${scopePath}theme-init.js`;

  if (isHashedAsset || isStaticPwaFile) {
    event.respondWith(
      caches
        .match(request, { ignoreVary: true })
        .then((cached) => cached || caches.match(request.url, { ignoreVary: true }))
        .then((cached) => {
          if (cached) return cached;
          return fetch(request).then((response) => {
            if (response && response.ok && response.type === 'basic') {
              const copy = response.clone();
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, copy))
                .catch(() => {});
            }
            return response;
          });
        }),
    );
  }
});
