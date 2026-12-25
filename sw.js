/* Meds service worker: keeps a copy of the app files on the device so it opens offline.
   It only ever fetches the app's own files; the one call to an outside service (reading a photo) goes past it untouched. Change CACHE on every release so phones pick up the new files. */
var CACHE = 'meds-1.7.4';
var FILES = ['./', 'index.html', 'app.css', 'logic.js', 'app.js', 'ai/reader.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];

// This app's own files, as paths below the folder it is served from. Other apps can be served from folders
// under this one (entries/...): their pages, files and caches are theirs, and this worker leaves them alone.
var ROOT = new URL('./', self.location.href).pathname;
var OWN = FILES.map(function (f) { return f === './' ? '' : f; });

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return /^meds-\d/.test(k) && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  var req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(ROOT) !== 0 || OWN.indexOf(url.pathname.slice(ROOT.length)) < 0) return;
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (hit) { return hit || fetch(req); });
  }));
});
