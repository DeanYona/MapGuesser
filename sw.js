// Service worker: makes the app installable and usable with a flaky connection.
//
// Same-origin code is network-first, so a reload always picks up new code and
// still works offline. Map tiles and the MapLibre bundle are cache-first, which
// is what makes replaying an area you have already studied fast and offline-able.

const VERSION = 'v1';
const SHELL = `mapguesser-shell-${VERSION}`;
const ASSETS = `mapguesser-assets-${VERSION}`;
const TILES = `mapguesser-tiles-${VERSION}`;
const TILE_LIMIT = 600;

const SHELL_FILES = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './js/main.js', './js/mapview.js', './js/basemap.js', './js/game.js',
  './js/levels.js', './js/overpass.js', './js/geocode.js', './js/store.js', './js/util.js',
  './vendor/maplibre-gl.js', './vendor/maplibre-gl.css',
  './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL)
      .then(c => c.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),      // a missing file must not block install
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, ASSETS, TILES]);
    for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Live data: never served from cache, it would be a stale board.
  if (url.pathname.includes('/api/interpreter') || url.hostname.includes('nominatim')) return;

  if (url.hostname.includes('openfreemap.org')) {
    event.respondWith(cacheFirst(request, TILES, TILE_LIMIT));
  } else if (url.origin === self.location.origin && url.pathname.includes('/vendor/')) {
    event.respondWith(cacheFirst(request, ASSETS));
  } else if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request, SHELL));
  }
});

async function cacheFirst(request, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    cache.put(request, res.clone());
    if (limit) trim(cache, limit);
  }
  return res;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request) ?? await cache.match('./index.html');
    if (hit) return hit;
    throw err;
  }
}

/** Keep a cache from growing without bound; oldest entries go first. */
async function trim(cache, limit) {
  const keys = await cache.keys();
  if (keys.length <= limit) return;
  for (const key of keys.slice(0, keys.length - limit)) await cache.delete(key);
}
