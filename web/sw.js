const CACHE_NAME = 'mk97-studio-v76';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles.css',
  './studio-layout.css',
  './design-system.css',
  './app.mjs',
  './audio-studio.mjs',
  './background-stream.mjs',
  './cricbuzz-hub.mjs',
  './keepalive-worker.mjs',
  './local-recorder.mjs',
  './moments.mjs',
  './notifications.mjs',
  './one-click-stream.mjs',
  './network-probe.mjs',
  './stabilizer.mjs',
  './thermal-guardian.mjs',
  './cricclubs-schedule.mjs',
  './scorecard-import.mjs',
  './match-accumulator.mjs',
  './match-visuals.mjs',
  './favorites.mjs',
  './league-analytics.mjs',
  './match-voice.mjs',
  './match-router.mjs',
  './stream-resilience.mjs',
  './assets/mk97.png',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.all(SHELL_ASSETS.map(asset => fetch(asset, { cache: 'no-cache' }).then(res => res.ok && cache.put(asset, res)).catch(() => {})))
    ).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (
    request.headers.has('authorization') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.endsWith('/health') ||
    url.pathname.endsWith('/ingest') ||
    url.pathname.endsWith('/youtube-callback.html')
  ) {
    return;
  }
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then(response => {
        const cc = response?.headers?.get('cache-control') || '';
        if (response && response.status === 200 && response.type === 'basic' && !/no-store/i.test(cc)) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request).then(cached => cached || caches.match('./index.html')))
  );
});
