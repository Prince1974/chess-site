/* ============================================================
   Masterchessis — Service Worker
   Offline-first pour le shell de l'application + cache des
   ressources statiques. Les navigations restent en réseau d'abord
   pour toujours servir la dernière version déployée.
   ============================================================ */
const VERSION = '20261213';
const CACHE = 'masterchessis-' + VERSION;

const PRECACHE = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/css/style.css',
  '/css/board.css',
  '/css/premium.css',
  '/css/app-extras.css',
  '/css/enhance.css',
  '/vendor/chess.min.js',
  '/data/puzzles.js',
  '/data/openings.js',
  '/data/lessons.js',
  '/data/quotes.js',
  '/data/countries.js',
  '/js/audio.js',
  '/js/storage.js',
  '/js/coach.js',
  '/js/engine.js',
  '/js/board.js',
  '/js/game.js',
  '/js/online.js',
  '/js/puzzles.js',
  '/js/learn.js',
  '/js/analyze.js',
  '/js/openings.js',
  '/js/review.js',
  '/js/auth.js',
  '/js/admin.js',
  '/js/social.js',
  '/js/tournaments.js',
  '/js/payments.js',
  '/js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(PRECACHE.map((url) => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Ne jamais intercepter l'API, les sockets ou les domaines tiers.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation : réseau d'abord, cache (shell SPA) en secours hors-ligne.
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('/index.html', { ignoreSearch: true }).then((cached) => cached || caches.match('/', { ignoreSearch: true })))
    );
    return;
  }

  // Ressources statiques : cache d'abord (en ignorant le ?v= du cache-busting),
  // puis revalidation en arrière-plan.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
