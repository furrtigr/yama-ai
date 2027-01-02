// Yama AI — прямые вызовы провайдеров собственными ключами.
// Здесь только сеть и форматы; выбор модели и маршрут — в agent.js.
import { recordUsage, markProviderAuthDown, clearProviderDown } from "./usage.js";

export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
export const KEY_ENV = { groq: "GROQ_API_KEYS", google: "GOOGLE_API_KEYS", openrouter: "OPENROUTER_API_KEYS", pollinations: "POLLINATIONS_API_KEYS", arena: "ARENA_API_KEYS", github: "GITHUB_MODELS_KEYS", sambanova: "SAMBANOVA_API_KEYS", xkiro: "XKIRO_API_KEYS", zenmux: "ZENMUX_API_KEYS", dahl: "DAHL_API_KEYS", zai: "ZAI_API_KEYS", routeway: "ROUTEWAY_API_KEYS", sharellm: "SHARELLM_API_KEYS" };

// Ответ-ошибка вместо генерации (Pollinations стал платным: «your balance» и т.п.).
// Такой текст НЕ является ответом модели — провайдер помечаем неудачей и идём дальше,
// иначе пользователь видит балансную ошибку как «ответ Агента».
const BAD_REPLY_RE = /(more than your balance|complete a quest|enter\.pollinations\.ai|insufficient (?:balance|credits?|funds)|needs about \$[\d.]+ available|payment required|quota exceeded.*top ?up)/i;
export function isBadReply(text) {
  return typeof text === "string" && text.length < 2000 && BAD_REPLY_RE.test(text);
}
function guardReply(r) {
  if (r && r.ok && isBadReply(r.reply)) return { ok: false, status: 402, reply: "" };
  return r;
}

export function pool(env, name) {
  const v = env[name] || "";
  return String(v).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

export function withTimeout(ms) {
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
  const t = withTimeout(60000);
  try {
    const body = {
      model: model,
      messages: oaMessages(system, messages, withImages),
      temperature: temperature,
      max_tokens: 16384,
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

/* ---------- стриминг: SSE-парсер и потоковые варианты провайдеров ---------- */
// Текст из одного SSE-события разных форматов (OA-совместимые, Gemini, Workers AI, Arena Responses).
function sseText(kind, obj) {
  if (!obj || typeof obj !== "object") return "";
  if (kind === "cfai") return typeof obj.response === "string" ? obj.response : "";
  if (kind === "gemini") {
    const c = obj.candidates && obj.candidates[0];
    const parts = c && c.content && c.content.parts;
    if (!parts) return "";
    return parts.filter(function (p) { return p && !p.thought && typeof p.text === "string"; }).map(function (p) { return p.text; }).join("");
  }
  if (kind === "arena-responses" && obj.type === "response.output_text.delta" && typeof obj.delta === "string") return obj.delta;
  const ch = obj.choices && obj.choices[0];
  if (ch) {
    const d = ch.delta || {};
    if (typeof d.content === "string") return d.content;
    if (typeof ch.text === "string") return ch.text;
    if (typeof d.text === "string") return d.text;
  }
  return "";
}

// Текст рассуждений модели из SSE-события (если модель их отдаёт отдельно от ответа).
function sseReasoning(kind, obj) {
  if (!obj || typeof obj !== "object") return "";
  if (kind === "gemini") {
    const c = obj.candidates && obj.candidates[0];
    const parts = c && c.content && c.content.parts;
    if (!parts) return "";
    return parts.filter(function (p) { return p && p.thought && typeof p.text === "string"; }).map(function (p) { return p.text; }).join("");
  }
  if (kind === "arena-responses") {
    if (typeof obj.type === "string" && obj.type.indexOf("reasoning") >= 0 && typeof obj.delta === "string") return obj.delta;
    return "";
  }
  if (kind === "cfai") return "";
  const ch = obj.choices && obj.choices[0];
  if (!ch) return "";
  const d = ch.delta || {};
  if (typeof d.reasoning_content === "string") return d.reasoning_content;
  if (typeof d.reasoning === "string") return d.reasoning;
  if (Array.isArray(d.reasoning_details)) return d.reasoning_details.map(function (x) { return x && typeof x.text === "string" ? x.text : ""; }).join("");
  if (typeof ch.reasoning_content === "string") return ch.reasoning_content;
  if (typeof ch.reasoning === "string") return ch.reasoning;
  return "";
}

// Читает SSE-поток, отдаёт текст кусками в onText(text, reasoning). Пауза потока >60 c — обрыв.
async function pumpSSE(body, kind, onText) {
  if (!body || typeof body.getReader !== "function") throw new Error("no stream body");
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  function handleLine(line) {
    const s = String(line || "").trim();
    if (s.indexOf("data:") !== 0) return null;
    const data = s.slice(5).trim();
    if (!data || data === "[DONE]") return null;
    let obj = null;
    try { obj = JSON.parse(data); } catch (e) { return null; }
    return { text: sseText(kind, obj), reasoning: sseReasoning(kind, obj) };
  }
  try {
    for (;;) {
      let timer = null;
      const chunk = await Promise.race([
        reader.read(),
        new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error("stream idle timeout")); }, 90000); }),
      ]).finally(function () { clearTimeout(timer); });
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 1);
        const t = handleLine(line);
        if (t && (t.text || t.reasoning)) await onText(t.text || "", t.reasoning || "");
      }
    }
    const tail = handleLine(buf);
    if (tail && (tail.text || tail.reasoning)) await onText(tail.text || "", tail.reasoning || "");
  } catch (e) {
    try { await reader.cancel(); } catch (err) { /* уже закрыто */ }
    throw e;
  }
}

function streamSignal() {
  return typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(180000) : withTimeout(180000).signal;
}

// Потоковый OA-вызов. onDelta(text) получает куски; при обрыве после текста возвращает partial.
async function oaChatStream(url, key, model, system, messages, temperature, withImages, extraHeaders, effort, onDelta) {
  let acc = "";
  try {
    const body = {
      model: model,
      messages: oaMessages(system, messages, withImages),
      temperature: temperature,
      max_tokens: 16384,
      stream: true,
    };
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
    const r = await fetch(url, { method: "POST", signal: streamSignal(), headers: headers, body: JSON.stringify(body) });
    if (!r.ok || !r.body) {
      try { await r.text(); } catch (e) { /* тело не нужно */ }
      return { ok: false, status: r.status };
    }
    await pumpSSE(r.body, "oa", async function (t, r) { acc += t || ""; await onDelta(t || "", r || ""); });
    return { ok: !!acc, status: r.status, reply: acc, partial: false };
  } catch (e) {
    if (acc) return { ok: true, status: 200, reply: acc, partial: true };
    return { ok: false, status: 0 };
  }
}

// Один запрос к Google Gemini (нативный эндпоинт, умеет vision).
async function geminiChat(key, model, system, messages, temperature, effort) {
  const t = withTimeout(60000);
  try {
    const contents = (messages || []).map(function (m) {
      const parts = [{ text: String(m.content || "") }];
      (m.images || []).forEach(function (u) {
        const mm = String(u).match(/^data:([^;]+);base64,(.*)$/);
        if (mm) parts.push({ inline_data: { mime_type: mm[1], data: mm[2] } });
      });
      return { role: m.role === "assistant" ? "model" : "user", parts: parts };
    });
    const genCfg = { temperature: temperature, maxOutputTokens: 8192 };
    if (effort) {
      // thinking-бюджет под effort; maxOutputTokens растёт вместе с бюджетом,
      // иначе размышления съедят весь лимит и ответ придёт пустым
      if (effort === "high") { genCfg.thinkingConfig = { thinkingBudget: 8192 }; genCfg.maxOutputTokens = 32768; }
      else if (effort === "medium") { genCfg.thinkingConfig = { thinkingBudget: 2048 }; genCfg.maxOutputTokens = 16384; }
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
      reply = parts.filter(function (p) { return p && !p.thought && typeof p.text === "string"; }).map(function (p) { return p.text; }).join("").trim();
    }
    return { ok: !!reply, status: r.status, reply: reply };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally {
    t.done();
  }
}

// Потоковый Gemini: :streamGenerateContent?alt=sse, thought-части не показываем.
async function geminiChatStream(key, model, system, messages, temperature, effort, onDelta) {
  let acc = "";
  try {
    const contents = (messages || []).map(function (m) {
      const parts = [{ text: String(m.content || "") }];
      (m.images || []).forEach(function (u) {
        const mm = String(u).match(/^data:([^;]+);base64,(.*)$/);
        if (mm) parts.push({ inline_data: { mime_type: mm[1], data: mm[2] } });
      });
      return { role: m.role === "assistant" ? "model" : "user", parts: parts };
    });
    const genCfg = { temperature: temperature, maxOutputTokens: 8192 };
    if (effort) {
      if (effort === "high") { genCfg.thinkingConfig = { thinkingBudget: 8192, includeThoughts: true }; genCfg.maxOutputTokens = 32768; }
      else if (effort === "medium") { genCfg.thinkingConfig = { thinkingBudget: 2048, includeThoughts: true }; genCfg.maxOutputTokens = 16384; }
      else { genCfg.thinkingConfig = { thinkingBudget: 0 }; }
    }
    const body = { contents: contents, generationConfig: genCfg };
    if (system) body.systemInstruction = { parts: [{ text: String(system) }] };
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":streamGenerateContent?alt=sse";
    const r = await fetch(url, {
      method: "POST",
      signal: streamSignal(),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key, "User-Agent": UA },
      body: JSON.stringify(body),
    });
    if (!r.ok || !r.body) {
      try { await r.text(); } catch (e) { /* тело не нужно */ }
      return { ok: false, status: r.status };
    }
    await pumpSSE(r.body, "gemini", async function (t, r) { acc += t || ""; await onDelta(t || "", r || ""); });
    return { ok: !!acc, status: r.status, reply: acc, partial: false };
  } catch (e) {
    if (acc) return { ok: true, status: 200, reply: acc, partial: true };
    return { ok: false, status: 0 };
  }
}

const CFAI_MODELS = new Set([
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/mistralai/mistral-small-3.1",
  "@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/openai/gpt-oss-120b", "@cf/qwen/qwen2.5-coder-32b-instruct",
]);
let arenaMapCache = null; // на уровне модуля, иначе кэш жил только один запрос

const keyCooldown = new Map(); // "provider:last4" -> ts, до которого ключ остывает (память изолята)
async function tryPool(env, waitUntil, tried, provideName, keys, attempt) {
  let allAuth = true, anyAttempt = false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const ck = provideName + ":" + String(key).slice(-4);
    if ((keyCooldown.get(ck) || 0) > Date.now()) {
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
      clearProviderDown(provideName);
      return { reply: res.reply, provider: provideName, model: res.model || "", partial: !!res.partial };
    }
    anyAttempt = true;
    const stList = res && Array.isArray(res.statuses) && res.statuses.length ? res.statuses : [res ? res.status : 0];
    if (!stList.every(function (s) { return s === 401 || s === 402 || s === 403; })) allAuth = false;
    tried.push(provideName + ":" + (res ? res.status : 0));
    if (res && (res.status === 429 || res.status === 503)) {
      // ключ упёрся в лимит: остываем минуту и делаем экспоненциальный backoff перед следующим ключом
      keyCooldown.set(ck, Date.now() + 60000);
      const waitMs = Math.min(200 * Math.pow(2, i), 1500);
      await new Promise(function (r) { setTimeout(r, waitMs); });
    }
    // 401/403/404/5xx/сеть — пробуем следующий ключ пула; пул кончился — следующий провайдер.
  }
  // все ключи подряд отказались по доступу (подписка/бюджет) — автоотключение провайдера
  if (anyAttempt && allAuth) markProviderAuthDown(provideName);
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
      max_tokens: 4096,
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
      body = { model: model, input: input, max_output_tokens: 8192 };
      if (system) body.instructions = String(system);
    } else {
      url = "https://api.arena.ai/v1/chat/completions";
      body = {
        model: model,
        messages: oaMessages(system, messages, withImages),
        temperature: temperature,
        max_tokens: 16384,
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


// Потоковый Workers AI: env.AI.run(..., stream:true) возвращает SSE-поток {"response": "..."}
async function cfaiChatStream(env, model, system, messages, temperature, onDelta) {
  if (!env || !env.AI || typeof env.AI.run !== "function") return { ok: false, status: 0 };
  let acc = "";
  try {
    let timer;
    const limit = new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error("timeout")); }, 30000); });
    const res = await Promise.race([limit, env.AI.run(model, {
      messages: oaMessages(system, messages, false),
      temperature: temperature,
      max_tokens: 4096,
      stream: true,
    })]).finally(function () { clearTimeout(timer); });
    if (res && typeof res.getReader === "function") {
      await pumpSSE(res, "cfai", async function (t, r) { acc += t || ""; await onDelta(t || "", r || ""); });
    } else {
      // модель не отдала поток — один кусок из обычного ответа
      let reply = "";
      if (res && typeof res.response === "string") reply = res.response;
      else if (res && typeof res.output_text === "string") reply = res.output_text;
      else if (res && res.choices && res.choices[0] && res.choices[0].message) reply = res.choices[0].message.content || "";
      reply = String(reply || "");
      if (reply) { acc = reply; await onDelta(reply); }
    }
    return { ok: !!acc, status: 200, reply: acc, partial: false };
  } catch (e) {
    if (acc) return { ok: true, status: 200, reply: acc, partial: true };
    return { ok: false, status: 0 };
  }
}

// Потоковый Arena (chat completions и responses)
async function arenaChatStream(key, model, epKind, system, messages, temperature, withImages, onDelta) {
  let acc = "";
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
      body = { model: model, input: input, max_output_tokens: 8192, stream: true };
      if (system) body.instructions = String(system);
    } else {
      url = "https://api.arena.ai/v1/chat/completions";
      body = {
        model: model,
        messages: oaMessages(system, messages, withImages),
        temperature: temperature,
        max_tokens: 16384,
        stream: true,
      };
    }
    const r = await fetch(url, {
      method: "POST",
      signal: streamSignal(),
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key, "User-Agent": UA },
      body: JSON.stringify(body),
    });
    if (!r.ok || !r.body) {
      try { await r.text(); } catch (e) { /* тело не нужно */ }
      return { ok: false, status: r.status };
    }
    await pumpSSE(r.body, epKind === "responses" ? "arena-responses" : "oa", async function (t, r) { acc += t || ""; await onDelta(t || "", r || ""); });
    return { ok: !!acc, status: r.status, reply: acc, partial: false };
  } catch (e) {
    if (acc) return { ok: true, status: 200, reply: acc, partial: true };
    return { ok: false, status: 0 };
  }
}

// endpoint модели Arena ("chat" | "responses"): GET /v1/models, кэш 10 минут
async function arenaEndpointFor(key, modelId) {
  const now = Date.now();
  if (!arenaMapCache || now - arenaMapCache.at > 600000) {
    const t = withTimeout(15000);
    try {
      const r = await fetch("https://api.arena.ai/v1/models", { headers: { "Authorization": "Bearer " + key, "User-Agent": UA }, signal: t.signal });
      if (r.ok) {
        const map = {};
        ((await r.json()).data || []).forEach(function (m) { if (m && m.id) map[m.id] = m.arena_endpoint || "chat"; });
        if (Object.keys(map).length) arenaMapCache = { map: map, at: now };
      }
    } catch (e) { /* по умолчанию "chat" */ } finally { t.done(); }
  }
  return (arenaMapCache && arenaMapCache.map[modelId]) || "chat";
}

const OA_URL = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  pollinations: "https://gen.pollinations.ai/v1/chat/completions",
  github: "https://models.github.ai/v1/chat/completions",
  sambanova: "https://api.sambanova.ai/v1/chat/completions",
  ovh: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
  xkiro: "https://api.xkiro.com/v1/chat/completions",
  zenmux: "https://zenmux.ai/api/v1/chat/completions",
  dahl: "https://inference.dahl.global/v1/chat/completions",
  zai: "https://api.z.ai/api/paas/v4/chat/completions",
  routeway: "https://api.routeway.ai/v1/chat/completions",
  sharellm: "https://sharellm.net/v1/chat/completions",
};

// Одна модель одного провайдера, все собственные ключи по очереди.
// task: { system, messages, temperature, hasImages, effort }
export async function askDirect(env, waitUntil, tried, prov, model, task) {
  const keys = prov === "cfai" ? (env.AI && typeof env.AI.run === "function" ? ["ai"] : []) : prov === "ovh" ? ["ovh-free"] : pool(env, KEY_ENV[prov]);
  if (!keys.length) return null;
  if (prov === "cfai" && !CFAI_MODELS.has(model)) return null;
  return tryPool(env, waitUntil, tried, prov, keys, async function (key) {
    let r;
    if (prov === "google") r = await geminiChat(key, model, task.system, task.messages, task.temperature, task.effort);
    else if (prov === "cfai") r = await cfaiChat(env, model, task.system, task.messages, task.temperature);
    else if (prov === "arena") r = await arenaChat(key, model, await arenaEndpointFor(key, model), task.system, task.messages, task.temperature, task.hasImages);
    else r = await oaChat(OA_URL[prov], key, model, task.system, task.messages, task.temperature, task.hasImages && (prov === "openrouter" || prov === "xkiro" || prov === "zenmux" || prov === "zai"),
      prov === "openrouter" ? { "HTTP-Referer": "https://yama-ai.pages.dev", "X-Title": "Yama AI" } : null, task.effort);
    r = guardReply(r);
    r.model = model;
    return r;
  });
}

// Потоковый вариант askDirect: куски уходят в onDelta по ходу генерации.
// Если поток оборвался после первых кусков — возвращается частичный ответ (partial).
export async function askDirectStream(env, waitUntil, tried, prov, model, task, onDelta) {
  const keys = prov === "cfai" ? (env.AI && typeof env.AI.run === "function" ? ["ai"] : []) : prov === "ovh" ? ["ovh-free"] : pool(env, KEY_ENV[prov]);
  if (!keys.length) return null;
  if (prov === "cfai" && !CFAI_MODELS.has(model)) return null;
  return tryPool(env, waitUntil, tried, prov, keys, async function (key) {
    let r;
    if (prov === "google") r = await geminiChatStream(key, model, task.system, task.messages, task.temperature, task.effort, onDelta);
    else if (prov === "cfai") r = await cfaiChatStream(env, model, task.system, task.messages, task.temperature, onDelta);
    else if (prov === "arena") r = await arenaChatStream(key, model, await arenaEndpointFor(key, model), task.system, task.messages, task.temperature, task.hasImages, onDelta);
    else r = await oaChatStream(OA_URL[prov], key, model, task.system, task.messages, task.temperature, task.hasImages && (prov === "openrouter" || prov === "xkiro" || prov === "zenmux" || prov === "zai"),
      prov === "openrouter" ? { "HTTP-Referer": "https://yama-ai.pages.dev", "X-Title": "Yama AI" } : null, task.effort, onDelta);
    r = guardReply(r);
    r.model = model;
    return r;
  });
}
