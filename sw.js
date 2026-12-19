// Service Worker: Die App funktioniert auch offline (z. B. im Keller beim Müll 🗑️).
// Strategie: erst Netz (immer aktuell), bei Funkloch aus dem Cache.

const CACHE = 'wg-putzplan-v3';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js',
  'js/config.js',
  'js/dates.js',
  'js/edit.js',
  'js/format.js',
  'js/ics.js',
  'js/native.js',
  'js/plan.js',
  'js/schedule.js',
  'js/sheets.js',
  'js/store.js',
  'js/ui.js',
  'assets/hero.svg',
  'assets/icon.svg',
  'assets/icon-192.png',
  'assets/fonts/bebas-neue-latin-400-normal.woff2',
  'assets/fonts/dm-sans-latin-400-normal.woff2',
  'assets/fonts/dm-sans-latin-500-normal.woff2',
  'assets/fonts/dm-sans-latin-700-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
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
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/ics/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))),
  );
});
