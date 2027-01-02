// Server-side provider limits and aggregate request counters.
// Only numeric usage data leaves this module; provider credentials and prompts do not.

export const PROVIDER_DEFAULTS = {
  groq: {
    name: "Groq",
    rpm: 10,
    rpd: 100,
    dayMode: "rolling",
    dayEstimate: true,
    source: "public",
    note: "Public baseline for listed free models; exact organization/model limits and RPD reset are in Groq console"
  },
  google: {
    name: "Google AI Studio",
    rpm: null,
    rpd: null,
    dayMode: "pacific",
    source: "public",
    note: "Exact limits vary by project, model and usage tier; visible in Google AI Studio"
  },
  openrouter: {
    name: "OpenRouter :free",
    rpm: 20,
    rpd: 50,
    dayMode: "utc",
    source: "public",
    note: "Free variants: 20 RPM and 50 RPD; 1000 RPD after buying credits"
  },
  pollinations: {
    name: "Pollinations",
    rpm: 20,
    rpd: 2000,
    dayMode: "rolling",
    source: "public",
    note: "Shared zero-price pool: 20 RPM and 2000 per rolling 24 hours; a model can be lower"
  },
  cfai: {
    name: "Cloudflare Workers AI",
    rpm: 300,
    imageRpm: 720,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "Text generation baseline: 300 RPM; text-to-image: 720 RPM; paid models differ; neurons are not requests"
  },
  arena: {
    name: "Arena",
    rpm: 4800,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "4800 RPM per account (rate ceiling, not a quota); no public daily cap — spend is bounded by balance"
  },
  github: {
    name: "GitHub Models",
    rpm: 15,
    rpd: 150,
    dayMode: "utc",
    source: "public",
    note: "Free tier with a GitHub account; per-model limits vary (roughly 15 RPM / 150 RPD for small models). PAT with models:read goes in Keys"
  },
  sambanova: {
    name: "SambaNova Cloud",
    rpm: 20,
    rpd: 20,
    dayMode: "rolling",
    source: "public",
    note: "Free tier while no payment method is linked: 20 RPM, 20 requests and 200K tokens per day per model; each key adds its own allowance"
  },
  ovh: {
    name: "OVHcloud AI Endpoints",
    rpm: 2,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "Keyless emergency pool: 2 requests/min per IP per model, hosted in Europe; no day cap published"
  },
  xkiro: {
    name: "XKiro",
    rpm: 20,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "Free plan: 45 free models, no card needed (Grok 4.7, Qwen3.8 Max/Omni Flash, Qwen3 Coder Plus verified live); daily allowance on the plan, exact limits not published"
  },
  zenmux: {
    name: "ZenMux",
    rpm: 20,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "Free models verified live: z-ai/glm-4.6v-flash-free (vision) and z-ai/glm-4.7-flash-free (rate-limited); aggregator limits not published"
  },
  dahl: {
    name: "Dahl Inference",
    rpm: 20,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "100M tokens free per key (one-time grant; keys need allocated balance); MiniMax-M2.7 verified live, DeepSeek/GLM models concurrency-limited on free accounts"
  },
  zai: {
    name: "Z.ai (GLM)",
    rpm: 20,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "GLM Flash models free on the platform (community concurrency); GLM-4.6V-Flash verified live on all 3 owner keys, GLM-4.7-Flash currently overloaded"
  },
  routeway: {
    name: "Routeway",
    rpm: 20,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "Only :free models are routed (Gemma 4 26B A4B :free variants verified live on both owner keys); the other 180+ models are paid"
  },
  sharellm: {
    name: "ShareLLM",
    rpm: 20,
    rpd: null,
    dayMode: "rolling",
    source: "public",
    note: "Shared-quota marketplace; tokens are route-scoped - deepseek-v4-flash/glm-5.3-flash/kimi-k3 verified on the pool's first key, sensenova-6.8-flash-lite on the rest; pool tries each key"
  }
};

export const PROVIDER_IDS = Object.keys(PROVIDER_DEFAULTS);
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 31 * DAY_MS;

// Жёсткий кап авто-Aren'ы: не больше N запросов за скользящие 30 дней в автоматическом
// маршруте Агента. Настраивается переменной ARENA_AUTO_CAP_MONTH (production и preview);
// пустое/нечисловое значение = дефолт ниже. Явный выбор модели Arena пользователем кап не затрагивает.
export const ARENA_AUTO_CAP_DEFAULT = 1000;

export function arenaAutoCap(env) {
  const n = Number(env && env.ARENA_AUTO_CAP_MONTH);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : ARENA_AUTO_CAP_DEFAULT;
}

// Автовыключение провайдера: если все ключи пула подряд получили 401/402/403
// (нет подписки/бюджета/доступа), провайдер остывает 10 минут — автоматическая
// цепочка его пропускает. Ручной выбор модели по-прежнему пробует ключи.
const providerDownUntil = new Map();
export function markProviderAuthDown(prov, ms) { providerDownUntil.set(prov, Date.now() + (ms || 600000)); }
export function clearProviderDown(prov) { providerDownUntil.delete(prov); }
export function isProviderDown(prov) { return (providerDownUntil.get(prov) || 0) > Date.now(); }
export function providerDownSec(prov) { const left = (providerDownUntil.get(prov) || 0) - Date.now(); return left > 0 ? Math.ceil(left / 1000) : 0; }
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const schemaPromises = new Map();
const liveCache = new Map();
const livePromises = new Map();
let cleanupAt = 0;
let loadCursor = 0;

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function positiveOrNull(value) {
  const n = numberOrNull(value);
  return n > 0 ? n : null;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, value));
}

function pool(env, name) {
  return String((env && env[name]) || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

// Единый справочник пулов для доступности и расчёта лимитов.
const POOL_ENV = {
  groq: "GROQ_API_KEYS", google: "GOOGLE_API_KEYS", openrouter: "OPENROUTER_API_KEYS",
  pollinations: "POLLINATIONS_API_KEYS", arena: "ARENA_API_KEYS", github: "GITHUB_MODELS_KEYS",
  sambanova: "SAMBANOVA_API_KEYS", xkiro: "XKIRO_API_KEYS", zenmux: "ZENMUX_API_KEYS", dahl: "DAHL_API_KEYS", zai: "ZAI_API_KEYS", routeway: "ROUTEWAY_API_KEYS", sharellm: "SHARELLM_API_KEYS"
};

function keyFor(env, provider) {
  return pool(env, POOL_ENV[provider] || "")[0] || "";
}

function providerPoolConfigured(env, id) {
  if (id === "cfai") return !!(env && env.AI && typeof env.AI.run === "function");
  if (id === "ovh") return true;
  return !!(env && POOL_ENV[id] && pool(env, POOL_ENV[id]).length);
}

function utcDayStart(now) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

// Google resets RPD at midnight Pacific, including daylight-saving changes.
function pacificDayStart(now) {
  try {
    const dateFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit"
    });
    const parts = dateFormatter.formatToParts(new Date(now));
    const get = function (type) { return Number((parts.find(function (p) { return p.type === type; }) || {}).value); };
    const year = get("year"), month = get("month"), day = get("day");
    const localMidnight = Date.UTC(year, month - 1, day);
    const offsetFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    });
    function offsetAt(timestamp) {
      const p = offsetFormatter.formatToParts(new Date(timestamp));
      const values = {};
      p.forEach(function (part) { if (part.type !== "literal") values[part.type] = Number(part.value); });
      const asUTC = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second);
      return asUTC - Math.floor(timestamp / 1000) * 1000;
    }
    let start = localMidnight - offsetAt(now);
    start = localMidnight - offsetAt(start);
    return start;
  } catch (e) {
    return utcDayStart(now);
  }
}

function dayStartFor(provider, now) {
  const mode = PROVIDER_DEFAULTS[provider] && PROVIDER_DEFAULTS[provider].dayMode;
  if (mode === "pacific") return pacificDayStart(now);
  // Rolling is also the explicit local estimate for providers whose reset is
  // model/account-specific (currently Groq). It is marked dayEstimate in UI.
  if (mode === "rolling") return now - DAY_MS;
  return utcDayStart(now);
}

async function ensureSchema(env) {
  if (!env || !env.DB) return false;
  const db = env.DB;
  if (!schemaPromises.has(db)) {
    const promise = (async function () {
      await db.prepare(`CREATE TABLE IF NOT EXISTS yama_usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL,
        ts INTEGER NOT NULL
      )`).run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_yama_usage_provider_ts ON yama_usage_events(provider, ts)").run();
      return true;
    })().catch(function () {
      schemaPromises.delete(db);
      return false;
    });
    schemaPromises.set(db, promise);
  }
  return schemaPromises.get(db);
}

// Record every outbound provider attempt, including HTTP errors and network
// failures. An error response can still have consumed provider quota, so it
// must not be silently omitted from the request ledger. Requests that never
// reach a provider (validation errors, an unconfigured pool, or a cache hit)
// are not recorded here.
//
// Schedule through Pages waitUntil when available, so a slow D1 write does not
// delay the actual answer. Without waitUntil (local tests), return the promise.
export function recordUsage(env, provider, meta, waitUntil) {
  if (!env || !env.DB || !PROVIDER_DEFAULTS[provider]) return Promise.resolve();
  const work = (async function () {
    try {
      if (!await ensureSchema(env)) return;
      const now = Date.now();
      await env.DB.prepare("INSERT INTO yama_usage_events (provider, ts) VALUES (?, ?)")
        .bind(provider, now).run();
      if (now - cleanupAt > 60 * 60 * 1000) {
        cleanupAt = now;
        // Обычные провайдеры живут в учёте 3 дня; Arena храним 31 день — иначе кап авто-Aren'ы нечем считать.
        await env.DB.prepare("DELETE FROM yama_usage_events WHERE ts < ? AND provider != 'arena'")
          .bind(now - 3 * DAY_MS).run();
        await env.DB.prepare("DELETE FROM yama_usage_events WHERE provider = 'arena' AND ts < ?")
          .bind(now - MONTH_MS).run();
      }
    } catch (e) {
      // A meter must never prevent the model response.
    }
  })();
  if (typeof waitUntil === "function") {
    waitUntil(work);
    return Promise.resolve();
  }
  return work;
}

function emptyUsage(available) {
  return { usedMinute: 0, usedDay: 0, usedDayRolling: 0, usedMonthRolling: 0, usageAvailable: available };
}

async function readUsage(env, provider, now) {
  if (!await ensureSchema(env)) return emptyUsage(false);
  try {
    const minuteSince = now - MINUTE_MS;
    const daySince = Math.min(dayStartFor(provider, now), now);
    const rollingSince = now - DAY_MS;
    const monthSince = now - MONTH_MS;
    const earliest = Math.min(minuteSince, daySince, rollingSince, monthSince);
    const row = await env.DB.prepare(`SELECT
      COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS minute_count,
      COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS day_count,
      COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS rolling_day_count,
      COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS month_count
      FROM yama_usage_events
      WHERE provider = ? AND ts >= ?`).bind(minuteSince, daySince, rollingSince, monthSince, provider, earliest).first();
    return {
      usedMinute: numberOrNull(row && row.minute_count) || 0,
      usedDay: numberOrNull(row && row.day_count) || 0,
      usedDayRolling: numberOrNull(row && row.rolling_day_count) || 0,
      usedMonthRolling: numberOrNull(row && row.month_count) || 0,
      usageAvailable: true
    };
  } catch (e) {
    return emptyUsage(false);
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 5000);
  try {
    return await fetch(url, Object.assign({}, options || {}, { signal: ctrl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

function groqHeaderOverride(response) {
  // Groq documents these request headers as Requests Per Day (RPD), not RPM.
  const limit = positiveOrNull(response.headers.get("x-ratelimit-limit-requests"));
  const remaining = numberOrNull(response.headers.get("x-ratelimit-remaining-requests"));
  if (!limit || remaining === null) return null;
  return { rpd: limit, usedDay: Math.max(0, limit - remaining), source: "api" };
}

async function discoverOpenRouter(env) {
  // Плейсхолдеры "vault" (подмешивает limits.js для счётчиков шлюза) — не настоящие ключи для живых запросов.
  const realKeys = pool(env, "OPENROUTER_API_KEYS").filter(function (k) { return k !== "vault"; });
  if (realKeys.length !== 1) return null;
  const key = realKeys[0];
  if (!key) return null;
  const response = await fetchWithTimeout("https://openrouter.ai/api/v1/key", {
    headers: { "Authorization": "Bearer " + key, "User-Agent": UA, "Accept": "application/json" }
  }, 5000);
  if (!response.ok) return null;
  const data = await response.json();
  const free = data && data.data && data.data.free_model_daily_requests;
  const limit = positiveOrNull(free && free.limit);
  if (!limit) return null;
  return {
    rpd: limit,
    usedDay: numberOrNull(free.used) || 0,
    source: "api",
    note: "Live OpenRouter free-model daily counter"
  };
}

async function discoverGroq(env) {
  const realKeys = pool(env, "GROQ_API_KEYS").filter(function (k) { return k !== "vault"; });
  if (realKeys.length !== 1) return null;
  const key = realKeys[0];
  if (!key) return null;
  const response = await fetchWithTimeout("https://api.groq.com/openai/v1/models", {
    headers: { "Authorization": "Bearer " + key, "User-Agent": UA, "Accept": "application/json" }
  }, 5000);
  if (!response.ok) return null;
  const override = groqHeaderOverride(response);
  await response.text().catch(function () {});
  return override;
}

async function discoverLiveLimits(env) {
  const now = Date.now();
  // Cache is isolated by the actual configured pool. A response from one
  // account must never be reused for another pool in the same isolate.
  const cacheKey = pool(env, "OPENROUTER_API_KEYS").join(",") + "\n" + pool(env, "GROQ_API_KEYS").join(",");
  const cached = liveCache.get(cacheKey);
  if (cached && now - cached.at < 5 * 60 * 1000) return cached.data;
  if (livePromises.has(cacheKey)) return livePromises.get(cacheKey);
  const promise = (async function () {
    const values = await Promise.all([
      discoverOpenRouter(env).catch(function () { return null; }),
      discoverGroq(env).catch(function () { return null; })
    ]);
    const data = {};
    if (values[0]) data.openrouter = values[0];
    if (values[1]) data.groq = values[1];
    liveCache.set(cacheKey, { at: Date.now(), data: data });
    return data;
  })().finally(function () { livePromises.delete(cacheKey); });
  livePromises.set(cacheKey, promise);
  return promise;
}

// Aggregate only known limits and available counters. If a provider is missing
// from a dimension, the result is explicitly marked partial instead of pretending
// that its quota is zero or infinite.
export function summarizeScope(providers, ids, kind, options) {
  options = options || {};
  const commonDay = !!options.commonDay;
  const noProviders = ids.length === 0;
  let limitMinute = 0, usedMinute = 0, limitDay = 0, usedDay = 0;
  let hasMinute = false, hasDay = false, usageAvailable = !noProviders;
  const unknownMinuteIds = [], unknownDayIds = [], knownMinuteIds = [], knownDayIds = [];
  let dayEstimate = false;
  ids.forEach(function (id) {
    const p = providers[id];
    if (!p || p.available === false) {
      unknownMinuteIds.push(id); unknownDayIds.push(id); usageAvailable = false;
      return;
    }
    const rpm = positiveOrNull(kind === "image" ? p.imageRpm : p.rpm) || positiveOrNull(p.rpm);
    const rpd = positiveOrNull(p.rpd);
    // A missing D1 counter is unknown, not zero usage. Exclude that provider
    // from the affected aggregate and mark the result as partial.
    const minuteAvailable = p.usageAvailable !== false && p.minuteAvailable !== false;
    const dayAvailable = commonDay
      ? p.usageAvailable !== false
      : p.dayAvailable !== false && (p.usageAvailable !== false || p.accountUsedDay != null);
    const minuteUsed = numberOrNull(p.usedMinute) || 0;
    // Agent totals deliberately use one rolling 24-hour window. A provider's
    // UTC/Pacific/live account counter must never be mixed into that window.
    const rawDayUsed = commonDay
      ? (p.usedDayRolling != null ? p.usedDayRolling : (p.dayMode === "rolling" ? p.usedDay : null))
      : (p.accountUsedDay != null ? p.accountUsedDay : p.usedDay);
    const dayUsed = numberOrNull(rawDayUsed) || 0;
    if (rpm !== null && minuteAvailable) {
      hasMinute = true;
      knownMinuteIds.push(id);
      limitMinute += rpm;
      usedMinute += minuteUsed;
    } else {
      unknownMinuteIds.push(id);
    }
    if (rpd !== null && dayAvailable && rawDayUsed != null) {
      hasDay = true;
      knownDayIds.push(id);
      limitDay += rpd;
      usedDay += dayUsed;
      if (p.dayEstimate || (commonDay && p.dayMode && p.dayMode !== "rolling")) dayEstimate = true;
    } else {
      unknownDayIds.push(id);
    }
    if (p.usageAvailable === false) usageAvailable = false;
  });
  const percentMinute = hasMinute && limitMinute > 0 ? clampPercent(100 * (limitMinute - usedMinute) / limitMinute) : null;
  const percentDay = hasDay && limitDay > 0 ? clampPercent(100 * (limitDay - usedDay) / limitDay) : null;
  const percent = (percentDay !== null && percentMinute !== null) ? Math.min(percentDay, percentMinute) : (percentDay !== null ? percentDay : percentMinute);
  const basis = (percentDay !== null && percentMinute !== null) ? (percentMinute <= percentDay ? "minute" : "day") : (percentDay !== null ? "day" : (percentMinute !== null ? "minute" : "unknown"));
  return {
    ids: ids.slice(),
    knownMinuteIds: knownMinuteIds,
    knownDayIds: knownDayIds,
    unknownMinuteIds: unknownMinuteIds,
    unknownDayIds: unknownDayIds,
    limitMinute: hasMinute ? limitMinute : null,
    usedMinute: hasMinute ? usedMinute : null,
    limitDay: hasDay ? limitDay : null,
    usedDay: hasDay ? usedDay : null,
    percentMinute: percentMinute,
    percentDay: percentDay,
    percent: percent,
    basis: basis,
    partialMinute: noProviders || unknownMinuteIds.length > 0,
    partialDay: noProviders || unknownDayIds.length > 0,
    partial: noProviders || unknownMinuteIds.length > 0 || unknownDayIds.length > 0,
    dayEstimate: dayEstimate,
    usageAvailable: usageAvailable
  };
}

export async function getProviderStatus(env) {
  env = env || {};
  const now = Date.now();
  const live = await discoverLiveLimits(env);
  const providers = {};
  await Promise.all(PROVIDER_IDS.map(async function (id) {
    const base = PROVIDER_DEFAULTS[id];
    const usage = await readUsage(env, id, now);
    const override = live[id] || null;
    const apiUsedDay = override && String(env.GROQ_API_KEYS && id === "groq" ? env.GROQ_API_KEYS : id === "openrouter" ? env.OPENROUTER_API_KEYS || "" : "").indexOf(",") < 0 ? numberOrNull(override.usedDay) : null;
    const hasApiDay = apiUsedDay !== null;
    // Каждый ключ в пуле добавляет свой лимит к общему, кроме пулов с ограничением на уровне аккаунта.
    const keys = POOL_ENV[id] ? Math.max(1, pool(env, POOL_ENV[id]).length) : 1;
    // Arena: RPM заявлен «на аккаунт», поэтому потолок скорости не умножаем на число ключей.
    providers[id] = Object.assign({}, base, {
      rpm: id === "arena" ? base.rpm : (base.rpm && base.rpm * keys),
      rpd: base.rpd && (override && keys === 1 && positiveOrNull(override.rpd) ? override.rpd : base.rpd * keys),
      usedMinute: usage.usedMinute,
      // A live account counter and a local rolling counter use different
      // windows. Never take their maximum or add them together.
      usedDay: hasApiDay ? apiUsedDay : usage.usedDay,
      usedDayRolling: usage.usedDayRolling,
      localUsedDay: usage.usedDay,
      accountUsedDay: hasApiDay ? apiUsedDay : null,
      minuteAvailable: usage.usageAvailable,
      dayAvailable: usage.usageAvailable || hasApiDay,
      usageAvailable: usage.usageAvailable,
      available: providerPoolConfigured(env, id),
      agentEligible: base.agent !== false,
      downSec: providerDownSec(id),
      source: override ? "api" : base.source,
      note: override && override.note ? override.note : base.note
    });
    if (id === "arena") {
      const cap = arenaAutoCap(env);
      providers[id].autoCapMonth = cap;
      providers[id].autoUsedMonth = usage.usedMonthRolling || 0;
      providers[id].autoCapReached = providers[id].autoUsedMonth >= cap;
    }
  }));
  const agentIds = PROVIDER_IDS.filter(function (id) {
    return id !== "arena" && providers[id].available && providers[id].agentEligible;
  });
  return {
    ok: true,
    generatedAt: now,
    providers: providers,
    // Agent totals use one rolling 24-hour window for every provider.
    agent: summarizeScope(providers, agentIds, "text", { commonDay: true }),
    arena: summarizeScope(providers, ["arena"])
  };
}

// Исчерпан ли кап авто-Aren'ы за скользящие 30 дней (ручной выбор модели не считается здесь ограничением).
export async function arenaAutoCapped(env) {
  try {
    const usage = await readUsage(env || {}, "arena", Date.now());
    return (usage.usedMonthRolling || 0) >= arenaAutoCap(env);
  } catch (e) {
    return false;
  }
}

// Доля израсходованного лимита (0…1) с учётом числа ключей; неизвестный лимит = 0.
export async function usageRatio(env, id, keyCount) {
  const base = PROVIDER_DEFAULTS[id];
  if (!base) return 0;
  const usage = await readUsage(env, id, Date.now());
  if (id === "arena" && (usage.usedMonthRolling || 0) >= arenaAutoCap(env)) return 1;
  // Arena ограничен на уровне аккаунта, поэтому число подключений не увеличивает потолок.
  const n = id === "arena" ? 1 : Math.max(1, keyCount || 0);
  return Math.max(base.rpm ? usage.usedMinute / (base.rpm * n) : 0, base.rpd ? usage.usedDayRolling / (base.rpd * n) : 0);
}
