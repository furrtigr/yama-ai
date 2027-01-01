// Поисковые движки: Bing → DuckDuckGo → Brave. Возвращают [{title, url, snippet}].
import { UA, withTimeout } from "./providers.js";

export function stripTags(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { try { return String.fromCharCode(parseInt(n, 10)); } catch (e) { return " "; } })
    .replace(/\s+/g, " ").trim();
}
function bingCleanUrl(href) {
  // Bing редирект ck/a: в параметре u=a1<base64url> часто лежит настоящий URL
  try {
    const m = String(href).match(/[?&]u=a1([A-Za-z0-9\-_]+)/);
    if (m) {
      let b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      const decoded = atob(b64);
      if (decoded.indexOf("http") === 0) return decoded;
    }
  } catch (e) { /* оставляем как есть */ }
  return href;
}
function parseBing(html) {
  const out = [];
  const chunks = String(html).split(/<li class="b_algo"/).slice(1);
  for (let ci = 0; ci < chunks.length && out.length < 8; ci++) {
    const ch = chunks[ci];
    const m = ch.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!m) continue;
    const title = stripTags(m[2]);
    const url = bingCleanUrl(m[1].replace(/&amp;/g, "&"));
    const after = ch.slice(ch.indexOf("</h2>") + 5);
    const pm = after.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = pm ? stripTags(pm[1]).slice(0, 380) : "";
    if (title && url) out.push({ title: title, url: url, snippet: snippet });
  }
  return out;
}
function ddgCleanUrl(href) {
  try {
    const u = new URL(href, "https://duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    if (uddg) return decodeURIComponent(uddg);
  } catch (e) { /* как есть */ }
  return href;
}
function parseDDGLite(html) {
  const links = [], snips = [];
  let m;
  const re = /<a[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>|<a[^>]*class='result-link'[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = re.exec(html)) && links.length < 8) links.push({ url: ddgCleanUrl(m[1] || m[3]), title: stripTags(m[2] || m[4]) });
  const sre = /class='result-snippet'[^>]*>([\s\S]*?)<\/td>/gi;
  while ((m = sre.exec(html))) snips.push(stripTags(m[1]).slice(0, 380));
  const out = [];
  links.forEach(function (l, i) { if (l.title && l.url) out.push({ title: l.title, url: l.url, snippet: snips[i] || "" }); });
  return out;
}
function parseDDGHtml(html) {
  const links = [], snips = [];
  let m;
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = re.exec(html)) && links.length < 8) links.push({ url: ddgCleanUrl(m[1]), title: stripTags(m[2]) });
  const sre = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = sre.exec(html))) snips.push(stripTags(m[1]).slice(0, 380));
  const out = [];
  links.forEach(function (l, i) { if (l.title && l.url) out.push({ title: l.title, url: l.url, snippet: snips[i] || "" }); });
  return out;
}
function parseBrave(html) {
  const links = [], snips = [];
  let m;
  const re = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*class="[^"]*result-header[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = re.exec(html)) && links.length < 8) links.push({ url: m[1], title: stripTags(m[2]) });
  const sre = /<div class="snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  while ((m = sre.exec(html))) snips.push(stripTags(m[1]).slice(0, 380));
  const out = [];
  links.forEach(function (l, i) { if (l.title && l.url) out.push({ title: l.title, url: l.url, snippet: snips[i] || "" }); });
  return out;
}

// Основы значимых слов запроса: по ним проверяем, что выдача вообще о том, что спросили.
export function stems(query) {
  return (String(query).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(function (w) { return !/^(как|кто|что|где|или|для|сейчас|сегодня|цена|the|and|for|who|what|current|latest|news|новости|последние|202\d)$/.test(w); })
    .map(function (w) { return w.length > 5 ? w.slice(0, Math.max(4, w.length - 3)) : w.length > 4 ? w.slice(0, 4) : w; });
}
function relevant(results, query) {
  const list = stems(query);
  if (!list.length) return results;
  const need = list.length <= 2 ? list.length : Math.ceil(list.length * 0.6);
  return results.filter(function (r) {
    const low = (r.title + " " + r.snippet).toLowerCase();
    return list.filter(function (w) { return low.indexOf(w) >= 0; }).length >= need;
  });
}

async function wikipedia(query) {
  const lang = /[а-яё]/i.test(query) ? "ru" : "en";
  const t = withTimeout(5000);
  try {
    const r = await fetch("https://" + lang + ".wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=3&srsearch=" + encodeURIComponent(query), {
      headers: { "User-Agent": "YamaAI/1.8 (https://yama-ai.pages.dev)" }, signal: t.signal,
    });
    const d = r.ok ? await r.json() : null;
    return ((d && d.query && d.query.search) || []).map(function (x) {
      return { title: x.title + " — Wikipedia", url: "https://" + lang + ".wikipedia.org/wiki/" + encodeURIComponent(x.title.replace(/ /g, "_")), snippet: stripTags(x.snippet) };
    });
  } catch (e) { return []; } finally { t.done(); }
}

function enginesFor(query) {
  const q = encodeURIComponent(String(query).slice(0, 200));
  const ru = /[а-яё]/i.test(query);
  return [
    { url: "https://www.bing.com/search?q=" + q + (ru ? "&setlang=ru" : "&setlang=en&cc=us"), parse: parseBing },
    { url: "https://lite.duckduckgo.com/lite/?q=" + q, parse: parseDDGLite },
    { url: "https://html.duckduckgo.com/html/?q=" + q, parse: parseDDGHtml },
    { url: "https://search.brave.com/search?q=" + q, parse: parseBrave },
  ];
}
async function fetchEngine(engine, query) {
  const t = withTimeout(4500);
  try {
    const ru = /[а-яё]/i.test(query);
    const r = await fetch(engine.url, { headers: { "User-Agent": UA, "Accept-Language": ru ? "ru,en;q=0.8" : "en" }, signal: t.signal });
    return r.ok ? engine.parse(await r.text()) : [];
  } catch (e) { return []; } finally { t.done(); }
}
async function engineSearch(query) {
  for (const engine of enginesFor(query)) {
    const results = relevant(await fetchEngine(engine, query), query).slice(0, 5);
    if (results.length) return results;
  }
  return [];
}

// Канонический ключ URL для дедупликации: без www/схемы/якорей/трекинговых параметров.
export function canonicalKey(u) {
  try {
    const x = new URL(u);
    const host = x.hostname.toLowerCase().replace(/^www\./, "");
    const bad = /^(utm_|fbclid|gclid|yclid|mc_cid|mc_eid|igshid|ref|si)$/i;
    const params = [];
    x.searchParams.forEach(function (v, k) { if (!bad.test(k)) params.push(k + "=" + v); });
    params.sort();
    const path = x.pathname.replace(/\/+$/, "") || "/";
    return host + path + (params.length ? "?" + params.join("&") : "");
  } catch (e) { return String(u || ""); }
}

// Параллельный поиск по всем движкам + Википедии со слиянием в единый рейтинг (RRF):
// recall заметно шире последовательной цепочки, дубли схлопываются по каноническому URL.
export async function searchWebAll(query) {
  const jobs = enginesFor(query).map(function (e) { return fetchEngine(e, query); });
  jobs.push(wikipedia(query));
  const lists = await Promise.all(jobs);
  const fused = {}, order = [];
  lists.forEach(function (list) {
    const rel = relevant(list, query);
    const use = (rel.length ? rel : list).slice(0, 8);
    use.forEach(function (r, rank) {
      if (!r.title || !/^https?:\/\//.test(r.url || "")) return;
      const key = canonicalKey(r.url);
      if (!fused[key]) { fused[key] = { title: r.title, url: r.url, snippet: r.snippet || "", score: 0 }; order.push(key); }
      fused[key].score += 1 / (60 + rank + 1);
      if ((r.snippet || "").length > fused[key].snippet.length) fused[key].snippet = r.snippet;
      if (!fused[key].title && r.title) fused[key].title = r.title;
    });
  });
  return order.map(function (k) { return fused[k]; }).sort(function (x, y) { return y.score - x.score; }).slice(0, 12);
}

export async function searchWeb(query) {
  const [main, wiki] = await Promise.all([engineSearch(query), wikipedia(query)]);
  const good = relevant(wiki, query).slice(0, 2);
  return main.slice(0, 2).concat(good, main.slice(2));
}

/* ---------- поиск изображений: Bing Images + Openverse (без safe-search: фильтры не форсируем) ---------- */
async function bingImages(query) {
  const t = withTimeout(6000);
  try {
    const ru = /[а-яё]/i.test(query);
    const r = await fetch("https://www.bing.com/images/search?q=" + encodeURIComponent(query) + (ru ? "&setlang=ru" : "&setlang=en&cc=us"),
      { headers: { "User-Agent": UA, "Accept-Language": ru ? "ru,en;q=0.8" : "en" }, signal: t.signal });
    if (!r.ok) return [];
    let t2 = await r.text();
    t2 = t2.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'");
    const out = [], re = /class="iusc"[^>]*\bm="(\{[^"]+\})"/g;
    let m;
    while ((m = re.exec(t2)) && out.length < 10) {
      try {
        const j = JSON.parse(m[1]);
        if (j.murl && j.purl) out.push({ title: j.t || "", url: j.purl, image: j.murl, thumb: j.turl || j.murl });
      } catch (e) { /* битый элемент выдачи */ }
    }
    return out;
  } catch (e) { return []; } finally { t.done(); }
}
async function openverseImages(query) {
  const t = withTimeout(6000);
  try {
    const r = await fetch("https://api.openverse.org/v1/images/?q=" + encodeURIComponent(query) + "&page_size=8&fields=title,url,foreign_landing_url,thumbnail",
      { headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8" }, signal: t.signal });
    if (!r.ok) return [];
    const j = await r.json();
    return ((j && j.results) || []).map(function (x) {
      return { title: x.title || "", url: x.foreign_landing_url || x.url || "", image: x.url || "", thumb: x.thumbnail || x.url || "" };
    }).filter(function (x) { return x.image; });
  } catch (e) { return []; } finally { t.done(); }
}
export async function searchImages(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  function merge(lists) {
    const merged = [], seen = new Set();
    let maxLen = 0;
    lists.forEach(function (l) { if (l.length > maxLen) maxLen = l.length; });
    for (let i = 0; i < maxLen; i++) lists.forEach(function (l) {
      const im = l[i];
      if (im && im.image && !seen.has(im.image)) { seen.add(im.image); merged.push(im); }
    });
    return merged;
  }
  let merged = merge(await Promise.all([bingImages(q), openverseImages(q)]));
  if (!merged.length) {
    // длинное описание фото часто слишком узкое для поисковых движков — повторяем всё короче и короче
    const ws = q.split(/[\s,;:]+/).filter(function (w) {
      return w.length > 3 && !/^(изображ|картин|фото|фотограф|видна|видно|показ|снят|крупн|планом|вечером|днём|днем|ночью|вид|сверху|стороны|крупным)/i.test(w);
    });
    const cands = [ws.slice(0, 4).join(" "), ws.slice(0, 3).join(" "), ws.slice(0, 2).join(" "), ws.slice(-3).join(" ")];
    for (const cand of cands) {
      if (!cand || cand === q) continue;
      merged = merge(await Promise.all([bingImages(cand), openverseImages(cand)]));
      if (merged.length) break;
    }
  }
  const words = stems(q);
  if (words.length && merged.length > 2) {
    const rel = merged.filter(function (im) {
      const low = (im.title + " " + im.url).toLowerCase();
      return words.some(function (w) { return low.indexOf(w) >= 0; });
    });
    if (rel.length >= 2) return rel.slice(0, 8);
  }
  return merged.slice(0, 8);
}
