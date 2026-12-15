/* Diction - sw.js
 * Network-first for the app shell so updates apply as soon as you are online,
 * with a cached copy so the installed app still opens offline.
 * Phase 1 uses no CDN files, so only same-origin GET requests are handled.
 */
const CACHE = 'diction-shell-v1';
const SHELL = [
  './', './index.html', './manifest.json',
  './style.css', './shadowing.css', './teleprompter.css', './slice.css', './log.css',
  './app.js', './utils.js', './storage.js', './starterData.js', './speech.js', './recognizer.js', './matcher.js',
  './shadowing.js', './teleprompter.js', './slice.js', './log.js',
  './pwa-192x192.png', './pwa-512x512.png', './pwa-maskable-512x512.png', './apple-touch-icon.png', './icon.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    const cache = await caches.open(CACHE);
    // Files that do not exist yet (later build parts) are skipped, not fatal.
    await Promise.allSettled(SHELL.map(function (url) { return cache.add(new Request(url, { cache: 'reload' })); }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    const keys = await caches.keys();
    // Only touch OUR old caches. Other projects on the same github.io origin share Cache Storage.
    await Promise.all(keys.filter(function (k) { return k.indexOf('diction-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch Google / Firebase / CDN traffic

  event.respondWith((async function () {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
      if (fresh && fresh.ok) cache.put(req, fresh.clone());
      return fresh;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
