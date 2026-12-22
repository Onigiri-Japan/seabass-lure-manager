const CACHE_NAME = "seabass-lure-mgr-v22";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css?v=22",
  "./app.js?v=22",
  "./js/constants.js?v=22",
  "./js/utils.js?v=22",
  "./js/backup.js?v=22",
  "./js/trip-stats.js?v=22",
  "./manifest.json",
  "./icon.svg",
  "./data/lure_catalog.json"
];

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
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
