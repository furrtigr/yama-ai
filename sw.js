const CACHE_PREFIX = "yama-pwa-";
const CACHE = "yama-pwa-v134";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/markdown.css?v=134",
  "./js/api.js?v=134",
  "./js/markdown.js?v=134",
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
  const url = new URL(req.url);
  const path = url.pathname;
  /* sw.js и version.json — всегда мимо Cache Storage: проверка обновлений иначе видит кэш
     и может вечно «не находить» новую сборку (залипание на старой версии, напр. 1.8.0) */
  if (path.endsWith("/sw.js") || path.endsWith("/version.json")) return;
  /* чужие origin (API основного адреса с зеркала) и весь /api/ на любом адресе SW не
     перехватывает вообще: браузерный fetch надёжнее, чем fetch(req) внутри SW (из-за
     перехвата на зеркале ломалась загрузка лимитов, а на iOS перехват мог отдавать
     давно закэшированные ответы сервера) */
  if (url.origin !== self.location.origin || path.includes("/api/")) return;

  event.respondWith(
    (async () => {
      let fresh = null;
      try {
        /* навигацию берём из сети мимо HTTP-кэша: GitHub Pages держит HTML до 10 мин, iOS может дольше */
        fresh = await fetch(req.mode === "navigate" ? new Request(req.url, { cache: "no-store" }) : req);
      } catch (e) {
        try { fresh = await fetch(req); } catch (e2) { fresh = null; }
      }
      if (fresh) {
        if (fresh.ok && !path.includes("/api/")) {
          caches.open(CACHE).then(function (c) {
            var p = c.put(req, fresh.clone());
            /* навигационный ответ также кладем ключом ./index.html: офлайн-запасной вариант
               обязан быть свежайшей оболочкой, а не той, что прекэшилась при установке */
            if (req.mode === "navigate") p = p.then(function () { return c.put("./index.html", fresh.clone()); }).catch(function () {});
            return p;
          }).catch(function () {});
        }
        return fresh;
      }
      /* сеть недоступна: кэш — только запасной вариант, его сбой не должен ронять ответ */
      try {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === "navigate") {
          const shell = await cache.match("./index.html");
          if (shell) return shell;
        }
      } catch (e) { /* нет кэша — ниже честная ошибка сети */ }
      throw new Error("network unavailable");
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
