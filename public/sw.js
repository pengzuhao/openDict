const CACHE_NAME = 'opendict-pwa-v3';

const CORE_ASSETS = [
  './',
  './index.html',
  './theme-init.js',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
];

function resolveInScope(relativePath) {
  return new URL(relativePath, self.registration.scope).href;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS.map(resolveInScope)))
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

  // Never cache local Admin middleware or any /api/ endpoints or sw.js itself.
  if (url.pathname.includes('/api/') || url.pathname.endsWith('/sw.js')) return;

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
            .match(indexUrl)
            .then((cached) => cached || caches.match(resolveInScope('./'))),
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
      caches.match(request).then((cached) => {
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
