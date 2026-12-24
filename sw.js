const CACHE_NAME = "seabass-lure-mgr-v24";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css?v=24",
  "./app.js?v=24",
  "./js/constants.js?v=24",
  "./js/utils.js?v=24",
  "./js/backup.js?v=24",
  "./js/trip-stats.js?v=24",
  "./js/weather.js?v=24",
  "./js/tide.js?v=24",
  "./manifest.json",
  "./icon.svg",
  "./data/lure_catalog.json"
];

function fetchWithTimeout(request, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  // 外部API（Open-Meteo等）はSWキャッシュに乗せずアプリ側でタイムアウト制御
  if (url.origin !== self.location.origin) return;

  // Stale-While-Revalidate: 弱い電波でもキャッシュから即起動し、裏で更新
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetchWithTimeout(event.request, 3500)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    })
  );
});
