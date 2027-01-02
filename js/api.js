/* Адрес сервера Yama: на Cloudflare — свой же сайт. На GitHub Pages (зеркало) —
   основной pages.dev; если он недоступен из сети пользователя (DNS режет *.pages.dev),
   автопереключаемся на запасной Worker на *.workers.dev (тот же API, worker/index.js).
   Выбор запоминается (localStorage yamaApiBase) и перепроверяется на старте. */
(function () {
  "use strict";
  var PRIMARY = "https://yama-ai.pages.dev";
  var FALLBACK = "https://yama-api.yamatayga.workers.dev";
  var KEY = "yamaApiBase";
  var h = location.hostname;
  var own = /(^|\.)yama-ai\.pages\.dev$/.test(h) || h === "localhost" || h === "127.0.0.1";
  var offpages = /(^|\.)github\.io$/.test(h);
  function saved() { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
  function save(v) { try { localStorage.setItem(KEY, v); } catch (e) {} }
  var chosen = "";
  if (offpages) {
    var sv = saved();
    if (sv === FALLBACK || sv === PRIMARY) chosen = sv;
    /* проверка: сначала текущий адрес (если выбран запасной — сразу он),
       при недоступности основного — пробуем запасной и запоминаем рабочий. */
    (function probe() {
      var b = chosen || PRIMARY;
      var ctl = null;
      try { ctl = new AbortController(); setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 5000); } catch (e) {}
      fetch(b + "/health", { method: "GET", cache: "no-store", signal: ctl ? ctl.signal : undefined })
        .then(function (r) {
          if (!r.ok) throw 0;
          if (b === FALLBACK && chosen !== FALLBACK) { chosen = FALLBACK; save(FALLBACK); }
          if (b === PRIMARY) save(PRIMARY);
        })
        .catch(function () {
          if (b === FALLBACK) return;
          var c2 = null;
          try { c2 = new AbortController(); setTimeout(function () { try { c2.abort(); } catch (e) {} }, 6000); } catch (e) {}
          fetch(FALLBACK + "/health", { method: "GET", cache: "no-store", signal: c2 ? c2.signal : undefined })
            .then(function (r) { if (r.ok) { chosen = FALLBACK; save(FALLBACK); } })
            .catch(function () {});
        });
    })();
  }
  /* прогрев соединения на старте: лёгкий /health к выбранному адресу —
     TLS и соединение готовы к первому содержательному запросу (чат/лимиты) */
  function warm() {
    try {
      var b = own ? "" : (offpages ? (chosen || PRIMARY) : PRIMARY);
      fetch(b + "/health", { method: "GET", cache: "no-store", keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  warm();
  window.YamaApi = {
    url: function (path) {
      if (own) return path;
      if (offpages) return (chosen || PRIMARY) + path;
      return PRIMARY + path;
    },
    base: function () { return own ? "" : (offpages ? (chosen || PRIMARY) : PRIMARY); },
    warm: warm,
    isOwn: own,
  };
})();
