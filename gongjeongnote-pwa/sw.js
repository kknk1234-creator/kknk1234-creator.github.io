/* 공정노트 PWA v2 — 서비스 워커 (오프라인 앱 셸 캐시 · 외부 요청 0건)
 * 캐시 전략: 앱 셸 파일은 캐시 우선(cache-first), 없으면 네트워크 → 캐시 저장.
 * 새 버전 배포 시 CACHE_NAME을 올리면 이전 캐시가 activate에서 삭제됩니다.
 * 모든 경로는 상대 경로(./) — GitHub Pages 서브패스(/gongjeongnote-pwa/)에서도 그대로 동작합니다. */
var CACHE_NAME = 'gongjeongnote-pwa-v2-2';
var APP_SHELL = [
  './',
  './index.html',
  './css/styles.css',
  './js/master-data.js',
  './js/calc.js',
  './js/store.js',
  './js/entitlement.js',
  './js/account.js',
  './js/backup.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 외부 요청은 가로채지 않음

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html').then(function (cached) {
        return cached || fetch(req).then(function (res) {
          return res;
        }).catch(function () {
          return caches.match('./index.html');
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (res && res.ok && url.origin === self.location.origin) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return cached;
      });
    })
  );
});
