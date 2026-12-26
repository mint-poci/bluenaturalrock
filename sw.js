const CACHE_NAME = "terita-shell-v20";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./dashboard.html",
  "./desktop.html",
  "./import-mymaps.html",
  "./luar-kota.html",
  "./kelola-luar-kota.html",
  "./manifest.json",
  "./css/shared.css",
  "./css/style.css",
  "./css/desktop.css",
  "./css/luar-kota.css",
  "./css/import-mymaps.css",
  "./js/firebase-config.js",
  "./js/core.js",
  "./js/territory-coords.js",
  "./js/ui.js",
  "./js/app.js",
  "./js/desktop.js",
  "./js/navbar.js",
  "./js/luar-kota-core.js",
  "./js/luar-kota-bagian-core.js",
  "./js/luar-kota-data.js",
  "./js/luar-kota-view.js",
  "./js/luar-kota-kelola-bagian.js",
  "./js/kelola-luar-kota-view.js",
  "./js/import-mymaps.js",
  "./js/s13-export.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(
        SHELL_ASSETS.map((url) => new Request(url, { cache: "no-cache" }))
      ))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function fetchFresh(req) {
  try {
    // no-cache = revalidasi ke server (304 bila tidak berubah), jadi tidak pernah
    // menyajikan file lama dari HTTP cache browser setelah deploy baru.
    return fetch(req, { cache: "no-cache" });
  } catch {
    return fetch(req);
  }
}

// Network-first untuk HTML & data; cache fallback agar shell tetap terbuka saat offline
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetchFresh(req)
      .then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
