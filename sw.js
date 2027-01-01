const CACHE_PREFIX = "yama-pwa-";
const CACHE = "yama-pwa-v101";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./version.json",
  "./css/markdown.css?v=101",
  "./js/api.js?v=101",
  "./js/markdown.js?v=101",
  "./assets/logo-mark.png",
  "./assets/max-mark.svg",
  "./assets/max-mark.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      for (const url of ASSETS) {
        try { await cache.add(url); } catch (e) { /* one asset must not break install */ }
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      // Do not delete Cache Storage entries owned by other apps on this origin.
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        let fresh;
        try {
          /* навигацию берём из сети мимо HTTP-кэша: GitHub Pages держит HTML до 10 мин, iOS может дольше */
          fresh = await fetch(req.mode === "navigate" ? new Request(req.url, { cache: "no-store" }) : req);
        } catch (e) {
          fresh = await fetch(req);
        }
        if (fresh.ok && new URL(req.url).origin === self.location.origin) {
          cache.put(req, fresh.clone());
        }
        return fresh;
      } catch (e) {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === "navigate") {
          const shell = await cache.match("./index.html");
          if (shell) return shell;
        }
        throw e;
      }
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
