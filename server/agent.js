// Маршрут запроса: сложность → порядок моделей → собственные ключи → ключи владельца.
import { askDirect, askDirectStream, pool, KEY_ENV, isBadReply } from "./providers.js";
import { vaultChat, vaultCounts } from "./vault.js";
import { recordUsage, usageRatio, arenaAutoCapped, isProviderDown } from "./usage.js";

const HARD_WORDS = ["напиши код", "программу", "скрипт", "алгоритм", "спроектируй", "проанализируй", "сравни", "пошагово", "докажи", "реши задачу", "отлад", "разбери", "составь план", "эссе", "подробно", "развернуто", "развёрнуто",
  "write code", "write a program", "algorithm", "design", "analyze", "analyse", "compare", "step by step", "prove", "debug", "implement", "refactor", "in detail"];

// 1 — простая задача, 2 — обычная, 3 — сложная
export function taskTier(text) {
  const t = String(text || ""), low = t.toLowerCase();
  const sentences = (t.match(/[.!?…]+/g) || []).length;
  if (t.length > 700 || t.indexOf("```") >= 0 || HARD_WORDS.some(function (w) { return low.indexOf(w) >= 0; }) || (sentences >= 5 && t.length > 300)) return 3;
  return t.length < 160 && sentences <= 2 ? 1 : 2;
}

const MODELS = {
  groq: "openai/gpt-oss-120b", google: "gemini-2.5-flash", openrouter: "openrouter/free",
  pollinations: "openai", cfai: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", arena: "arena-auto",
  github: "openai/gpt-4.1-mini",
  sambanova: "gpt-oss-120b", ovh: "gpt-oss-120b", xkiro: "x-ai/grok-4.7", zenmux: "z-ai/glm-4.6v-flash-free", dahl: "MiniMaxAI/MiniMax-M2.7", zai: "glm-4.6v-flash", routeway: "gemma-4-26b-a4b-it-chimerax:free", sharellm: "deepseek-v4-flash",
};

export async function agentOrder(env, tier, task, counts) {
  let order;
  if (task.hasImages) order = ["google", "openrouter", "xkiro", "zenmux", "zai"];
  /* Pollinations убран из маршрутов: провайдер стал платным (баланс/квесты),
     а его балансные ошибки протекали пользователю как «ответы» */
  else if (tier === 3) order = ["google", "groq", "openrouter", "xkiro", "zenmux", "zai", "routeway", "sharellm", "arena", "github", "sambanova", "cfai", "dahl", "ovh"];
  else order = ["groq", "google", "cfai", "openrouter", "xkiro", "zenmux", "zai", "routeway", "sharellm", "sambanova", "github", "arena", "dahl", "ovh"];
  // Кап авто-Aren'ы исчерпан — провайдер полностью вне автоматической цепочки (не просто в конец).
  // Явный выбор модели Arena пользователем идёт через runModel/runModelStream и кап не затрагивает.
  if (order.indexOf("arena") >= 0 && await arenaAutoCapped(env)) {
    order = order.filter(function (id) { return id !== "arena"; });
  }
  // Автоотключённые провайдеры (все ключи — 401/402/403) в автоматике пропускаем;
  // список не опустошаем полностью — иначе цепочка останется без единого провайдера.
  const cooled = order.filter(function (id) { return !isProviderDown(id); });
  if (cooled.length) order = cooled;
  const ratios = {};
  await Promise.all(order.map(async function (id) {
    ratios[id] = await usageRatio(env, id, pool(env, KEY_ENV[id] || "").length + (counts[id] || 0));
  }));
  // почти исчерпанные по учёту провайдеры уходят в конец, порядок остальных сохраняется
  return order.filter(function (id) { return ratios[id] < 0.97; }).concat(order.filter(function (id) { return ratios[id] >= 0.97; }));
}

function forDirect(task) {
  if (!task.context) return task;
  const messages = task.messages.slice();
  const last = Object.assign({}, messages[messages.length - 1]);
  last.content = last.content + "\n\n" + task.context;
  messages[messages.length - 1] = last;
  return Object.assign({}, task, { messages: messages });
}

// Ответ шлюза с учётом расхода. Шлюз сам переключает провайдера при лимите
// и честно возвращает, кто ответил, — записываем расход именно на него.
async function viaVault(env, waitUntil, task, ref, timeout) {
  const d = await vaultChat(task, ref, timeout);
  if (d && d.provider && !d.cached) await recordUsage(env, d.provider, { status: 200 }, waitUntil);
  if (!d || isBadReply(d.reply)) return null;
  /* Если шлюз вернул рассуждения модели — пробрасываем их наверх: клиент покажет
     настоящий текст думания в ленте активности, а не выдуманный таймер */
  const reasoning = String(d.reasoning || d.reasoning_content || d.thinking || (d.message && (d.message.reasoning_content || d.message.reasoning)) || "").slice(0, 6000);
  return { reply: d.reply, provider: d.provider, model: d.model, reasoning: reasoning || null };
}

export async function runModel(env, waitUntil, tried, ref, task) {
  const i = ref.indexOf(":");
  const prov = ref.slice(0, i), model = ref.slice(i + 1);
  if (i <= 0 || !model || (prov !== "cfai" && !KEY_ENV[prov])) return null;
  const visionOk = prov === "google" || prov === "openrouter" || prov === "xkiro" || prov === "zenmux" || prov === "zai" || (prov === "arena" && /^(claude|gemini|gpt|muse|kimi|glm|qwen|minimax|mistral)/.test(model));
  if (task.hasImages && !visionOk) { tried.push(prov + ":no-vision"); return null; }
  const own = await askDirect(env, waitUntil, tried, prov, model, forDirect(task));
  if (own || prov === "cfai") return own;
  const r = await viaVault(env, waitUntil, task, ref);
  if (!r) { tried.push("vault:" + prov); return null; }
  // Выбранная модель не подменяется другой молча.
  if (r.provider !== prov || r.model !== model) { tried.push(ref + ":unavailable"); return null; }
  return r;
}

export async function runAgent(env, waitUntil, tried, tier, task) {
  const counts = await vaultCounts();
  const order = await agentOrder(env, tier, task, counts);
  const direct = forDirect(task);
  for (const prov of order) {
    const own = await askDirect(env, waitUntil, tried, prov, MODELS[prov], direct);
    if (own) return own;
    if (prov === "cfai" || !counts[prov]) continue;
    // Сложную задачу шлюз ведёт своей «сильной» цепочкой: там больше размышлений и длиннее ответ.
    const strong = prov === "google" && (tier === 3);
    const r = await viaVault(env, waitUntil, task, strong ? "google:" + MODELS.google : prov + ":" + MODELS[prov]);
    if (r) return r;
    tried.push("vault:" + prov);
  }
  return null;
}

/* ---------- потоковые маршруты (SSE в /api/chat) ---------- */
// emit(obj) пишет событие клиенту и возвращает false, если клиент ушёл.
function streamDeltaMaker(emit, prov, model, effort) {
  let metaSent = false;
  return async function (t, r) {
    if (r && emit({ type: "reasoning", text: r }) === false) throw new Error("client gone");
    if (!t) return;
    if (!metaSent) {
      metaSent = true;
      if (emit({ type: "meta", provider: prov, model: model, effort: effort || null }) === false) throw new Error("client gone");
    }
    if (emit({ type: "delta", text: t }) === false) throw new Error("client gone");
  };
}

export async function runModelStream(env, waitUntil, tried, ref, task, emit) {
  const i = ref.indexOf(":");
  const prov = ref.slice(0, i), model = ref.slice(i + 1);
  if (i <= 0 || !model || (prov !== "cfai" && !KEY_ENV[prov])) return null;
  const visionOk = prov === "google" || prov === "openrouter" || prov === "xkiro" || prov === "zenmux" || prov === "zai" || (prov === "arena" && /^(claude|gemini|gpt|muse|kimi|glm|qwen|minimax|mistral)/.test(model));
  if (task.hasImages && !visionOk) { tried.push(prov + ":no-vision"); return null; }
  const own = await askDirectStream(env, waitUntil, tried, prov, model, forDirect(task), streamDeltaMaker(emit, prov, model, null));
  if (own || prov === "cfai") return own;
  const r = await viaVault(env, waitUntil, task, ref);
  if (!r) { tried.push("vault:" + prov); return null; }
  if (r.provider !== prov || r.model !== model) { tried.push(ref + ":unavailable"); return null; }
  // Шлюз стрима не умеет — отдаём его ответ одним куском.
  if (r.reasoning) emit({ type: "reasoning", text: r.reasoning });
  if (emit({ type: "meta", provider: r.provider, model: r.model, effort: null }) !== false) emit({ type: "delta", text: r.reply });
  return r;
}

export async function runAgentStream(env, waitUntil, tried, tier, task, emit) {
  const counts = await vaultCounts();
  const order = await agentOrder(env, tier, task, counts);
  const direct = forDirect(task);
  for (const prov of order) {
    const own = await askDirectStream(env, waitUntil, tried, prov, MODELS[prov], direct, streamDeltaMaker(emit, prov, MODELS[prov], task.effort));
    if (own) return { reply: own.reply, provider: own.provider, model: own.model, partial: !!own.partial };
    if (prov === "cfai" || !counts[prov]) continue;
    const strong = prov === "google" && (tier === 3);
    const r = await viaVault(env, waitUntil, task, strong ? "google:" + MODELS.google : prov + ":" + MODELS[prov]);
    if (r) {
      if (r.reasoning) emit({ type: "reasoning", text: r.reasoning });
      if (emit({ type: "meta", provider: r.provider, model: r.model, effort: task.effort || null }) !== false) emit({ type: "delta", text: r.reply });
      return { reply: r.reply, provider: r.provider, model: r.model, partial: false, reasoning: r.reasoning || null };
    }
    tried.push("vault:" + prov);
  }
  return null;
}

// Короткий служебный вопрос быстрой модели (планировщик поиска).
export async function askFast(env, waitUntil, system, text) {
  const task = { system: system, messages: [{ role: "user", content: text }], temperature: 0, hasImages: false, effort: "low" };
  // Раньше первым шёл «щедрый» Pollinations — провайдер стал платным, баланс
  // там пуст, поэтому планировщик сразу идёт в Groq (как и остальные маршруты).
  const own = await askDirect(env, waitUntil, [], "groq", "openai/gpt-oss-20b", task);
  if (own) return own.reply;
  // Шлюз обычно отвечает за полсекунды; если задержался — параллельно спрашиваем Workers AI.
  const must = function (p) { return p.then(function (r) { if (!r) throw new Error("empty"); return r; }); };
  const gate = must(viaVault(env, waitUntil, task, "groq:openai/gpt-oss-20b", 6000));
  const backup = must(Promise.race([gate.then(function () { return true; }, function () { return false; }), new Promise(function (ok) { setTimeout(ok, 1000); })])
    .then(function (done) { return done ? null : askDirect(env, waitUntil, [], "cfai", MODELS.cfai, task); }));
  // если шлюз успел, запасной ответ не нужен: Promise.any отдаёт первый успешный
  try { return (await Promise.any([gate, backup])).reply; } catch (e) { return ""; }
}
