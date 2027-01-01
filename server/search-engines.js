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

async function engineSearch(query) {
  const q = encodeURIComponent(String(query).slice(0, 200));
  const ru = /[а-яё]/i.test(query);
  const engines = [
    { url: "https://www.bing.com/search?q=" + q + (ru ? "&setlang=ru" : "&setlang=en&cc=us"), parse: parseBing },
    { url: "https://lite.duckduckgo.com/lite/?q=" + q, parse: parseDDGLite },
    { url: "https://html.duckduckgo.com/html/?q=" + q, parse: parseDDGHtml },
    { url: "https://search.brave.com/search?q=" + q, parse: parseBrave },
  ];
  for (const engine of engines) {
    const t = withTimeout(4500);
    try {
      const r = await fetch(engine.url, { headers: { "User-Agent": UA, "Accept-Language": ru ? "ru,en;q=0.8" : "en" }, signal: t.signal });
      if (!r.ok) continue;
      const results = relevant(engine.parse(await r.text()), query).slice(0, 5);
      if (results.length) return results;
    } catch (e) { /* следующий движок */ } finally { t.done(); }
  }
  return [];
}

export async function searchWeb(query) {
  const [main, wiki] = await Promise.all([engineSearch(query), wikipedia(query)]);
  const good = relevant(wiki, query).slice(0, 2);
  return main.slice(0, 2).concat(good, main.slice(2));
}
