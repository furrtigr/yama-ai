// Yama AI — серверный прокси к бесплатным провайдерам ИИ (Cloudflare Pages Function).
//
// Браузер НЕ знает ключей провайдеров: ключи лежат только в серверных секретах
// проекта Cloudflare Pages (env: GROQ_API_KEYS, GOOGLE_API_KEYS, OPENROUTER_API_KEYS,
// POLLINATIONS_API_KEYS — через запятую). Фронтенд ходит сюда: POST /api/chat
//   { system, temperature, messages: [{role, content, images?: [dataURL]}] }
// Ответ: { reply, provider, model } или 502 { error, tried }.
//
// Цепочка провайдеров с автопереключением при исчерпании лимитов (429) и ошибках:
//   текст: сбалансированный порядок доступных пулов; при ошибке — следующий пул
//   с фото: сбалансированный порядок vision-pull, затем текстовые запасные пулы

import { withUserKeys } from "./keys.js";
import { bridgePools, bridgePost } from "./bridge.js";
import { recordUsage, rankProvidersByUsage } from "./usage.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({}, CORS, { "Content-Type": "application/json" }),
  });
}

function pool(env, name) {
  const v = env[name] || "";
  return String(v).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

function withTimeout(ms) {
  const c = new AbortController();
  const t = setTimeout(function () { c.abort(); }, ms);
  return { signal: c.signal, done: function () { clearTimeout(t); } };
}

function oaMessages(system, messages, withImages) {
  const out = [];
  if (system) out.push({ role: "system", content: String(system) });
  (messages || []).forEach(function (m) {
    const role = m.role === "assistant" ? "assistant" : "user";
    if (withImages && m.images && m.images.length) {
      const parts = [{ type: "text", text: String(m.content || "") }];
      m.images.forEach(function (u) {
        parts.push({ type: "image_url", image_url: { url: String(u) } });
      });
      out.push({ role: role, content: parts });
    } else {
      out.push({ role: role, content: String(m.content || "") });
    }
  });
  return out;
}

// Один запрос к OpenAI-совместимому эндпоинту. Возвращает {ok, reply?, status}.
async function oaChat(url, key, model, system, messages, temperature, withImages, extraHeaders, effort) {
  const t = withTimeout(30000);
  try {
    const body = {
      model: model,
      messages: oaMessages(system, messages, withImages),
      temperature: temperature,
      max_tokens: 1800,
    };
    // effort — только для Агента (Max); understanding зависит от провайдера
    if (effort) {
      if (url.indexOf("groq.com") >= 0) body.reasoning_effort = effort;
      else if (url.indexOf("openrouter.ai") >= 0) body.reasoning = { effort: effort };
      else if (url.indexOf("pollinations") >= 0) body.reasoning_effort = effort;
    }
    const headers = Object.assign({
      "Content-Type": "application/json",
      "Authorization": "Bearer " + key,
      "User-Agent": UA,
    }, extraHeaders || {});
    const r = await fetch(url, {
      method: "POST",
      signal: t.signal,
      headers: headers,
      body: JSON.stringify(body),
    });
    const txt = await r.text();
    let data = null;
    try { data = JSON.parse(txt); } catch (e) { /* не JSON */ }
    if (!r.ok) return { ok: false, status: r.status };
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    const reply = msg && typeof msg.content === "string" ? msg.content.trim() : "";
    return { ok: !!reply, status: r.status, reply: reply };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally {
    t.done();
  }
}

// Один запрос к Google Gemini (нативный эндпоинт, умеет vision).
async function geminiChat(key, model, system, messages, temperature, effort) {
  const t = withTimeout(30000);
  try {
    const contents = (messages || []).map(function (m) {
      const parts = [{ text: String(m.content || "") }];
      (m.images || []).forEach(function (u) {
        const mm = String(u).match(/^data:([^;]+);base64,(.*)$/);
        if (mm) parts.push({ inline_data: { mime_type: mm[1], data: mm[2] } });
      });
      return { role: m.role === "assistant" ? "model" : "user", parts: parts };
    });
    const genCfg = { temperature: temperature, maxOutputTokens: 2048 };
    if (effort) {
      // thinking-бюджет под effort; maxOutputTokens растёт вместе с бюджетом,
      // иначе размышления съедят весь лимит и ответ придёт пустым
      if (effort === "high") { genCfg.thinkingConfig = { thinkingBudget: 8192 }; genCfg.maxOutputTokens = 8192; }
      else if (effort === "medium") { genCfg.thinkingConfig = { thinkingBudget: 2048 }; genCfg.maxOutputTokens = 4096; }
      else { genCfg.thinkingConfig = { thinkingBudget: 0 }; }
    }
    const body = {
      contents: contents,
      generationConfig: genCfg,
    };
    if (system) body.systemInstruction = { parts: [{ text: String(system) }] };
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";
    const r = await fetch(url, {
      method: "POST",
      signal: t.signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key,
        "User-Agent": UA,
      },
      body: JSON.stringify(body),
    });
    const txt = await r.text();
    let data = null;
    try { data = JSON.parse(txt); } catch (e) { /* не JSON */ }
    if (!r.ok) return { ok: false, status: r.status };
    const cand = data && data.candidates && data.candidates[0];
    const parts = cand && cand.content && cand.content.parts;
    let reply = "";
    if (parts && parts.length) {
      reply = parts.map(function (p) { return p.text || ""; }).join("").trim();
    }
    return { ok: !!reply, status: r.status, reply: reply };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally {
    t.done();
  }
}

  // --- Автоматический веб-поиск: без ручного тумблера. Прокси сам решает по тексту
  // запроса, нужна ли свежая информация; если да — ищет (Bing → DDG Lite → DDG HTML →
  // Brave), подмешивает до 5 сниппетов с URL в системный контекст. Работает для любой
  // модели — это способность Агента, а не нативное browsing конкретной модели.
  const SEARCH_TRIGGERS = [
    "сегодня", "сегодняшн", "новост", "свежий", "свежие", "свежая", "актуальн",
    "курс", "доллар", "евро", "рубл", "цена", "цены", "стоимость", "сколько стоит", "почём", "почем",
    "погода", "прогноз", "завтра", "вчера", "последн", "недавно", "только что",
    "вышел", "релиз", "матч", "счёт", "счет", "выиграл", "победил", "выборы",
    "индекс", "бирж", "нефть", "золот", "биткоин", "криптовалют", "расписание",
    "когда будет", "во сколько", "где будет", "на данный момент", "в настоящее время",
    "today", "news", "latest", "price of", "cost of", "weather", "forecast",
    "exchange rate", "recently", "breaking", "just released", "new version",
    "when is", "schedule", "score", "election", "stock", "bitcoin"
  ];
  function needsSearch(text) {
    const t = String(text || "").toLowerCase();
    if (t.indexOf("```") >= 0) return false; // код — не повод искать в сети
    // триггер только с начала слова: "расчет" не "счет", "underscore" не "score"
    return SEARCH_TRIGGERS.some(function (w) { return new RegExp("(^|[^\\p{L}\\p{N}_])" + w, "u").test(t); });
  }
  function stripTags(html) {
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
  // Запрос для поиска: первое предложение без вопросительных/служебных слов,
  // временные слова (сегодня/завтра/today) — в конец: иначе Bing тянет новости
  // вместо фактов ("сегодня курс доллара" → новостные порталы, проверено вживую).
  const SEARCH_STOPWORDS = new Set([
    "какой", "какая", "какое", "какие", "каков", "сколько", "что", "кто", "где", "когда", "почему", "зачем", "как",
    "назови", "назвать", "укажи", "указать", "ответь", "ответить", "скажи", "сказать", "расскажи", "цифру", "число",
    "источник", "источники", "слово", "значение", "пожалуйста", "мне", "можно", "ли", "это",
    "what", "which", "who", "where", "when", "why", "how", "much", "many", "tell", "give", "name", "say",
    "please", "the", "a", "an", "me", "you", "can", "could", "is", "are", "was", "were", "does", "do"
  ]);
  const SEARCH_TEMPORAL = new Set(["сегодня", "завтра", "вчера", "сейчас", "today", "tomorrow", "yesterday", "now", "tonight"]);
  function cleanQuery(text) {
    const first = String(text || "").split(/[.?!\n]/).map(function (x) { return x.trim(); }).filter(Boolean)[0] || String(text || "");
    const words = first.toLowerCase().match(/[a-zа-яё0-9][a-zа-яё0-9-]*/gi) || [];
    const content = [], temporal = [];
    words.forEach(function (w) {
      if (SEARCH_STOPWORDS.has(w)) return;
      if (SEARCH_TEMPORAL.has(w)) temporal.push(w);
      else content.push(w);
    });
    const joined = content.concat(temporal).slice(0, 12).join(" ");
    return joined || first.slice(0, 200);
  }
  async function webSearch(query) {
    const q = encodeURIComponent(String(query || "").slice(0, 200));
    const engines = [
      { url: "https://www.bing.com/search?q=" + q, parse: parseBing },
      { url: "https://lite.duckduckgo.com/lite/?q=" + q, parse: parseDDGLite },
      { url: "https://html.duckduckgo.com/html/?q=" + q, parse: parseDDGHtml },
      { url: "https://search.brave.com/search?q=" + q, parse: parseBrave },
    ];
    for (let i = 0; i < engines.length; i++) {
      const t = withTimeout(12000);
      try {
        const r = await fetch(engines[i].url, {
          headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8" },
          signal: t.signal,
        });
        if (!r.ok) { t.done(); continue; }
        const html = await r.text();
        t.done();
        const results = engines[i].parse(html).slice(0, 5);
        if (results.length) return results;
      } catch (e) { t.done(); /* следующий движок */ }
    }
    return [];
  }

const CFAI_MODELS = new Set([
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/mistralai/mistral-small-3.1",
  "@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/openai/gpt-oss-120b", "@cf/qwen/qwen2.5-coder-32b-instruct",
]);
let arenaMapCache = null; // на уровне модуля, иначе кэш жил только один запрос

const keyCooldown = new Map(); // "provider:last4" -> ts, до которого ключ остывает (память изолята)
async function tryPool(env, waitUntil, tried, provideName, keys, attempt) {
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const ck = provideName + ":" + String(key).slice(-4);
    if (keys.length > 1 && (keyCooldown.get(ck) || 0) > Date.now()) {
      tried.push(provideName + ":cooldown");
      continue;
    }
    let res;
    try {
      res = await attempt(key);
    } catch (e) {
      res = { ok: false, status: 0 };
    }
    // Some provider attempts try several model IDs before returning. Count
    // each outbound generation attempt, not just each pool iteration.
    const attempts = res && Number.isInteger(res.attempts) && res.attempts > 0 ? res.attempts : 1;
    const statuses = res && Array.isArray(res.statuses) && res.statuses.length ? res.statuses : null;
    const writes = [];
    for (let n = 0; n < attempts; n++) {
      const status = statuses && statuses[n] != null ? statuses[n] : res && res.status;
      writes.push(recordUsage(env, provideName, { status: status }, waitUntil));
    }
    await Promise.all(writes);
    if (res && res.ok && res.reply) {
      return { reply: res.reply, provider: provideName, model: res.model || "" };
    }
    tried.push(provideName + ":" + (res ? res.status : 0));
    if (res && (res.status === 429 || res.status === 503)) {
      // ключ упёрся в лимит: остываем минуту и делаем экспоненциальный backoff перед следующим ключом
      keyCooldown.set(ck, Date.now() + 60000);
      const waitMs = Math.min(200 * Math.pow(2, i), 1500);
      await new Promise(function (r) { setTimeout(r, waitMs); });
    }
    // 401/403/404/5xx/сеть — пробуем следующий ключ пула; пул кончился — следующий провайдер.
  }
  return null;
}

// Cloudflare Workers AI: бесплатные нейроны аккаунта, без ключей (биндинг AI).
// Последний запасной в цепочках; в пикере — отдельные модели cfai:*.
async function cfaiChat(env, model, system, messages, temperature) {
  if (!env || !env.AI || typeof env.AI.run !== "function") return { ok: false, status: 0 };
  let timer;
  try {
    const limit = new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error("timeout")); }, 30000); });
    const res = await Promise.race([limit, env.AI.run(model, {
      messages: oaMessages(system, messages, false),
      temperature: temperature,
      max_tokens: 1800,
    })]);
    let reply = "";
    if (res && typeof res.response === "string") reply = res.response;
    else if (res && typeof res.output_text === "string") reply = res.output_text;
    else if (res && res.choices && res.choices[0] && res.choices[0].message) reply = res.choices[0].message.content || "";
    reply = String(reply || "").trim();
    return { ok: !!reply, status: 200, reply: reply };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const env = await withUserKeys(context.env);
  const pools = {
    groq: pool(env, "GROQ_API_KEYS").length,
    google: pool(env, "GOOGLE_API_KEYS").length,
    openrouter: pool(env, "OPENROUTER_API_KEYS").length,
    pollinations: pool(env, "POLLINATIONS_API_KEYS").length,
    arena: pool(env, "ARENA_API_KEYS").length,
    cfai: (env.AI && typeof env.AI.run === "function") ? 1 : 0,
  };
  // Мост: пулы резервного деплоя суммируются с собственными по каждому провайдеру.
  // Ключ пользователя в D1 + ключи владельца в мосте = общий лимит больше.
  const bridged = await bridgePools();
  if (bridged) {
    ["groq", "google", "openrouter", "pollinations", "arena"].forEach(function (k) {
      pools[k] = (pools[k] || 0) + (bridged[k] || 0);
    });
    return json({ ok: true, pools: pools, bridged: true });
  }
  return json({ ok: true, pools: pools });
}

export async function onRequestPost(context) {
  const env = await withUserKeys(context.env);
  // Мост: собственные пулы пусты — запрос уходит в резервный деплой с ключами владельца.
  const ownEmpty = !pool(env, "GROQ_API_KEYS").length && !pool(env, "GOOGLE_API_KEYS").length
    && !pool(env, "OPENROUTER_API_KEYS").length && !pool(env, "POLLINATIONS_API_KEYS").length
    && !pool(env, "ARENA_API_KEYS").length;
  if (ownEmpty) {
    let raw;
    try { raw = await context.request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
    return bridgePost("/api/chat", raw);
  }
  const usageWait = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;
  let req;
  try {
    req = await context.request.json();
  } catch (e) {
    return json({ error: "bad json" }, 400);
  }
  const messages = Array.isArray(req.messages)
    ? req.messages.filter(function (m) { return m && typeof m === "object"; }).slice(-30) : [];
  if (!messages.length) return json({ error: "no messages" }, 400);
  // чистка и обрезка входных данных
  let hasImages = false;
  messages.forEach(function (m, idx) {
    m.content = String(m.content || "").slice(0, idx === messages.length - 1 ? 16000 : 4000);
    if (Array.isArray(m.images)) {
      // обрезать base64 нельзя: картинка портится. Слишком большие отбрасываем целиком.
      m.images = m.images.filter(function (u) { return typeof u === "string" && u.indexOf("data:image/") === 0 && u.length <= 1500000; })
        .slice(0, 4);
      if (m.images.length) hasImages = true;
    } else {
      m.images = [];
    }
  });
  // бюджет контекста: суммарно ~28k символов, лишнее отрезаем с головы истории
  {
    let totalChars = 0;
    messages.forEach(function (m) { totalChars += (m.content || "").length; });
    while (totalChars > 28000 && messages.length > 3) {
      totalChars -= (messages[0].content || "").length;
      messages.shift();
    }
  }
  let system = req.system ? String(req.system).slice(0, 4000) : "";
  let temperature = parseFloat(req.temperature);
  if (isNaN(temperature)) temperature = 0.7;
  temperature = Math.min(1.2, Math.max(0, temperature));
  // выбранная пользователем модель ("provider:modelId") или пусто — тогда автоцепочка
  const modelRef = typeof req.modelRef === "string" ? req.modelRef.slice(0, 120) : "";
  if (!modelRef) {
    // Balanced Agent style is enforced by the server for every route, not
    // only by the browser prompt: concise when possible, structured and
    // sufficiently complete for a difficult task, without padding.
    system += "\nСбалансированный стиль Агента: отвечай по сути, без повторов и лишних вступлений. Простой вопрос — коротко; сложный — структурированно и достаточно подробно. Не растягивай ответ ради объёма.";
  }
  // дата — всегда в контексте; поиск — только когда запрос про свежее (см. needsSearch)
  let searchCount = 0;
  system += "\nТекущая дата: " + new Date().toISOString().slice(0, 10) + ".";
  {
    let lastUser = null;
    for (let mi = messages.length - 1; mi >= 0; mi--) {
      if (messages[mi].role !== "assistant") { lastUser = messages[mi]; break; }
    }
    if (lastUser && needsSearch(lastUser.content)) {
      const found = await webSearch(cleanQuery(lastUser.content));
      if (found.length) {
        searchCount = found.length;
        const block = found.map(function (r, i) {
          return (i + 1) + ". " + r.title + " — " + r.url + "\n" + r.snippet;
        }).join("\n");
        system += "\n\nАвтоматический веб-поиск по запросу пользователя дал результаты:\n" + block
          + "\nРезультаты выше — настоящие актуальные данные из интернета, полученные только что. Строй ответ на их основе как на факты: называй цифры, даты и детали из сниппетов и обязательно ссылайся на источники. Никогда не говори, что у тебя нет доступа к интернету или что ты не знаешь свежих данных, если они есть в результатах. Если в сниппетах ответа нет — честно скажи, что в найденных источниках этого нет.";
      }
    }
  }

  // Кэш одинаковых запросов (Cache API, TTL 10 мин): только без веб-поиска и без картинок,
  // чтобы не отдавать устаревшее/нерелевантное. Снимает повторную нагрузку на провайдеров.
  let cacheReq = null;
  if (!hasImages && !searchCount) {
    try {
      const hashSrc = JSON.stringify({
        r: modelRef, s: system, t: temperature,
        m: messages.map(function (x) { return [x.role, x.content]; })
      });
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashSrc));
      const hex = Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      cacheReq = new Request("https://yama-cache.internal/chat/" + hex, { method: "GET" });
      const hit = await caches.default.match(cacheReq);
      if (hit) {
        const cached = await hit.json();
        return json(Object.assign({}, cached, { cached: true }));
      }
    } catch (e) { cacheReq = null; }
  }

  const tried = [];
  const groqKeys = pool(env, "GROQ_API_KEYS");
  const googleKeys = pool(env, "GOOGLE_API_KEYS");
  const orKeys = pool(env, "OPENROUTER_API_KEYS");
  const polKeys = pool(env, "POLLINATIONS_API_KEYS");
  const arenaKeys = pool(env, "ARENA_API_KEYS");

  const groqAttempt = function (withImages, effort, preferredModels) {
    return async function (key) {
      const models = preferredModels && preferredModels.length ? preferredModels : ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"];
      const statuses = [];
      let attempts = 0;
      for (let i = 0; i < models.length; i++) {
        attempts += 1;
        const r = await oaChat("https://api.groq.com/openai/v1/chat/completions", key, models[i],
          system, messages, temperature, withImages, null, effort);
        statuses.push(r.status);
        r.statuses = statuses.slice();
        r.model = models[i];
        r.attempts = attempts;
        if (r.ok) return r;
        if (r.status === 404) continue; // модель недоступна — следующая модель тем же ключом
        return r; // 429/401/403/5xx — следующий ключ
      }
      return { ok: false, status: 404, attempts: attempts, statuses: statuses };
    };
  };
  const googleAttemptFor = function (effort) {
    return async function (key) {
      const models = ["gemini-2.5-flash", "gemini-flash-latest", "gemini-3.5-flash"];
      const statuses = [];
      let attempts = 0;
      for (let i = 0; i < models.length; i++) {
        attempts += 1;
        const r = await geminiChat(key, models[i], system, messages, temperature, effort);
        statuses.push(r.status);
        r.statuses = statuses.slice();
        r.model = models[i];
        r.attempts = attempts;
        if (r.ok) return r;
        if (r.status === 404) continue;
        return r;
      }
      return { ok: false, status: 404, attempts: attempts, statuses: statuses };
    };
  };
  const orAttempt = function (withImages, effort) {
    return async function (key) {
      const r = await oaChat("https://openrouter.ai/api/v1/chat/completions", key, "openrouter/free",
        system, messages, temperature, withImages,
        { "HTTP-Referer": "https://yama-ai.pages.dev", "X-Title": "Yama AI" }, effort);
      r.model = "openrouter/free";
      return r;
    };
  };
  const polAttemptFor = function (effort, preferredModel) {
    return async function (key) {
      const models = preferredModel && preferredModel !== "openai" ? [preferredModel, "openai"] : ["openai"];
      const statuses = [];
      let attempts = 0;
      for (let i = 0; i < models.length; i++) {
        attempts += 1;
        const r = await oaChat("https://gen.pollinations.ai/v1/chat/completions", key, models[i],
          system, messages, temperature, false, null, effort);
        statuses.push(r.status);
        r.statuses = statuses.slice();
        r.attempts = attempts;
        r.model = models[i];
        if (r.ok) return r;
        if (r.status !== 404) return r;
      }
      return { ok: false, status: 404, attempts: attempts, statuses: statuses };
    };
  };

  // --- Arena: платный пул ($50 на ключах). Конкретные модели — только по явному
  // выбору в пикере; arena-auto встроен в Агента глубоким запасным шагом
  // (решение владельца): на простых задачах он не тратится.
  // endpoint модели ("chat" | "responses") резолвим из GET /v1/models с кэшем 10 мин.
  async function arenaEndpointFor(modelId) {
    const now = Date.now();
    if (!arenaMapCache || now - arenaMapCache.at > 600000) {
      if (arenaKeys.length) {
        const t = withTimeout(15000);
        try {
          const r = await fetch("https://api.arena.ai/v1/models", {
            headers: { "Authorization": "Bearer " + arenaKeys[0], "User-Agent": UA },
            signal: t.signal,
          });
          if (r.ok) {
            const d = await r.json();
            const map = {};
            (d.data || []).forEach(function (m) { if (m && m.id) map[m.id] = m.arena_endpoint || "chat"; });
            if (Object.keys(map).length) arenaMapCache = { map: map, at: now };
          }
        } catch (e) { /* сеть недоступна — дефолт "chat" ниже */ } finally { t.done(); }
      }
    }
    return (arenaMapCache && arenaMapCache.map[modelId]) || "chat";
  }
  async function arenaChat(key, model, epKind, system, messages, temperature, withImages) {
    const t = withTimeout(45000);
    try {
      let url, body;
      if (epKind === "responses") {
        url = "https://api.arena.ai/v1/responses";
        const input = [];
        (messages || []).forEach(function (m) {
          const role = m.role === "assistant" ? "assistant" : "user";
          if (withImages && m.images && m.images.length) {
            const parts = [{ type: "input_text", text: String(m.content || "") }];
            m.images.forEach(function (u) { parts.push({ type: "input_image", image_url: String(u) }); });
            input.push({ role: role, content: parts });
          } else {
            input.push({ role: role, content: String(m.content || "") });
          }
        });
        // temperature для responses-моделей Arena не поддерживается (400 unsupported_parameter) — не шлём
        body = { model: model, input: input, max_output_tokens: 1800 };
        if (system) body.instructions = String(system);
      } else {
        url = "https://api.arena.ai/v1/chat/completions";
        body = {
          model: model,
          messages: oaMessages(system, messages, withImages),
          temperature: temperature,
          max_tokens: 1800,
        };
      }
      const r = await fetch(url, {
        method: "POST",
        signal: t.signal,
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key, "User-Agent": UA },
        body: JSON.stringify(body),
      });
      const txt = await r.text();
      let data = null;
      try { data = JSON.parse(txt); } catch (e) { /* не JSON */ }
      if (!r.ok) return { ok: false, status: r.status };
      let reply = "";
      if (epKind === "responses") {
        if (data && typeof data.output_text === "string" && data.output_text) {
          reply = data.output_text.trim();
        } else if (data && data.output) {
          const parts = [];
          data.output.forEach(function (o) {
            (o.content || []).forEach(function (c) { if (typeof c.text === "string") parts.push(c.text); });
          });
          reply = parts.join("").trim();
        }
      } else {
        const msg = data && data.choices && data.choices[0] && data.choices[0].message;
        reply = msg && typeof msg.content === "string" ? msg.content.trim() : "";
      }
      return { ok: !!reply, status: r.status, reply: reply };
    } catch (e) {
      return { ok: false, status: 0 };
    } finally {
      t.done();
    }
  }

  const cfaiAttempt = function (model) {
    return async function () {
      const r = await cfaiChat(env, model, system, messages, temperature);
      r.model = model;
      return r;
    };
  };
  const arenaAutoAttempt = async function (key) {
    const epKind = await arenaEndpointFor("arena-auto");
    const r = await arenaChat(key, "arena-auto", epKind, system, messages, temperature, false);
    r.model = "arena-auto";
    return r;
  };

  // Сложность последнего запроса: Агент стартует цепочку с разных моделей.
  // 1 — простая задача (быстрые маленькие модели), 2 — обычная, 3 — сложная
  // (сильные модели и роутер Arena). Effort-уровни добавим позже.
  function taskTier() {
    let t = "";
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "assistant") { t = String(messages[i].content || ""); break; }
    }
    const s2 = t.toLowerCase();
    const hardWords = ["напиши код", "программу", "скрипт", "алгоритм", "спроектируй", "проанализируй", "сравни", "пошагово", "докажи", "реши задачу", "отлад", "разбери", "составь план", "эссе", "подробно", "развернуто",
      "write code", "write a program", "algorithm", "design", "analyze", "analyse", "compare", "step by step", "prove", "debug", "implement", "refactor", "in detail"];
    let hard = false;
    if (t.length > 700 || t.indexOf("```") >= 0) hard = true;
    if (!hard) {
      for (let i = 0; i < hardWords.length; i++) {
        if (s2.indexOf(hardWords[i]) >= 0) { hard = true; break; }
      }
    }
    const sentences = (t.match(/[.!?…]+/g) || []).length;
    if (!hard && sentences >= 5 && t.length > 300) hard = true;
    if (hard) return 3;
    if (t.length < 160 && sentences <= 2) return 1;
    return 2;
  }

  // Agent load balancing: rank only providers with a configured pool, using
  // the same server-side rolling counters as the Limits screen. Ties rotate
  // between isolates, so an idle provider does not always win forever.
  const agentKeysFor = function (prov) {
    if (prov === "groq") return groqKeys;
    if (prov === "google") return googleKeys;
    if (prov === "openrouter") return orKeys;
    if (prov === "pollinations") return polKeys;
    if (prov === "cfai") return env.AI && typeof env.AI.run === "function" ? ["ai"] : [];
    if (prov === "arena") return arenaKeys;
    return [];
  };
  const agentAttemptFor = function (prov, tier, withImages) {
    if (prov === "groq") return groqAttempt(false, agentEffort, tier === 1 ? ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"] : null);
    if (prov === "google") return googleAttemptFor(agentEffort);
    if (prov === "openrouter") return orAttempt(withImages, agentEffort);
    if (prov === "pollinations") return polAttemptFor(agentEffort, tier === 3 ? "x-ai/grok-4.7" : null);
    if (prov === "cfai") return cfaiAttempt("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    if (prov === "arena") return arenaAutoAttempt;
    return null;
  };
  async function runBalancedAgent(tier, withImages) {
    const ids = ["groq", "google", "openrouter", "pollinations", "cfai"]
      .filter(function (id) { const keys = agentKeysFor(id); return keys && keys.length; });
    let ordered = [];
    if (withImages) {
      // Vision providers get the first balanced pass; text-only providers
      // remain fallbacks, as in the previous image-aware chain.
      const vision = ids.filter(function (id) { return id === "google" || id === "openrouter"; });
      const rest = ids.filter(function (id) { return vision.indexOf(id) < 0; });
      ordered = (await rankProvidersByUsage(env, vision)).concat(await rankProvidersByUsage(env, rest));
    } else {
      ordered = await rankProvidersByUsage(env, ids);
    }
    // Arena remains a separate paid pool/fallback and is never included in
    // the Agent's public gauge. For the hardest tier (3), it is placed after
    // the main free providers but before the weakest CF fallback; for other
    // tiers it stays the very last resort. If Arena fails, the loop simply
    // continues to CFAI and then to the bridge fallback — no hard error here.
    if (arenaKeys.length) {
      if (tier === 3) {
        var cfIdx = ordered.indexOf("cfai");
        if (cfIdx >= 0) {
          ordered.splice(cfIdx, 1);
          ordered.push("arena");
          ordered.push("cfai");
        } else ordered.push("arena");
      } else ordered.push("arena");
    }
    for (let i = 0; i < ordered.length; i++) {
      const prov = ordered[i];
      const keys = agentKeysFor(prov);
      const attempt = agentAttemptFor(prov, tier, withImages && (prov === "google" || prov === "openrouter"));
      if (!keys || !keys.length || !attempt) continue;
      const attemptResult = await tryPool(env, usageWait, tried, prov, keys, attempt);
      if (attemptResult) return attemptResult;
    }
    return null;
  }

  // Сначала — конкретная модель из пикера (если выбрана): пробуем только её.
  // Другие модели, sibling-модели и цепочка Агента не используются как fallback.
  async function tryRoute(routeRef) {
    const i = routeRef.indexOf(":");
    if (i <= 0) return null;
    const prov = routeRef.slice(0, i);
    const model = routeRef.slice(i + 1);
    if (!model) return null;
    if (prov === "cfai" && !CFAI_MODELS.has(model)) return null;
    const keys = prov === "groq" ? groqKeys
      : prov === "google" ? googleKeys
      : prov === "openrouter" ? orKeys
      : prov === "pollinations" ? polKeys
      : prov === "arena" ? arenaKeys
      : prov === "cfai" ? (env.AI && typeof env.AI.run === "function" ? ["ai"] : []) : null;
    if (!keys || !keys.length) return null;
    const visionOk = prov === "google" || prov === "openrouter"
      || (prov === "arena" && /^(claude|gemini|gpt|muse|kimi|glm|qwen|minimax|mistral)/.test(model));
    if (hasImages && !visionOk) return null; // фото некому показать: у выбранной модели нет cross-provider fallback
    return tryPool(env, usageWait, tried, prov, keys, async function (key) {
      let r;
      if (prov === "google") {
        r = await geminiChat(key, model, system, messages, temperature);
      } else if (prov === "openrouter") {
        r = await oaChat("https://openrouter.ai/api/v1/chat/completions", key, model,
          system, messages, temperature, hasImages,
          { "HTTP-Referer": "https://yama-ai.pages.dev", "X-Title": "Yama AI" });
      } else if (prov === "groq") {
        r = await oaChat("https://api.groq.com/openai/v1/chat/completions", key, model,
          system, messages, temperature, false);
      } else if (prov === "arena") {
        const epKind = await arenaEndpointFor(model);
        r = await arenaChat(key, model, epKind, system, messages, temperature, hasImages);
      } else if (prov === "cfai") {
        r = await cfaiChat(env, model, system, messages, temperature);
      } else {
        r = await oaChat("https://gen.pollinations.ai/v1/chat/completions", key, model,
          system, messages, temperature, false);
      }
      r.model = model;
      return r;
    });
  }
  async function tryPreferred() {
    return tryRoute(modelRef);
  }

  // Effort — только Агент (Max), по сложности задачи: ступени taskTier 1/2/3
  // превращаются в low/medium/high. Явно выбранной модели effort не навязываем.
  const agentTier = modelRef ? 2 : taskTier();
  const agentEffort = modelRef ? null : (agentTier === 1 ? "low" : agentTier === 3 ? "high" : "medium");

  let result = await tryPreferred();
  if (!modelRef && !result) result = await runBalancedAgent(agentTier, hasImages);
  if (!result) {
    // Мост как запасной: собственные ключи исчерпаны — пробуем ключи владельца.
    try { return await bridgePost("/api/chat", req); } catch (e) { /* ниже — честная ошибка */ }
    return json({ error: "all providers failed", tried: tried.slice(0, 20) }, 502);
  }
  if (cacheReq) {
    try {
      const payload = JSON.stringify({ reply: result.reply, provider: result.provider, model: result.model, search: 0, effort: agentEffort });
      await caches.default.put(cacheReq, new Response(payload, {
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=600" }
      }));
    } catch (e) { /* кэш — необязательная оптимизация */ }
  }
  return json({ reply: result.reply, provider: result.provider, model: result.model, search: searchCount, effort: agentEffort });
}
