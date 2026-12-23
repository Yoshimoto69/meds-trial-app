/* Meds service worker: keeps a copy of the app files on the device so it opens offline.
   It only ever fetches the app's own files; the one call to an outside service (reading a photo) goes past it untouched. Change CACHE on every release so phones pick up the new files. */
var CACHE = 'meds-1.7.1';
var FILES = ['./', 'index.html', 'app.css', 'logic.js', 'app.js', 'ai/reader.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('meds-') === 0 && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (req.mode === 'navigate') return cache.match('index.html').then(function (page) { return page || fetch(req); });
      return fetch(req);
    });
  }));
});
