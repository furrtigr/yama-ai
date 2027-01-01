// Локальные инструменты Агента (только режим «Авто»): серверные исполнители,
// которые планировщик шагов выбирает под задачу, а лента активности показывает пользователю.
// Каждый инструмент возвращает { context, sources?, item?, detail?, command?, output?, file? }.
import { web, deepWeb, news, weather, rates, crypto, readPage } from "./search.js";
import { searchImages } from "./search-engines.js";
import { UA } from "./providers.js";

export const TOOL_NAMES = ["web_search", "fetch_page", "weather", "fx_rates", "crypto_price", "news_feed", "deep_search", "image_search", "reverse_image", "calc", "translate", "run_code", "create_file"];
export function isToolName(n) { return TOOL_NAMES.indexOf(n) >= 0; }

// Как инструмент выглядит в ленте активности: kind (иконка/ветка клиента) и подписи RU/EN.
export const TOOL_FEED = {
  web_search:   { kind: "search",  ru: ["Ищет в интернете", "Искал в интернете"], en: ["Searching the web", "Searched the web"] },
  fetch_page:   { kind: "fetch",   ru: ["Открывает страницу", "Открыл страницу"], en: ["Opening page", "Opened page"] },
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
  const docs = (await web(queries)).filter(function (d) { return d.text; });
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
async function exFetch(args, ctx) {
  const url = String(args.url || "");
  if (!/^https?:\/\//i.test(url)) throw new Error("нужен корректный http(s) URL");
  const host = safeHost(url);
  const text = await readPage(url, (ctx && ctx.query) || "");
  if (!text) return { context: "Страница " + host + " не открылась или оказалась пустой.", item: { title: host, url: url } };
  const doc = { title: host, url: url, text: text };
  return { context: docsText([doc], (ctx && ctx.offset) || 0), sources: asSources([doc]), item: { title: host, url: url } };
}

/* ---------- deep_search / image_search / reverse_image ---------- */
async function exDeepSearch(args, ctx) {
  const queries = (Array.isArray(args.queries) ? args.queries : []).map(function (x) { return String(x || ""); }).filter(Boolean).slice(0, 5);
  if (!queries.length) throw new Error("пустые поисковые запросы");
  const docs = (await deepWeb(queries)).filter(function (d) { return d.text; });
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
async function exTranslate(args) {
  const text = String(args.text || "").slice(0, 900);
  if (!text.trim()) throw new Error("пустой текст для перевода");
  let to = String(args.to || "").toLowerCase().slice(0, 5);
  const from = String(args.from || "").toLowerCase().slice(0, 5);
  const src = from || (/[а-яё]/i.test(text) ? "ru" : "en");
  const dst = to || (src === "ru" ? "en" : "ru");
  if (src === dst) throw new Error("языки совпадают");
  const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text) + "&langpair=" + encodeURIComponent(src + "|" + dst);
  const r = await fetch(url, { signal: timeoutSignal(8000) });
  const d = await r.json().catch(function () { return null; });
  const tr = d && d.responseData && d.responseData.translatedText ? String(d.responseData.translatedText) : "";
  if (!tr || /MYMEMORY WARNING|QUOTA|INVALID/i.test(tr)) throw new Error("сервис перевода сейчас недоступен (лимит)");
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
    command: langRaw + ": " + firstLine.slice(0, 90),
    output: out || "(пустой вывод)",
  };
}

/* ---------- create_file: файл-артефакт в D1 со скачиванием ---------- */
const FILE_MIME = {
  txt: "text/plain;charset=utf-8", md: "text/markdown;charset=utf-8", csv: "text/csv;charset=utf-8",
  json: "application/json", html: "text/html;charset=utf-8", htm: "text/html;charset=utf-8",
  py: "text/plain;charset=utf-8", js: "text/javascript;charset=utf-8", ts: "text/plain;charset=utf-8",
  sh: "text/plain;charset=utf-8", xml: "text/xml;charset=utf-8", log: "text/plain;charset=utf-8",
};
async function exCreateFile(env, args) {
  if (!env || !env.DB) throw new Error("хранилище файлов недоступно");
  let name = String(args.name || "file.txt").replace(/[\\/:*?"<>|]/g, "_").trim().slice(0, 120);
  if (!name) name = "file.txt";
  const content = String(args.content || "").slice(0, 20000);
  if (!content.trim()) throw new Error("пустое содержимое файла");
  const ext = (name.split(".").pop() || "").toLowerCase();
  const mime = FILE_MIME[ext] || "text/plain;charset=utf-8";
  const id = (typeof crypto !== "undefined" && crypto.randomUUID)
    ? crypto.randomUUID()
    : "f" + Date.now().toString(36) + Math.random().toString(16).slice(2, 14);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS yama_files (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, content TEXT NOT NULL, ts INTEGER NOT NULL)").run();
  await env.DB.prepare("INSERT INTO yama_files (id, name, mime, content, ts) VALUES (?, ?, ?, ?, ?)").bind(id, name, mime, content, Date.now()).run();
  const size = new TextEncoder().encode(content).length;
  return {
    context: "Создан файл «" + name + "» (" + size + " байт). Карточка скачивания уже показана пользователю под ответом — в тексте просто упомяни имя файла, ссылку не пиши.",
    file: { id: id, name: name, mime: mime, size: size },
  };
}

/* ---------- диспетчер ---------- */
export async function runTool(env, name, args, ctx) {
  const a = args || {};
  switch (name) {
    case "web_search": return exWebSearch(a, ctx);
    case "fetch_page": return exFetch(a, ctx);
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
    case "create_file": return exCreateFile(env, a);
    default: throw new Error("неизвестный инструмент: " + name);
  }
}
