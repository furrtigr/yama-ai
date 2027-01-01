// Yama AI — прямые вызовы провайдеров собственными ключами.
// Здесь только сеть и форматы; выбор модели и маршрут — в agent.js.
import { recordUsage } from "./usage.js";

export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
export const KEY_ENV = { groq: "GROQ_API_KEYS", google: "GOOGLE_API_KEYS", openrouter: "OPENROUTER_API_KEYS", pollinations: "POLLINATIONS_API_KEYS", arena: "ARENA_API_KEYS" };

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
  const t = withTimeout(30000);
  try {
    const body = {
      model: model,
      messages: oaMessages(system, messages, withImages),
      temperature: temperature,
      max_tokens: 3000,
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
    const genCfg = { temperature: temperature, maxOutputTokens: 4096 };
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
      max_tokens: 3000,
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
      body = { model: model, input: input, max_output_tokens: 3000 };
      if (system) body.instructions = String(system);
    } else {
      url = "https://api.arena.ai/v1/chat/completions";
      body = {
        model: model,
        messages: oaMessages(system, messages, withImages),
        temperature: temperature,
        max_tokens: 3000,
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
};

// Одна модель одного провайдера, все собственные ключи по очереди.
// task: { system, messages, temperature, hasImages, effort }
export async function askDirect(env, waitUntil, tried, prov, model, task) {
  const keys = prov === "cfai" ? (env.AI && typeof env.AI.run === "function" ? ["ai"] : []) : pool(env, KEY_ENV[prov]);
  if (!keys.length) return null;
  if (prov === "cfai" && !CFAI_MODELS.has(model)) return null;
  return tryPool(env, waitUntil, tried, prov, keys, async function (key) {
    let r;
    if (prov === "google") r = await geminiChat(key, model, task.system, task.messages, task.temperature, task.effort);
    else if (prov === "cfai") r = await cfaiChat(env, model, task.system, task.messages, task.temperature);
    else if (prov === "arena") r = await arenaChat(key, model, await arenaEndpointFor(key, model), task.system, task.messages, task.temperature, task.hasImages);
    else r = await oaChat(OA_URL[prov], key, model, task.system, task.messages, task.temperature, task.hasImages && prov === "openrouter",
      prov === "openrouter" ? { "HTTP-Referer": "https://yama-ai.pages.dev", "X-Title": "Yama AI" } : null, task.effort);
    r.model = model;
    return r;
  });
}
