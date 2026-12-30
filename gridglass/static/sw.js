// Offline shell: the app loads instantly and works as an installed app. Data (/api) always comes from the network.
const CACHE = 'gridglass-v48';
const SHELL = ['/', '/static/css/app.css', '/static/js/app.js', '/static/js/tools.js', '/static/js/theme.js', '/static/js/chart.js', '/static/js/preview.js', '/static/js/search.js', '/static/js/rate.js', '/static/js/native.js', '/static/js/local/text.js', '/static/js/local/sniff.js', '/static/js/local/csv.js', '/static/js/local/types.js', '/static/js/local/ingest.js', '/static/js/local/table.js', '/static/js/local/frame.js', '/static/js/local/edit.js', '/static/js/local/reshape.js', '/static/js/local/steps.js', '/static/js/local/engine.js', '/static/js/local/xlsx.js', '/static/js/local/shim.js', '/static/js/local/host.js', '/static/js/local/worker.js', '/static/js/local/xlsxread.js', '/static/js/local/health.js',
  '/static/icon.svg', '/static/manifest.webmanifest', '/static/fonts/manrope-latin-wght-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network first so updates show up immediately; fall back to the cached shell when offline.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match('/'))),
  );
});
