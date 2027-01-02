// Локальные инструменты Агента (только режим «Авто»): серверные исполнители,
// которые планировщик шагов выбирает под задачу, а лента активности показывает пользователю.
// Каждый инструмент возвращает { context, sources?, item?, detail?, command?, output?, file? }.
import { web, deepWeb, news, weather, rates, crypto, readPage, pickText } from "./search.js";
import { searchImages, stripTags, stems } from "./search-engines.js";
import { UA } from "./providers.js";

import { EXTRA, runExtra } from "./tools-extra.js";
import { CODE_SKILLS, CODE_SKILLS_BY_NAME, runCodeSkill } from "./code-skills.js";
import { upsertFile, findFileRow, listFileRows, listWorkspaceRows, saveFileContent, deleteFileRow, fileMeta, displayPath } from "./files.js";
export const TOOL_NAMES = ["web_search", "open_url", "read_webpage", "url_analyzer", "site_search", "video_search", "fact_checker", "source_finder", "website_metadata", "link_extractor", "page_screenshot", "website_monitor", "domain_lookup", "web_translate", "web_compare", "browser_navigate", "weather", "fx_rates", "crypto_price", "news_feed", "deep_search", "image_search", "reverse_image", "calc", "translate", "run_code", "create_file", "read_file", "edit_file", "list_files", "delete_file"];
TOOL_NAMES.push(...Object.keys(EXTRA), ...CODE_SKILLS.map(function (s) { return s.name; }));
export function isToolName(n) { return TOOL_NAMES.indexOf(n) >= 0; }

// Как инструмент выглядит в ленте активности: kind (иконка/ветка клиента) и подписи RU/EN.
export const TOOL_FEED = {
  web_search:   { kind: "search",  ru: ["Ищет в интернете", "Искал в интернете"], en: ["Searching the web", "Searched the web"] },
  fetch_page:   { kind: "fetch",   ru: ["Открывает страницу", "Открыл страницу"], en: ["Fetching page", "Fetched page"] },
  open_url:     { kind: "fetch",   ru: ["Открывает страницу", "Открыл страницу"], en: ["Fetching page", "Fetched page"] },
  read_webpage: { kind: "fetch",   ru: ["Читает страницу", "Прочитал страницу"], en: ["Fetching page", "Fetched page"] },
  url_analyzer: { kind: "analyze", ru: ["Анализирует сервер и структуру", "Анализ сервера и структуры"], en: ["Analyzing server & structure", "Server & structure analyzed"] },
  site_search:      { kind: "site",    ru: ["Ищет внутри сайта", "Поиск по сайту"], en: ["Searching within site", "Site search"] },
  video_search:     { kind: "video",   ru: ["Ищет видео", "Нашёл видео"], en: ["Searching videos", "Found videos"] },
  fact_checker:     { kind: "fact",    ru: ["Проверяет по источникам", "Проверка фактов"], en: ["Fact-checking sources", "Fact check"] },
  source_finder:    { kind: "source",  ru: ["Ищет первоисточник", "Первоисточник"], en: ["Finding primary source", "Primary source"] },
  website_metadata: { kind: "meta",    ru: ["Читает метаданные", "Метаданные страницы"], en: ["Reading metadata", "Page metadata"] },
  link_extractor:   { kind: "links",   ru: ["Извлекает ссылки", "Ссылки со страницы"], en: ["Extracting links", "Page links"] },
  page_screenshot:  { kind: "screenshot", ru: ["Снимает скриншот страницы", "Скриншот страницы"], en: ["Capturing screenshot", "Page screenshot"] },
  website_monitor:  { kind: "monitor", ru: ["Проверяет изменения сайта", "Мониторинг сайта"], en: ["Checking site changes", "Site monitor"] },
  domain_lookup:    { kind: "domain",  ru: ["Смотрит информацию о домене", "Домен"], en: ["Looking up domain", "Domain info"] },
  web_translate:    { kind: "translate", ru: ["Переводит страницу", "Перевёл страницу"], en: ["Translating page", "Page translated"] },
  web_compare:      { kind: "compare", ru: ["Сравнивает сайты", "Сравнение сайтов"], en: ["Comparing sites", "Site comparison"] },
  browser_navigate: { kind: "navigate", ru: ["Навигация по сайту", "Перешёл по ссылке"], en: ["Navigating site", "Navigated"] },
  weather:      { kind: "weather", ru: ["Смотрит погоду", "Погода"], en: ["Checking weather", "Weather"] },
  fx_rates:     { kind: "fx",      ru: ["Смотрит курсы валют", "Курсы валют"], en: ["Checking exchange rates", "Exchange rates"] },
  crypto_price: { kind: "crypto",  ru: ["Смотрит криптовалюту", "Криптовалюта"], en: ["Checking crypto", "Crypto"] },
  deep_search:  { kind: "deep",    ru: ["Глубоко ищет и читает источники", "Глубокий поиск"], en: ["Deep searching sources", "Deep search"] },
  image_search:  { kind: "images",  ru: ["Ищет изображения", "Нашёл изображения"], en: ["Searching images", "Found images"] },
  reverse_image: { kind: "reverse", ru: ["Ищет похожие по фото", "Похожие по фото"], en: ["Finding similar images", "Similar by photo"] },
  news_feed:    { kind: "news",    ru: ["Читает новости", "Новости"], en: ["Reading news", "News"] },
  calc:         { kind: "calc",    ru: ["Считает", "Посчитал"], en: ["Calculating", "Calculated"] },
  translate:    { kind: "translate", ru: ["Переводит", "Перевёл"], en: ["Translating", "Translated"] },
  run_code:     { kind: "bash",    ru: ["Запускает песочницу", "Выполнил в песочнице"], en: ["Running sandbox", "Ran in sandbox"] },
  create_file:  { kind: "file",    ru: ["Создаёт файл", "Создал файл"], en: ["Creating file", "Created file"] },
  read_file:    { kind: "file",    ru: ["Читает файл", "Прочитал файл"], en: ["Reading file", "Read file"] },
  edit_file:    { kind: "file",    ru: ["Правит файл", "Поправил файл"], en: ["Editing file", "Edited file"] },
  list_files:   { kind: "file",    ru: ["Смотрит файлы чата", "Смотрел файлы чата"], en: ["Listing chat files", "Listed chat files"] },
  delete_file:  { kind: "file",    ru: ["Удаляет файл", "Удалил файл"], en: ["Deleting file", "Deleted file"] },
};

function safeHost(u) { try { return new URL(u).hostname; } catch (e) { return ""; } }
function docsText(docs, offset, chars) {
  return docs.map(function (d, i) {
    return "[" + (offset + i + 1) + "] " + d.title + "\n" + safeHost(d.url) + "\n" + String(d.text || "").slice(0, chars || 2400);
  }).join("\n\n");
}
function asSources(docs) { return docs.map(function (d) { return { title: d.title, url: d.url }; }); }
function timeoutSignal(ms) {
  try { return AbortSignal.timeout(ms); } catch (e) { return undefined; }
}

/* ---------- web_search / news_feed / fetch_page ---------- */
async function exWebSearch(args, ctx) {
  const queries = (Array.isArray(args.queries) ? args.queries : []).map(function (x) { return String(x || ""); }).filter(Boolean).slice(0, 3);
  if (!queries.length) throw new Error("пустой поисковый запрос");
  const docs = (await web(queries, ctx && ctx.onFetch)).filter(function (d) { return d.text; });
  return {
    context: docs.length ? docsText(docs, (ctx && ctx.offset) || 0) : "Поиск не дал результатов.",
    sources: asSources(docs),
  };
}
async function exNews(args, ctx) {
  const queries = (Array.isArray(args.queries) ? args.queries : [String(args.query || "")]).map(function (x) { return String(x || ""); }).filter(Boolean).slice(0, 2);
  if (!queries.length) queries.push("главные новости");
  const docs = (await news(queries)).filter(function (d) { return d.text; });
  return {
    context: docs.length ? docsText(docs, (ctx && ctx.offset) || 0) : "Ленты новостей пусты.",
    sources: asSources(docs),
  };
}
// open_url / read_webpage: открыть страницу по ссылке (fetching → fetched).
// Сначала прямое чтение; тяжёлым страницам — запасной текстовый ридер.
function normalizeUrl(raw) {
  let u = String(raw || "").trim();
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  return u;
}
async function fetchPageText(url, q, limit) {
  let text = await readPage(url, q, limit || 4000);
  let via = "";
  if (!text || text.length < 250) {
    try {
      const ra = await fetch("https://archive.ph/newest/" + url, { headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8" }, signal: timeoutSignal(10000) });
      if (ra.ok) {
        const htmlA = (await ra.text()).slice(0, 900000);
        const tA = pickText(htmlA, q, limit || 4000);
        if (tA && tA.length > (text || "").length) { text = tA; via = " (прочитано из архивного снимка страницы)"; }
      }
    } catch (e) { /* дальше — текстовый ридер */ }
  }
  if (!text || text.length < 250) {
    try {
      const r = await fetch("https://r.jina.ai/" + url, { headers: { "User-Agent": UA, "Accept": "text/plain" }, signal: timeoutSignal(12000) });
      if (r.ok) {
        const t = (await r.text()).slice(0, 6000);
        if (t && t.length > (text || "").length) { text = t; via = " (прочитано через запасной текстовый ридер)"; }
      }
    } catch (e) { /* ниже — честный пустой результат */ }
  }
  return { text: text || "", via: via };
}
async function dnsLookup(host, type) {
  try {
    const r = await fetch("https://dns.google/resolve?name=" + encodeURIComponent(host) + "&type=" + type, { headers: { "Accept": "application/json" }, signal: timeoutSignal(6000) });
    if (!r.ok) return [];
    const j = await r.json();
    return ((j && j.Answer) || []).map(function (x) { return String(x.data || "").slice(0, 120); }).slice(0, 4);
  } catch (e) { return []; }
}
async function fetchHtml(url, ms) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8", "Accept": "text/html" }, signal: timeoutSignal(ms || 9000) });
    const headers = r.headers;
    if (!r.ok) return { html: "", status: r.status, finalUrl: r.url || url, headers: headers };
    const buf = (await r.arrayBuffer()).slice(0, 400000);
    return { html: new TextDecoder("utf-8").decode(buf), status: r.status, finalUrl: r.url || url, headers: headers };
  } catch (e) { return { html: "", status: 0, finalUrl: url, headers: null }; }
}
function htmlTitle(html) {
  return ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ["", ""])[1] || "").replace(/\s+/g, " ").trim().slice(0, 160);
}
function htmlMeta(html, name) {
  const m = html.match(new RegExp("<meta[^>]+(?:name|property)=[\"']" + name + "[\"'][^>]*content=[\"']([^\"']*)[\"']", "i"));
  return m ? m[1].slice(0, 300) : "";
}
function extractLinks(html, baseUrl) {
  const out = [], seen = new Set();
  let m;
  const re = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = re.exec(html)) && out.length < 400) {
    const href = m[1].trim();
    if (!href || href.charAt(0) === "#" || /^(javascript:|mailto:|tel:|data:)/i.test(href)) continue;
    let abs;
    try { abs = new URL(href, baseUrl).href; } catch (e) { continue; }
    if (seen.has(abs)) continue;
    seen.add(abs);
    const host = safeHost(abs);
    out.push({ text: stripTags(m[2]).slice(0, 80), url: abs, host: host, internal: host === safeHost(baseUrl) });
  }
  return out;
}
async function exFetch(args, ctx) {
  const url = normalizeUrl(args.url);
  if (!url) throw new Error("пустой URL");
  const host = safeHost(url);
  const q = (ctx && ctx.query) || "";
  const got = await fetchPageText(url, q, 4000);
  const text = got.text;
  if (!text) return { context: "Страница " + host + " не открылась или оказалась пустой.", item: { title: host, url: url } };
  const doc = { title: host, url: url, text: text };
  return { context: docsText([doc], (ctx && ctx.offset) || 0, 4000) + got.via, sources: asSources([doc]), item: { title: host, url: url } };
}

// url_analyzer: анализ сервера и структуры сайта по URL.
async function exUrlAnalyzer(args) {
  let raw = String(args.url || "").trim();
  if (!raw) throw new Error("нужен URL");
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  let u;
  try { u = new URL(raw); } catch (e) { throw new Error("некорректный URL"); }
  const host = u.hostname;
  const chain = [];
  let finalUrl = u.href, status = 0, headers = null, html = "";
  const t0 = Date.now();
  let cur = u.href;
  for (let hop = 0; hop <= 5; hop++) {
    let r;
    try {
      r = await fetch(cur, { headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8" }, redirect: "manual", signal: timeoutSignal(9000) });
    } catch (e) { chain.push("ошибка сети"); break; }
    let locTxt = "";
    const loc = r.headers.get("location") || "";
    if (loc) { try { locTxt = " → " + new URL(loc, cur).hostname; } catch (e) { locTxt = " → " + String(loc).slice(0, 60); } }
    chain.push(r.status + " " + (safeHost(cur) || cur) + locTxt);
    status = r.status; headers = r.headers; finalUrl = cur;
    if (r.status >= 300 && r.status < 400 && loc && hop < 5) {
      try { cur = new URL(loc, cur).href; } catch (e) { break; }
      continue;
    }
    try {
      const buf = (await r.arrayBuffer()).slice(0, 400000);
      html = new TextDecoder("utf-8").decode(buf);
    } catch (e) { html = ""; }
    break;
  }
  const elapsed = Date.now() - t0;
  const H = function (n) { return headers && headers.get(n) ? String(headers.get(n)).slice(0, 160) : ""; };
  const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ["", ""])[1] || "").replace(/\s+/g, " ").trim().slice(0, 160);
  const meta = function (name) {
    const m = html.match(new RegExp("<meta[^>]+(?:name|property)=[\"']" + name + "[\"'][^>]*content=[\"']([^\"']+)[\"']", "i"));
    return m ? m[1].slice(0, 200) : "";
  };
  const heads = [];
  html.replace(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi, function (_m, lvl, inner) {
    const tx = stripTags(inner).slice(0, 90);
    if (tx && heads.length < 15) heads.push("h" + lvl + ": " + tx);
    return _m;
  });
  const linksIn = [], linksOut = [];
  let linksTotal = 0;
  html.replace(/<a\b[^>]*\bhref=["']([^"']+)["']/gi, function (_m, href) {
    if (linksTotal++ > 400) return _m;
    try {
      const a = new URL(href, finalUrl);
      if (a.hostname === host) { if (linksIn.length < 10) linksIn.push(a.href); }
      else if (linksOut.length < 10) linksOut.push(a.href);
    } catch (e) { /* пропускаем битую ссылку */ }
    return _m;
  });
  const count = function (re) { return (html.match(re) || []).length; };
  const tech = [];
  if (/wp-content|wp-includes/i.test(html)) tech.push("WordPress");
  if (/__NEXT_DATA__/i.test(html)) tech.push("Next.js");
  if (/data-reactroot|react-dom/i.test(html)) tech.push("React");
  if (/ng-version/i.test(html)) tech.push("Angular");
  if (/data-v-[0-9a-f]{8}/i.test(html)) tech.push("Vue (по признакам)");
  if (/cdn\.cloudflare|cloudflare\.com\/cdn-cgi/i.test(html) || H("cf-ray")) tech.push("Cloudflare");
  if (/googletagmanager|gtag\(/i.test(html)) tech.push("Google Analytics/GTM");
  if (/mc\.yandex/i.test(html)) tech.push("Yandex Metrika");
  let robots = "", sitemap = "";
  try {
    const rr = await fetch(new URL("/robots.txt", finalUrl).href, { headers: { "User-Agent": UA }, signal: timeoutSignal(6000) });
    if (rr.ok) robots = (await rr.text()).slice(0, 600);
  } catch (e) { /* robots необязателен */ }
  try {
    const sr = await fetch(new URL("/sitemap.xml", finalUrl).href, { headers: { "User-Agent": UA }, signal: timeoutSignal(6000) });
    if (sr.ok) {
      const st = (await sr.text()).slice(0, 4000);
      sitemap = [...st.matchAll(/<loc>([^<]+)<\/loc>/g)].slice(0, 5).map(function (x) { return x[1]; }).join("\n");
    }
  } catch (e) { /* sitemap необязателен */ }
  const dns = function (type) { return dnsLookup(host, type); };
  const dnsRes = await Promise.all([dns("A"), dns("AAAA"), dns("CNAME"), dns("NS"), dns("MX")]);
  const secNames = ["strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy"];
  const lines = [
    "URL: " + finalUrl,
    "Статус: " + (status || "нет ответа") + ", время ответа: " + elapsed + " мс, HTML: " + html.length + " символов",
    "Цепочка переходов: " + chain.join(" | "),
    "Сервер: " + (H("server") || "не указан") + (H("cf-ray") ? ", CF-Ray: " + H("cf-ray") : ""),
    "Content-Type: " + (H("content-type") || "не указан") + ", Cache-Control: " + (H("cache-control") || "не указан"),
    "Заголовок страницы: " + (title || "нет"),
    "Description: " + (meta("description") || "нет"),
    "Generator: " + (meta("generator") || "нет"),
    "Технологии (по признакам в разметке): " + (tech.length ? tech.join(", ") : "не распознаны"),
    "Структура: ссылок ~" + linksTotal + "; примеры внутри: " + (linksIn.join(", ") || "нет") + "; снаружи: " + (linksOut.join(", ") || "нет"),
    "Картинок: " + count(/<img\b/gi) + ", скриптов: " + count(/<script\b/gi) + ", форм: " + count(/<form\b/gi),
    "Заголовки страницы: " + (heads.length ? heads.join(" | ") : "нет"),
    "Защитные заголовки: " + secNames.map(function (n) { return n + "=" + (H(n) ? "есть" : "нет"); }).join(", "),
    "DNS A: " + (dnsRes[0].join(", ") || "нет") + "; AAAA: " + (dnsRes[1].join(", ") || "нет") + "; CNAME: " + (dnsRes[2].join(", ") || "нет"),
    "NS: " + (dnsRes[3].join(", ") || "нет") + "; MX: " + (dnsRes[4].join(", ") || "нет"),
    "robots.txt: " + (robots ? "есть: " + robots.replace(/\s+/g, " ").slice(0, 300) : "нет"),
    "sitemap.xml: " + (sitemap ? "есть, примеры URL:\n" + sitemap : "нет"),
  ];
  return {
    context: "Анализ сервера и структуры сайта:\n" + lines.join("\n"),
    sources: [{ title: title || host, url: finalUrl }],
    item: { title: host, url: finalUrl },
    detail: [((status ? "HTTP " + status : "нет ответа") + (H("server") ? " · " + H("server") : "") + " · " + (Math.round(elapsed / 100) / 10) + " сек"), title].filter(Boolean).slice(0, 2),
  };
}

/* ---------- deep_search / image_search / reverse_image ---------- */
async function exDeepSearch(args, ctx) {
  const queries = (Array.isArray(args.queries) ? args.queries : []).map(function (x) { return String(x || ""); }).filter(Boolean).slice(0, 5);
  if (!queries.length) throw new Error("пустые поисковые запросы");
  const docs = (await deepWeb(queries, ctx && ctx.onFetch)).filter(function (d) { return d.text; });
  return {
    context: docs.length ? "Глубокий поиск по нескольким направлениям (" + queries.join("; ") + "):\n" + docsText(docs, (ctx && ctx.offset) || 0, 1500) : "Глубокий поиск ничего не дал.",
    sources: asSources(docs),
    detail: [docs.length + " источников прочитано полностью"],
  };
}
async function imageSearchContext(q, ctx, prefix) {
  const imgs = await searchImages(q);
  if (!imgs.length) return { context: "Изображения по запросу «" + q + "» не нашлись." };
  const off = (ctx && ctx.offset) || 0;
  const lines = imgs.map(function (im, i) {
    return "[" + (off + i + 1) + "] " + (im.title || "Изображение") + "\nИсточник: " + im.url + "\nПрямое изображение: " + im.image;
  }).join("\n\n");
  return {
    context: (prefix || "Найденные изображения") + " по запросу «" + q + "». В ответе уместно встроить нужные markdown-картинкой ![подпись](прямое изображение).\n" + lines,
    sources: asSources(imgs),
    images: imgs,
  };
}
async function exImageSearch(args, ctx) {
  const q = String(args.query || (Array.isArray(args.queries) ? args.queries[0] : "") || "").trim();
  if (!q) throw new Error("пустой запрос изображений");
  return imageSearchContext(q, ctx, "Найденные изображения");
}
function yandexSimilarImages(html) {
  const t = String(html || "").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const out = [], seen = new Set();
  const re = /"origImageUrl":"([^"]+)"/g;
  let m;
  while ((m = re.exec(t)) && out.length < 8) {
    try {
      const u = JSON.parse('"' + m[1] + '"');
      if (u && !seen.has(u)) { seen.add(u); out.push({ title: "Похожее изображение", url: u, image: u, thumb: u }); }
    } catch (e) { /* пропускаем */ }
  }
  return out;
}
async function exReverse(args, ctx) {
  const url = String(args.url || "").trim();
  const q = String(args.query || "").trim();
  if (q && !url) return imageSearchContext(q, ctx, "Похожие изображения по описанию присланного фото");
  if (!/^https?:\/\//i.test(url)) throw new Error("нужна публичная ссылка на изображение (url) или описание (query)");
  try {
    const r = await fetch("https://yandex.com/images/search?rpt=imageview&url=" + encodeURIComponent(url),
      { headers: { "User-Agent": UA }, redirect: "manual", signal: timeoutSignal(9000) });
    const loc = r.headers.get("location") || "";
    const cm = loc.match(/cbir_id=([^&]+)/);
    if (r.status >= 300 && cm) {
      const r2 = await fetch("https://yandex.com/images/search?rpt=imageview&cbir_id=" + encodeURIComponent(cm[1]) + "&from=tabbar",
        { headers: { "User-Agent": UA }, signal: timeoutSignal(9000) });
      if (r2.ok) {
        const imgs = yandexSimilarImages(await r2.text());
        if (imgs.length) {
          const off = (ctx && ctx.offset) || 0;
          const lines = imgs.map(function (im, i) { return "[" + (off + i + 1) + "] Похожее изображение\nПрямое изображение: " + im.image; }).join("\n\n");
          return { context: "Похожие изображения найдены обратным поиском по ссылке пользователя:\n" + lines, sources: imgs.map(function (im) { return { title: im.title, url: im.url }; }), images: imgs };
        }
      }
    }
  } catch (e) { /* ниже — честный fallback */ }
  const host = safeHost(url);
  return {
    context: "Обратный поиск по этой ссылке сейчас недоступен (сервис похожего поиска встретил антибот — на бесплатном доступе такое бывает). Само изображение: " + url + ". Если пользователь уточнит текстом, что искать, поиск по описанию сработает сразу.",
    item: { title: host, url: url },
  };
}

/* ---------- weather / fx / crypto ---------- */
async function exWeather(args, ctx) {
  const place = String(args.place || "").trim();
  if (!place) throw new Error("не указан город");
  const doc = await weather(place);
  if (!doc) return { context: "Погода для «" + place + "» не найдена." };
  return { context: doc.text, sources: asSources([doc]), detail: [String(doc.text).slice(0, 500)] };
}
async function exFx(args, ctx) {
  const currencies = Array.isArray(args.currencies) ? args.currencies : ["USD"];
  const base = String(args.base || "BYN").toUpperCase();
  const docs = (await rates(currencies, base)).filter(function (d) { return d.text; });
  return {
    context: docs.length ? docs.map(function (d) { return d.text; }).join("\n") : "Курсы получить не удалось.",
    sources: asSources(docs),
    detail: docs.map(function (d) { return String(d.text).slice(0, 220); }),
  };
}
async function exCrypto(args, ctx) {
  const ids = Array.isArray(args.currencies) ? args.currencies : ["bitcoin"];
  const doc = await crypto(ids);
  if (!doc) return { context: "Данные по криптовалюте получить не удалось." };
  return { context: doc.text, sources: asSources([doc]), detail: [String(doc.text).slice(0, 400)] };
}

/* ---------- calc: безопасный парсер выражений (shunting-yard) ---------- */
function calcEval(expr) {
  const s = String(expr || "").slice(0, 300);
  if (!s.trim()) throw new Error("пустое выражение");
  if (!/^[0-9a-zA-Z_+\-*/%^().,\s]+$/.test(s)) throw new Error("недопустимые символы в выражении");
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const num = parseFloat(s.slice(i, j));
      if (!isFinite(num)) throw new Error("неверное число");
      tokens.push({ t: "num", v: num }); i = j; continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z0-9_]/.test(s[j])) j++;
      tokens.push({ t: "id", v: s.slice(i, j).toLowerCase() }); i = j; continue;
    }
    if ("+-*/%^(),".indexOf(ch) >= 0) { tokens.push({ t: "op", v: ch }); i++; continue; }
    throw new Error("неожиданный символ: " + ch);
  }
  const prec = { "+": 1, "-": 1, "*": 2, "/": 2, "%": 2, "^": 3, "u-": 4 };
  const out = [], ops = [];
  let prev = null;
  tokens.forEach(function (tok) {
    if (tok.t === "num") { out.push(tok); prev = tok; return; }
    if (tok.t === "id") {
      if (tok.v === "pi") out.push({ t: "num", v: Math.PI });
      else if (tok.v === "e") out.push({ t: "num", v: Math.E });
      else ops.push({ t: "fn", v: tok.v });
      prev = tok; return;
    }
    const o = tok.v;
    if (o === "(") ops.push({ t: "op", v: o });
    else if (o === ",") {
      while (ops.length && !(ops[ops.length - 1].t === "op" && ops[ops.length - 1].v === "(")) out.push(ops.pop());
    } else if (o === ")") {
      while (ops.length && !(ops[ops.length - 1].t === "op" && ops[ops.length - 1].v === "(")) out.push(ops.pop());
      if (!ops.length) throw new Error("несбалансированные скобки");
      ops.pop();
      if (ops.length && ops[ops.length - 1].t === "fn") out.push(ops.pop());
    } else {
      let op = o;
      const unary = (o === "-" || o === "+") && (prev === null || (prev.t === "op" && prev.v !== ")") || prev.t === "fn");
      if (unary) {
        if (o === "+") { prev = tok; return; }
        op = "u-";
      }
      while (ops.length) {
        const top = ops[ops.length - 1];
        if (top.t === "fn") { out.push(ops.pop()); continue; }
        if (top.t === "op" && top.v !== "(") {
          const p1 = prec[op] || 0, p2 = prec[top.v] || 0;
          if (op === "^" ? p2 > p1 : p2 >= p1) { out.push(ops.pop()); continue; }
        }
        break;
      }
      ops.push({ t: "op", v: op });
    }
    prev = tok;
  });
  while (ops.length) {
    const top = ops.pop();
    if (top.t === "op" && top.v === "(") throw new Error("несбалансированные скобки");
    out.push(top);
  }
  const st = [];
  const FNS = { sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log, log10: Math.log10, ln: Math.log, exp: Math.exp };
  out.forEach(function (tok) {
    if (tok.t === "num") { st.push(tok.v); return; }
    if (tok.t === "fn") {
      const name = tok.v;
      if (name === "min" || name === "max") {
        const b = st.pop(), a = st.pop();
        if (a == null || b == null) throw new Error("не хватает аргументов для " + name);
        st.push(name === "min" ? Math.min(a, b) : Math.max(a, b)); return;
      }
      if (name === "round") {
        const b = st.pop(), a = st.pop();
        if (a == null) throw new Error("не хватает аргументов для round");
        st.push(b == null ? Math.round(a) : Number(a.toFixed(Math.max(0, Math.min(10, Math.trunc(b)))))); return;
      }
      const a = st.pop();
      if (a == null) throw new Error("не хватает аргумента для " + name);
      if (!FNS[name]) throw new Error("неизвестная функция " + name);
      st.push(FNS[name](a)); return;
    }
    const o = tok.v;
    if (o === "u-") {
      const a = st.pop();
      if (a == null) throw new Error("не хватает числа для унарного минуса");
      st.push(-a); return;
    }
    const b = st.pop(), a = st.pop();
    if (a == null || b == null) throw new Error("не хватает чисел для оператора " + o);
    if (o === "+") st.push(a + b);
    else if (o === "-") st.push(a - b);
    else if (o === "*") st.push(a * b);
    else if (o === "/") { if (b === 0) throw new Error("деление на ноль"); st.push(a / b); }
    else if (o === "%") { if (b === 0) throw new Error("деление на ноль"); st.push(a % b); }
    else if (o === "^") st.push(Math.pow(a, b));
  });
  if (st.length !== 1) throw new Error("выражение не вычислено");
  if (!isFinite(st[0])) throw new Error("результат не конечен");
  return st[0];
}
function fmtNum(v) {
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  return String(parseFloat(v.toPrecision(12)));
}
async function exCalc(args) {
  const expr = String(args.expression || args.expr || "").trim();
  const v = calcEval(expr);
  const result = fmtNum(v);
  return { context: "Выражение «" + expr + "» = " + result + ". Это точный результат калькулятора — используй его как есть.", detail: [expr + " = " + result] };
}

/* ---------- translate (MyMemory, бесплатный лимит на IP) ---------- */
async function translateTextApi(text, src, dst) {
  const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(String(text).slice(0, 900)) + "&langpair=" + encodeURIComponent(src + "|" + dst);
  const r = await fetch(url, { signal: timeoutSignal(8000) });
  const d = r.ok ? await r.json().catch(function () { return null; }) : null;
  const tr = d && d.responseData && d.responseData.translatedText ? String(d.responseData.translatedText) : "";
  if (!tr || /MYMEMORY WARNING|QUOTA|INVALID/i.test(tr)) throw new Error("сервис перевода сейчас недоступен (лимит)");
  return tr;
}
async function exTranslate(args) {
  const text = String(args.text || "").slice(0, 900);
  if (!text.trim()) throw new Error("пустой текст для перевода");
  let to = String(args.to || "").toLowerCase().slice(0, 5);
  const from = String(args.from || "").toLowerCase().slice(0, 5);
  const src = from || (/[а-яё]/i.test(text) ? "ru" : "en");
  const dst = to || (src === "ru" ? "en" : "ru");
  if (src === dst) throw new Error("языки совпадают");
  const tr = await translateTextApi(text, src, dst);
  return { context: "Перевод (" + src + "→" + dst + "): " + tr, detail: [tr.slice(0, 400)] };
}

/* ---------- run_code: песочница на бесплатном Wandbox (без ключа) ---------- */
const WB_PREFIX = { python: "cpython-", javascript: "nodejs-", js: "nodejs-", node: "nodejs-", bash: "bash", sh: "bash", go: "go-", golang: "go-", rust: "rust-", ruby: "ruby-", php: "php-" };
let wbCache = null, wbAt = 0;
function wbVersion(name, prefix) {
  const rest = [], m = String(name).slice(prefix.length).match(/^[0-9]+(?:\.[0-9]+)*/);
  if (!m) return rest;
  return m[0].split(".").map(function (x) { return parseInt(x, 10) || 0; });
}
function wbPick(list, prefix) {
  let best = null, bestV = null;
  (list || []).forEach(function (it) {
    const name = it && it.name ? String(it.name) : "";
    if (prefix === "bash" ? name !== "bash" : name.indexOf(prefix) !== 0) return;
    const v = wbVersion(name, prefix);
    if (!best || v.length > bestV.length || (v.length === bestV.length && v.some(function (n, i) { return n !== bestV[i]; }))) {
      if (!best) { best = name; bestV = v; return; }
      for (let i = 0; i < Math.max(v.length, bestV.length); i++) {
        if ((v[i] || 0) !== (bestV[i] || 0)) { if ((v[i] || 0) > (bestV[i] || 0)) { best = name; bestV = v; } break; }
      }
    }
  });
  return best;
}
async function wbCompiler(prefix) {
  const now = Date.now();
  if (!wbCache || now - wbAt > 3600000) {
    try {
      const r = await fetch("https://wandbox.org/api/list.json", { signal: timeoutSignal(8000) });
      const list = r.ok ? await r.json() : null;
      if (Array.isArray(list) && list.length) { wbCache = list; wbAt = now; }
    } catch (e) { /* список не обязателен: есть запасные имена ниже */ }
  }
  const picked = wbPick(wbCache, prefix);
  if (picked) return picked;
  return { "cpython-": "cpython-3.11.0", "nodejs-": "nodejs-20.17.0", "go-": "go-1.16.3", "rust-": "rust-1.85.0", "ruby-": "ruby-3.2.11", "php-": "php-8.0.30", "bash": "bash" }[prefix] || "";
}
async function exRunCode(args) {
  const langRaw = String(args.language || "python").toLowerCase().trim();
  const prefix = WB_PREFIX[langRaw];
  if (!prefix) throw new Error("язык не поддерживается: " + langRaw + " (доступны python, javascript, bash, go, rust, ruby, php)");
  const code = String(args.code || "").slice(0, 12000);
  if (!code.trim()) throw new Error("пустой код");
  const compiler = await wbCompiler(prefix);
  if (!compiler) throw new Error("песочница сейчас недоступна");
  const r = await fetch("https://wandbox.org/api/compile.json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ compiler: compiler, code: code }),
    signal: timeoutSignal(25000),
  });
  const d = r.ok ? await r.json().catch(function () { return null; }) : null;
  if (!d || typeof d !== "object") throw new Error("песочница сейчас недоступна");
  let out = String(d.program_output || "");
  const errOut = String(d.program_error || "");
  if (errOut) out += (out ? "\n" : "") + "[stderr] " + errOut;
  if (!out) {
    const comp = String(d.compiler_error || d.compiler_output || "");
    if (comp) out = "[компилятор] " + comp;
  }
  out = out.slice(0, 3500);
  const okRun = String(d.status || "0") === "0" && !errOut;
  const firstLine = code.split("\n").map(function (x) { return x.trim(); }).filter(Boolean)[0] || code.trim();
  return {
    context: "Код (" + langRaw + ") выполнен" + (okRun ? " успешно" : " и завершился с ошибкой") + ". Вывод:\n" + (out || "(пустой вывод)"),
    command: code.slice(0, 4000),
    output: out || "(пустой вывод)",
  };
}

/* ---------- create_file: файл-артефакт в D1 со скачиванием ---------- */
async function exCreateFile(env, args, ctx) {
  const content = String(args.content || "").slice(0, 20000);
  if (!content.trim()) throw new Error("пустое содержимое файла");
  const scope = { namespaceId: (ctx && ctx.namespaceId) || "", chatId: (ctx && ctx.chatId) || "" };
  const out = await upsertFile(env, scope, args.path || args.name, content);
  const file = fileMeta(out.row);
  return {
    context: (out.created ? "Создан файл workspace «" : "Обновлён файл workspace «") + file.path + "» (версия " + file.version + ", " + file.size + " байт). Файл лежит в workspace и доступен в следующих чатах; его можно прочитать (read_file) и поправить (edit_file). Карточка уже показана пользователю — в тексте просто упомяни путь файла, ссылку не пиши.",
    file: file,
  };
}
async function exReadFile(env, args, ctx) {
  const scope = { namespaceId: (ctx && ctx.namespaceId) || "", chatId: (ctx && ctx.chatId) || "" };
  const row = await findFileRow(env, scope, { id: args.id || null, path: args.path || null, name: args.name });
  if (!row) throw new Error("файл не найден: " + (args.path || args.name || args.id || ""));
  const meta = fileMeta(row);
  const text = String(row.content || "");
  return { context: "Содержимое файла «" + meta.name + "» (версия " + meta.version + "):\n" + text.slice(0, 12000) + (text.length > 12000 ? "\n…(длинный файл — содержимое обрезано)" : ""), file: meta };
}
async function exEditFile(env, args, ctx) {
  const scope = { namespaceId: (ctx && ctx.namespaceId) || "", chatId: (ctx && ctx.chatId) || "" };
  const row = await findFileRow(env, scope, { id: args.id || null, path: args.path || null, name: args.name });
  if (!row) throw new Error("файл не найден: " + (args.path || args.name || args.id || ""));
  let content = String(row.content || ""), note = "";
  if (args.content != null) { content = String(args.content).slice(0, 60000); note = "полностью перезаписан"; }
  else {
    const find = String(args.find || "");
    if (!find) throw new Error("edit_file: нужен фрагмент find или полное content");
    const at = content.indexOf(find);
    if (at < 0) throw new Error("edit_file: фрагмент не найден в файле «" + row.name + "»");
    const cnt = content.split(find).length - 1;
    content = content.slice(0, at) + String(args.replace == null ? "" : args.replace) + content.slice(at + find.length);
    note = "заменён первый фрагмент (вхождений всего: " + cnt + ")";
  }
  const meta = fileMeta(await saveFileContent(env, row.id, content));
  return { context: "Файл «" + meta.name + "» обновлён (версия " + meta.version + "): " + note + ". Актуальная карточка файла — под ответом.", file: meta };
}
async function exListFiles(env, args, ctx) {
  const ns = (ctx && ctx.namespaceId) || "";
  const rows = await listWorkspaceRows(env, ns, (ctx && ctx.chatId) || "");
  const files = rows.map(fileMeta);
  return { context: files.length ? "Файлы workspace (читай read_file по пути):\n" + files.map(function (f) { return "- " + f.path + " (" + f.size + " байт, версия " + f.version + ")"; }).join("\n") : "Workspace пуст.", files: files };
}
async function exDeleteFile(env, args, ctx) {
  const scope = { namespaceId: (ctx && ctx.namespaceId) || "", chatId: (ctx && ctx.chatId) || "" };
  const row = await findFileRow(env, scope, { id: args.id || null, path: args.path || null, name: args.name });
  if (!row) throw new Error("файл не найден: " + (args.path || args.name || args.id || ""));
  await deleteFileRow(env, row.id);
  return { context: "Файл «" + displayPath(row) + "» удалён из workspace." };
}

/* ---------- скиллы build 113 ---------- */
const TRUSTED_DOMAINS = ["wikipedia.org", "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "snopes.com", "factcheck.org", "politifact.com", "fullfact.org", "dw.com", "rbc.ru", "interfax.ru", "tass.ru", "ria.ru", "meduza.io", "theguardian.com", "nytimes.com"];
function boostDocs(docs, trusted, extra) {
  return docs.map(function (d) {
    const h = safeHost(d.url);
    let b = 0;
    (trusted || []).forEach(function (t) { if (h === t || h.length > t.length && h.slice(-(t.length + 1)) === "." + t) b += 2; });
    if (extra) b += extra(d, h) || 0;
    if (/\b(19|20)\d\d\b/.test(d.text || "")) b += 0.2;
    return { d: d, b: b };
  }).sort(function (x, y) { return y.b - x.b; }).map(function (x) { return x.d; });
}

async function exSiteSearch(args, ctx) {
  let site = String(args.site || "").trim();
  if (!site) throw new Error("не указан сайт");
  if (!/^https?:\/\//i.test(site)) site = "https://" + site;
  let host = "";
  try { host = new URL(site).hostname; } catch (e) { throw new Error("некорректный сайт"); }
  const q = String(args.query || "").trim();
  if (!q) throw new Error("пустой запрос");
  let docs = (await web(["site:" + host + " " + q], null, { pages: 6, readLimit: 2000 })).filter(function (d) { return d.text; });
  if (docs.length < 2) {
    // движки капризны к site:-оператору с не-английскими запросами — дополняем обычным поиском с постфильтром по хосту
    const extra = (await web([q], null, { pages: 8, readLimit: 2000 })).filter(function (d) {
      const h = safeHost(d.url);
      return d.text && (h === host || h.slice(-(host.length + 1)) === "." + host);
    });
    docs = docs.concat(extra).slice(0, 6);
  }
  if (docs.length < 2) {
    const patterns = ["/search?q=", "/search?query=", "/?s="];
    for (const pth of patterns) {
      const fh = await fetchHtml("https://" + host + pth + encodeURIComponent(q), 8000);
      if (!fh.html) continue;
      const text = pickText(fh.html, q, 2200);
      if (text && text.length > 250) { docs.push({ title: host + " — поиск по сайту", url: fh.finalUrl, text: text }); break; }
    }
  }
  return {
    context: docs.length ? "Поиск внутри сайта " + host + " по запросу «" + q + "»:\n" + docsText(docs, (ctx && ctx.offset) || 0, 2000) : "На сайте " + host + " по запросу «" + q + "» ничего не нашлось.",
    sources: asSources(docs),
    detail: [host],
  };
}

function ytDecode(x) { try { return JSON.parse('"' + String(x).replace(/"/g, '\\"') + '"'); } catch (e) { return String(x); } }
async function youtubeVideos(q) {
  try {
    const r = await fetch("https://www.youtube.com/results?search_query=" + encodeURIComponent(q) + "&hl=en", { headers: { "User-Agent": UA, "Accept-Language": "en" }, signal: timeoutSignal(10000) });
    if (!r.ok) return [];
    const html = await r.text();
    const parts = html.split('"videoRenderer":').slice(1);
    const out = [], seen = new Set();
    const pick = function (part, re) { const m = part.match(re); return m ? ytDecode(m[1]) : ""; };
    for (const part of parts) {
      const idM = part.match(/"videoId":"([\w-]{11})"/);
      if (!idM || seen.has(idM[1])) continue;
      seen.add(idM[1]);
      const id = idM[1];
      const title = pick(part, /"title":\{"runs":\[\{"text":"((?:\\.|[^"]){2,140})"/) || "Видео";
      const len = pick(part, /"lengthText":\{"simpleText":"([^"]+)"/);
      const pub = pick(part, /"publishedTimeText":\{"simpleText":"([^"]+)"/);
      const views = pick(part, /"viewCountText":\{"simpleText":"([^"]+)"/);
      const chM = part.match(/"ownerText":\{"runs":\[\{"text":"([^"]+)"/);
      const metaBits = [len, views, pub, chM ? ytDecode(chM[1]) : ""].filter(Boolean);
      out.push({ title: title, url: "https://www.youtube.com/watch?v=" + id, image: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", thumb: "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg", meta: metaBits.join(" · ") });
      if (out.length >= 8) break;
    }
    return out;
  } catch (e) { return []; }
}
async function bingVideos(q) {
  try {
    const ru = /[а-яё]/i.test(q);
    const r = await fetch("https://www.bing.com/videos/search?q=" + encodeURIComponent(q) + (ru ? "&setlang=ru" : "&setlang=en&cc=us"), { headers: { "User-Agent": UA, "Accept-Language": ru ? "ru,en;q=0.8" : "en" }, signal: timeoutSignal(9000) });
    if (!r.ok) return [];
    let t = await r.text();
    t = t.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    const murls = [...t.matchAll(/"murl":"([^"]+)"/g)].map(function (m) { return m[1]; });
    const pgurls = [...t.matchAll(/"pgurl":"([^"]+)"/g)].map(function (m) { return m[1]; });
    const out = [];
    const n = Math.min(murls.length, pgurls.length, 8);
    for (let i = 0; i < n; i++) out.push({ title: "Видео с " + safeHost(pgurls[i]), url: pgurls[i], image: murls[i], thumb: murls[i], meta: safeHost(pgurls[i]) });
    return out;
  } catch (e) { return []; }
}
async function exVideoSearch(args, ctx) {
  const q = String(args.query || "").trim();
  if (!q) throw new Error("пустой запрос видео");
  const lists = await Promise.all([youtubeVideos(q), bingVideos(q)]);
  const merged = [], seen = new Set();
  lists.forEach(function (l) { l.forEach(function (v) { if (v.url && !seen.has(v.url)) { seen.add(v.url); merged.push(v); } }); });
  let items = merged;
  const words = stems(q);
  if (words.length && merged.length > 2) {
    const rel = merged.filter(function (v) { const low = (v.title + " " + v.url).toLowerCase(); return words.some(function (w) { return low.indexOf(w) >= 0; }); });
    if (rel.length >= 2) items = rel;
  }
  items = items.slice(0, 8);
  if (!items.length) return { context: "Видеоролики по запросу «" + q + "» не нашлись." };
  const off = (ctx && ctx.offset) || 0;
  const lines = items.map(function (v, i) { return "[" + (off + i + 1) + "] " + v.title + "\nСсылка: " + v.url + (v.meta ? "\n" + v.meta : ""); }).join("\n\n");
  return {
    context: "Найденные видеоролики по запросу «" + q + "» (миниатюры показаны в ленте активности; уместные можно встроить в ответ картинкой-ссылкой):\n" + lines,
    sources: items.map(function (v) { return { title: v.title, url: v.url }; }),
    images: items,
  };
}

async function exFactCheck(args, ctx) {
  const claim = String(args.claim || args.query || args.text || "").trim();
  if (!claim) throw new Error("пустой тезис для проверки");
  let docs = (await web([claim, claim + " fact check"], null, { pages: 6, readLimit: 2000 })).filter(function (d) { return d.text; });
  docs = boostDocs(docs, TRUSTED_DOMAINS).slice(0, 6);
  return {
    context: docs.length ? "Проверяемый тезис: «" + claim + "».\nДоказательства из источников (по ним вынеси вердикт — верно / неверно / частично / недостаточно данных — с фактами и номерами источников):\n" + docsText(docs, (ctx && ctx.offset) || 0, 2000) : "По тезису «" + claim + "» источники не нашлись — честно скажи, что данных недостаточно.",
    sources: asSources(docs),
    detail: ["тезис: " + claim.slice(0, 70)],
  };
}

async function exSourceFinder(args, ctx) {
  const q = String(args.query || args.claim || "").trim();
  if (!q) throw new Error("пустой запрос первоисточника");
  const queries = [q, q + " original source", q + " первоисточник"];
  let docs = (await web(queries, null, { pages: 8, readLimit: 1600 })).filter(function (d) { return d.text; });
  docs = boostDocs(docs, [], function (d, h) {
    let b = 0;
    if (/(^|\.)gov(\.|$)/.test(h) || /(^|\.)edu(\.|$)/.test(h)) b += 2;
    if (h.indexOf("wikipedia.org") >= 0) b += 0.5;
    return b;
  }).slice(0, 8);
  return {
    context: docs.length ? "Материалы по запросу «" + q + "» (найди среди них первоисточник — самый ранний и официальный; именно его приведи первым и сошлись на него):\n" + docsText(docs, (ctx && ctx.offset) || 0, 1600) : "По запросу «" + q + "» материалы не нашлись.",
    sources: asSources(docs),
    detail: [q.slice(0, 60)],
  };
}

async function exWebsiteMetadata(args) {
  const url = normalizeUrl(args.url);
  if (!url) throw new Error("пустой URL");
  const fh = await fetchHtml(url);
  if (!fh.html) return { context: "Страница " + safeHost(url) + " не открылась (статус " + (fh.status || "нет ответа") + ").", item: { title: safeHost(url), url: url } };
  const html = fh.html;
  const jsonLd = [...new Set([...html.matchAll(/@type["']?\s*:\s*["']([^"']+)["']/g)].slice(0, 8).map(function (m) { return m[1]; }))];
  const canon = (html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || [])[1] || "нет";
  const lang = (html.match(/<html[^>]+lang=["']([^"']+)["']/i) || [])[1] || "не указан";
  const favicon = (html.match(/<link[^>]+rel=["'][^"']*icon["'][^>]*href=["']([^"']+)["']/i) || [])[1] || "нет";
  const lines = [
    "URL: " + fh.finalUrl,
    "Title: " + (htmlTitle(html) || "нет"),
    "Description: " + (htmlMeta(html, "description") || "нет"),
    "Keywords: " + (htmlMeta(html, "keywords") || "нет"),
    "Author: " + (htmlMeta(html, "author") || "нет"),
    "Robots meta: " + (htmlMeta(html, "robots") || "нет"),
    "OpenGraph: title=" + (htmlMeta(html, "og:title") || "—") + ", description=" + (htmlMeta(html, "og:description") || "—") + ", type=" + (htmlMeta(html, "og:type") || "—") + ", site=" + (htmlMeta(html, "og:site_name") || "—") + ", image=" + (htmlMeta(html, "og:image") || "—"),
    "Twitter: card=" + (htmlMeta(html, "twitter:card") || "—") + ", title=" + (htmlMeta(html, "twitter:title") || "—"),
    "Canonical: " + canon,
    "Generator: " + (htmlMeta(html, "generator") || "нет"),
    "Language: " + lang,
    "Опубликовано: " + (htmlMeta(html, "article:published_time") || "нет") + ", изменено: " + (htmlMeta(html, "article:modified_time") || "нет"),
    "JSON-LD типы: " + (jsonLd.length ? jsonLd.join(", ") : "нет"),
    "Favicon: " + favicon,
  ];
  return {
    context: "Метаданные веб-страницы:\n" + lines.join("\n"),
    sources: [{ title: htmlTitle(html) || safeHost(fh.finalUrl), url: fh.finalUrl }],
    item: { title: safeHost(fh.finalUrl), url: fh.finalUrl },
    detail: [htmlTitle(html)].filter(Boolean),
  };
}

async function exLinkExtractor(args) {
  const url = normalizeUrl(args.url);
  if (!url) throw new Error("пустой URL");
  const fh = await fetchHtml(url);
  if (!fh.html) return { context: "Страница " + safeHost(url) + " не открылась.", item: { title: safeHost(url), url: url } };
  let links = extractLinks(fh.html, fh.finalUrl);
  const total = links.length;
  const inN = links.filter(function (l) { return l.internal; }).length;
  const needle = String(args.contains || "").toLowerCase();
  if (needle) links = links.filter(function (l) { return (l.url + " " + l.text).toLowerCase().indexOf(needle) >= 0; });
  const lines = links.slice(0, 60).map(function (l, i) { return (i + 1) + ". " + (l.text || "(без текста)") + " — " + l.url + (l.internal ? " [внутренняя]" : ""); });
  return {
    context: "Ссылки со страницы " + fh.finalUrl + ": всего " + total + (total >= 400 ? "+" : "") + " (внутренних " + inN + ")" + (needle ? ", по фильтру «" + args.contains + "» найдено " + links.length : "") + ".\n" + (lines.join("\n") || "ссылок не нашлось"),
    sources: [{ title: htmlTitle(fh.html) || safeHost(fh.finalUrl), url: fh.finalUrl }],
    item: { title: safeHost(fh.finalUrl), url: fh.finalUrl },
    detail: [total + (total >= 400 ? "+" : "") + " ссылок · внутри " + inN],
  };
}

async function exPageScreenshot(args) {
  const url = normalizeUrl(args.url);
  if (!url) throw new Error("пустой URL");
  const host = safeHost(url);
  const w = Math.max(400, Math.min(2000, parseInt(args.width, 10) || 1200));
  const candidates = [
    "https://s.wordpress.com/mshots/v1/" + encodeURIComponent(url) + "?w=" + w,
    "https://image.thum.io/get/width/" + w + "/" + url,
  ];
  for (const shot of candidates) {
    try {
      const r = await fetch(shot, { headers: { "User-Agent": UA }, signal: timeoutSignal(15000) });
      const ct = r.headers.get("content-type") || "";
      try { if (r.body) await r.body.cancel(); } catch (e) { /* тело не нужно */ }
      if (r.ok && /image\//i.test(ct)) {
        return {
          context: "Скриншот страницы " + host + " готов (картинка — в ленте активности). В ответе уместно встроить его: ![Скриншот страницы " + host + "](" + shot + ")",
          sources: [{ title: "Скриншот: " + host, url: url }],
          images: [{ title: "Скриншот страницы " + host, url: url, image: shot, thumb: shot }],
          item: { title: host, url: url },
          detail: [host + " · " + w + "px"],
        };
      }
    } catch (e) { /* следующий сервис скриншотов */ }
  }
  return { context: "Скриншот страницы " + host + " сейчас не создался (сервисы скриншотов недоступны). Сама страница: " + url, item: { title: host, url: url } };
}

function hashText(x) { let h = 5381; for (let i = 0; i < x.length; i++) h = ((h << 5) + h + x.charCodeAt(i)) | 0; return (h >>> 0).toString(16); }
async function exWebsiteMonitor(env, args) {
  const url = normalizeUrl(args.url);
  if (!url) throw new Error("пустой URL");
  const fh = await fetchHtml(url);
  if (!fh.html) return { context: "Страница " + safeHost(url) + " не открылась — проверить изменения не удалось.", item: { title: safeHost(url), url: url } };
  const title = htmlTitle(fh.html);
  const excerpt = stripTags(fh.html).replace(/\s+/g, " ").slice(0, 3000);
  const hash = hashText(excerpt);
  const now = Date.now();
  const base = { title: title, url: fh.finalUrl };
  if (!env || !env.DB) return { context: "Текущий снимок страницы " + fh.finalUrl + " не сохранён: серверное хранилище недоступно в этом окружении. Заголовок: " + (title || "нет") + ". Контрольная сумма текста: " + hash + ".", item: base, detail: ["сумма " + hash] };
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS yama_monitors (url TEXT PRIMARY KEY, hash TEXT NOT NULL, title TEXT, excerpt TEXT, ts INTEGER NOT NULL)").run();
  const prev = await env.DB.prepare("SELECT hash, title, excerpt, ts FROM yama_monitors WHERE url = ?").bind(fh.finalUrl).first();
  await env.DB.prepare("INSERT OR REPLACE INTO yama_monitors (url, hash, title, excerpt, ts) VALUES (?, ?, ?, ?, ?)").bind(fh.finalUrl, hash, title, excerpt.slice(0, 1200), now).run();
  if (!prev) return { context: "Первый снимок страницы сохранён для мониторинга: " + fh.finalUrl + "\nЗаголовок: " + (title || "нет") + "\nКонтрольная сумма текста: " + hash + ". При следующей проверке скажу, что изменилось.", item: base, detail: ["первый снимок · " + hash] };
  const prevDate = new Date(prev.ts || now).toISOString().slice(0, 16).replace("T", " ");
  if (prev.hash === hash) return { context: "Изменений на странице нет: текст тот же, что при прошлой проверке (" + prevDate + "). Заголовок: " + (title || "нет") + ".", item: base, detail: ["без изменений · с " + prevDate] };
  return { context: "Страница изменилась с прошлой проверки (" + prevDate + "):\nЗаголовок был: " + (prev.title || "—") + "\nЗаголовок стал: " + (title || "—") + "\nБыло в начале текста: " + String(prev.excerpt || "").slice(0, 240) + "\nСтало в начале текста: " + excerpt.slice(0, 240) + "\nКонтрольная сумма: было " + prev.hash + ", стало " + hash + ".", item: base, detail: ["есть изменения · с " + prevDate] };
}

async function exDomainLookup(args) {
  let d = String(args.domain || args.url || "").trim().toLowerCase();
  if (!d) throw new Error("не указан домен");
  d = d.replace(/^https?:\/\//, "").split(/[/?#]/)[0].replace(/^www\./, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d)) throw new Error("некорректный домен: " + d);
  let rdap = null;
  try {
    const r = await fetch("https://rdap.org/domain/" + encodeURIComponent(d), { headers: { "User-Agent": UA, "Accept": "application/rdap+json, application/json" }, signal: timeoutSignal(10000) });
    if (r.ok) rdap = await r.json().catch(function () { return null; });
  } catch (e) { /* DNS ниже всё равно даст картину */ }
  const ev = {};
  ((rdap && rdap.events) || []).forEach(function (e) { if (e && e.eventAction) ev[e.eventAction] = String(e.eventDate || "").slice(0, 10); });
  let registrar = "";
  try {
    const ents = (rdap && rdap.entities) || [];
    for (const en of ents) {
      if (((en && en.roles) || []).indexOf("registrar") >= 0) {
        const vc = en.vcardArray && en.vcardArray[1];
        if (Array.isArray(vc)) { const fn = vc.find(function (x) { return x && x[0] === "fn"; }); if (fn) registrar = String(fn[3] || ""); }
        break;
      }
    }
  } catch (e) { /* регистратор необязателен */ }
  const dnsRes = await Promise.all([dnsLookup(d, "A"), dnsLookup(d, "AAAA"), dnsLookup(d, "CNAME"), dnsLookup(d, "NS"), dnsLookup(d, "MX"), dnsLookup(d, "TXT")]);
  const lines = [
    "Домен: " + d,
    "Статус: " + (((rdap && rdap.status) || []).join(", ") || "нет данных RDAP"),
    "Зарегистрирован: " + (ev.registration || "нет данных") + ", последнее изменение: " + (ev["last changed"] || "нет данных") + ", истекает: " + (ev.expiration || "нет данных"),
    "Регистратор: " + (registrar || "не указан в RDAP"),
    "DNS A: " + (dnsRes[0].join(", ") || "нет") + "; AAAA: " + (dnsRes[1].join(", ") || "нет") + "; CNAME: " + (dnsRes[2].join(", ") || "нет"),
    "NS: " + (dnsRes[3].join(", ") || "нет"),
    "MX: " + (dnsRes[4].join(", ") || "нет"),
    "TXT (первые записи): " + (dnsRes[5].slice(0, 2).join(" | ") || "нет"),
  ];
  return {
    context: "Общедоступная информация о домене " + d + ":\n" + lines.join("\n"),
    sources: [{ title: "Домен " + d, url: "https://rdap.org/domain/" + d }],
    item: { title: d, url: "https://rdap.org/domain/" + d },
    detail: [d + (registrar ? " · " + registrar : "")],
  };
}

function chunkText(text, max) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.4) cut = rest.lastIndexOf(". ", max);
    if (cut < max * 0.4) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest.trim()) out.push(rest.trim());
  return out.slice(0, 7);
}
async function exWebTranslate(args) {
  const url = normalizeUrl(args.url);
  if (!url) throw new Error("пустой URL");
  const got = await fetchPageText(url, "", 6000);
  if (!got.text) return { context: "Страница " + safeHost(url) + " не открылась — переводить нечего.", item: { title: safeHost(url), url: url } };
  const src = /[а-яё]/i.test(got.text) ? "ru" : "en";
  const toArg = String(args.to || "").toLowerCase();
  const dst = toArg === "ru" || toArg === "en" ? toArg : (src === "ru" ? "en" : "ru");
  if (src === dst) return { context: "Страница уже на языке " + src + " — перевод не требуется. Фрагмент: " + got.text.slice(0, 400), sources: [{ title: safeHost(url), url: url }], item: { title: safeHost(url), url: url } };
  const chunks = chunkText(got.text.replace(/\n{2,}/g, "\n"), 650);
  const parts = [];
  for (const ch of chunks) {
    try { parts.push(await translateTextApi(ch, src, dst)); }
    catch (e) { parts.push("[перевод прерван: сервис временно недоступен]"); break; }
  }
  return {
    context: "Перевод страницы " + url + " (" + src + "→" + dst + "):\n" + parts.join("\n").slice(0, 6000),
    sources: [{ title: safeHost(url), url: url }],
    item: { title: safeHost(url), url: url },
    detail: [src + "→" + dst + " · " + safeHost(url)],
  };
}

async function exWebCompare(args, ctx) {
  const urls = (Array.isArray(args.urls) ? args.urls : [args.url, args.url2]).map(normalizeUrl).filter(Boolean).slice(0, 4);
  if (urls.length < 2) throw new Error("нужны минимум два адреса (urls)");
  const q = String(args.query || (ctx && ctx.query) || "");
  const got = await Promise.all(urls.map(async function (u) {
    try { const g = await fetchPageText(u, q, 2200); return { url: u, text: g.text }; }
    catch (e) { return { url: u, text: "" }; }
  }));
  const docs = got.filter(function (g) { return g.text; }).map(function (g) { return { title: safeHost(g.url), url: g.url, text: g.text }; });
  return {
    context: docs.length ? "Сравнение информации с разных сайтов" + (q ? " по запросу «" + q + "»" : "") + ":\n" + docsText(docs, (ctx && ctx.offset) || 0, 2200) : "Ни одну из страниц прочитать не удалось.",
    sources: asSources(docs),
    detail: [urls.map(safeHost).join(" · ")],
  };
}

async function exBrowserNavigate(args, ctx) {
  const start = normalizeUrl(args.url);
  if (!start) throw new Error("пустой URL");
  const q = String(args.query || "");
  const linkArg = String(args.link === undefined || args.link === null ? "" : args.link).trim();
  let target = start, linkUsed = null;
  if (linkArg) {
    const fh = await fetchHtml(start);
    if (!fh.html) return { context: "Страница " + safeHost(start) + " не открылась — переходить некуда.", item: { title: safeHost(start), url: start } };
    const links = extractLinks(fh.html, fh.finalUrl);
    if (/^\d+$/.test(linkArg)) linkUsed = links[parseInt(linkArg, 10)] || null;
    else { const low = linkArg.toLowerCase(); linkUsed = links.find(function (l) { return (l.text + " " + l.url).toLowerCase().indexOf(low) >= 0; }) || null; }
    if (!linkUsed) return {
      context: "На странице " + fh.finalUrl + " ссылка «" + linkArg + "» не нашлась. Всего ссылок: " + links.length + ". Первые: " + links.slice(0, 10).map(function (l, i) { return i + ": " + (l.text || l.url); }).join("; "),
      item: { title: safeHost(fh.finalUrl), url: fh.finalUrl },
      detail: [safeHost(fh.finalUrl)],
    };
    target = linkUsed.url;
  }
  const got = await fetchPageText(target, q || (ctx && ctx.query) || "", 3200);
  if (!got.text) return { context: "Страница " + safeHost(target) + " не открылась.", item: { title: safeHost(target), url: target } };
  const doc = { title: safeHost(target), url: target, text: got.text };
  let extra = "";
  if (!linkArg) {
    const fh2 = await fetchHtml(target, 7000);
    if (fh2.html) {
      const links2 = extractLinks(fh2.html, fh2.finalUrl || target);
      extra = "\nСсылки на этой странице (для перехода через link): " + links2.slice(0, 15).map(function (l, i) { return i + ": " + (l.text || l.url); }).join("; ");
    }
  }
  return {
    context: (linkUsed ? "Перешёл по ссылке «" + (linkUsed.text || linkUsed.url) + "»: " + start + " → " + target + "\n" : "Открыта страница: " + target + "\n") + docsText([doc], (ctx && ctx.offset) || 0, 3200) + extra,
    sources: asSources([doc]),
    item: { title: safeHost(target), url: target },
    detail: [safeHost(start) + (linkUsed ? " → " + safeHost(target) : "")],
  };
}

/* ---------- диспетчер ---------- */
for (const [n, t] of Object.entries(EXTRA)) TOOL_FEED[n] = { kind: "analyze", ru: [t[0], t[0]], en: [n, n] };
for (const sk of CODE_SKILLS) TOOL_FEED[sk.name] = {
  kind: (sk.runner || sk.name === "api_tester") ? "bash" : "analyze",
  ru: [sk.ru, sk.ru], en: [sk.en, sk.en],
};

export async function runTool(env, name, args, ctx) {
  const a = args || {};
  if (Object.hasOwn(EXTRA, name)) return runExtra(name, a);
  if (Object.hasOwn(CODE_SKILLS_BY_NAME, name)) {
    const sk = CODE_SKILLS_BY_NAME[name];
    if (sk.runner) return exRunCode({ language: sk.runner, code: a.code ?? a.source ?? "" });
    return runCodeSkill(env, name, a);
  }
  switch (name) {
    case "web_search": return exWebSearch(a, ctx);
    case "fetch_page": case "open_url": case "read_webpage": return exFetch(a, ctx);
    case "url_analyzer": return exUrlAnalyzer(a);
    case "site_search": return exSiteSearch(a, ctx);
    case "video_search": return exVideoSearch(a, ctx);
    case "fact_checker": return exFactCheck(a, ctx);
    case "source_finder": return exSourceFinder(a, ctx);
    case "website_metadata": return exWebsiteMetadata(a);
    case "link_extractor": return exLinkExtractor(a);
    case "page_screenshot": return exPageScreenshot(a);
    case "website_monitor": return exWebsiteMonitor(env, a);
    case "domain_lookup": return exDomainLookup(a);
    case "web_translate": return exWebTranslate(a);
    case "web_compare": return exWebCompare(a, ctx);
    case "browser_navigate": return exBrowserNavigate(a, ctx);
    case "weather": return exWeather(a, ctx);
    case "fx_rates": return exFx(a, ctx);
    case "crypto_price": return exCrypto(a, ctx);
    case "news_feed": return exNews(a, ctx);
    case "deep_search": return exDeepSearch(a, ctx);
    case "image_search": return exImageSearch(a, ctx);
    case "reverse_image": return exReverse(a, ctx);
    case "calc": return exCalc(a);
    case "translate": return exTranslate(a);
    case "run_code": return exRunCode(a);
    case "create_file": return exCreateFile(env, a, ctx);
    case "read_file": return exReadFile(env, a, ctx);
    case "edit_file": return exEditFile(env, a, ctx);
    case "list_files": return exListFiles(env, a, ctx);
    case "delete_file": return exDeleteFile(env, a, ctx);
    default: throw new Error("неизвестный инструмент: " + name);
  }
}
