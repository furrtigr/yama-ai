// POST /api/chat { system, temperature, messages: [{role, content, images?}], modelRef? }
//   → { reply, provider, model, search, sources, effort } или 502 { error, tried }
// GET /api/chat → число ключей по провайдерам. Логика — в /server.
import { withUserKeys } from "./keys.js";
import { json, preflight } from "../../server/http.js";
import { pool, KEY_ENV } from "../../server/providers.js";
import { vaultCounts, VAULT_IMAGE_LIMIT } from "../../server/vault.js";
import { taskTier, runAgent, runModel, askFast } from "../../server/agent.js";
import { planSearch, research, linkSources } from "../../server/search.js";

export const onRequestOptions = preflight;

export async function onRequestGet(context) {
  const env = await withUserKeys(context.env);
  const counts = await vaultCounts();
  const pools = { cfai: env.AI && typeof env.AI.run === "function" ? 1 : 0 };
  Object.keys(KEY_ENV).forEach(function (k) { pools[k] = pool(env, KEY_ENV[k]).length + (counts[k] || 0); });
  return json({ ok: true, engine: 2, pools: pools });
}

function cleanMessages(raw) {
  const messages = (Array.isArray(raw) ? raw : []).filter(function (m) { return m && typeof m === "object"; }).slice(-30)
    .map(function (m, i, all) {
      return {
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content || "").slice(0, i === all.length - 1 ? 15000 : 4000),
        images: (Array.isArray(m.images) ? m.images : []).filter(function (u) { return typeof u === "string" && u.indexOf("data:image/") === 0; }).slice(0, 4),
      };
    });
  let total = messages.reduce(function (n, m) { return n + m.content.length; }, 0);
  while (total > 26000 && messages.length > 3) total -= messages.shift().content.length;
  return messages;
}

export async function onRequestPost(context) {
  let req;
  try { req = await context.request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const messages = cleanMessages(req && req.messages);
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "no messages" }, 400);
  if (messages.some(function (m) { return m.images.some(function (u) { return u.length > VAULT_IMAGE_LIMIT; }); })) return json({ error: "image too large" }, 413);

  const env = await withUserKeys(context.env);
  const waitUntil = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;
  const modelRef = typeof req.modelRef === "string" ? req.modelRef.slice(0, 120) : "";
  const question = messages[messages.length - 1].content;
  const hasImages = messages.some(function (m) { return m.images.length; });
  const today = new Date().toISOString().slice(0, 10);

  const t0 = Date.now(), ms = {};
  let found = { context: "", sources: [] }, plan = { kind: "none" };
  if (!hasImages) {
    plan = await planSearch(messages, today, function (system, text) { return askFast(env, waitUntil, system, text); });
    ms.plan = Date.now() - t0;
    if (plan.kind !== "none") found = await research(plan, today);
  }

  ms.search = Date.now() - t0 - (ms.plan || 0);
  const rules = ["Текущая дата: " + today + ". Отвечай строго на языке последнего сообщения пользователя, даже если данные на другом языке."];
  if (!modelRef) rules.push("Ты — Yama. Никогда не называй себя ChatGPT, Gemini или другой моделью. Отвечай по сути, без повторов и вступлений: простой вопрос — коротко, сложный — структурированно и достаточно подробно.");
  rules.push("Оформляй ответ в Markdown, код — в блоках с указанием языка.");
  if (found.context) {
    rules.push("После сообщения пользователя приложены данные из интернета, полученные только что. Они новее твоих знаний: при расхождении верь им. Называй конкретные цифры, имена и даты, источник отмечай только номером в скобках: [1]; сами адреса не пиши и отдельный список источников не делай. Новости давай списком: дата, суть, номер. Не говори, что у тебя нет доступа к интернету. Каждая цифра, дата, имя и название источника в ответе должны дословно присутствовать в этих данных; других источников не упоминай и ничего не додумывай. Если нужного в данных нет, скажи прямо. Отвечай кратко.");
  } else if (plan.kind !== "none") {
    rules.push("Свежие данные найти не удалось. Честно скажи об этом и не выдавай предположения за актуальные факты.");
  }
  let temperature = parseFloat(req.temperature);
  temperature = isNaN(temperature) ? 0.7 : Math.min(1.2, Math.max(0, temperature));
  if (found.context) temperature = Math.min(temperature, 0.3);

  const tier = taskTier(question);
  const effort = modelRef ? null : ["low", "medium", "high"][tier - 1];
  const task = {
    system: (rules.join("\n") + "\n" + String(req.system || "")).slice(0, 3900),
    messages: messages, temperature: temperature, hasImages: hasImages, context: found.context, effort: effort,
  };
  const tried = [];
  const result = modelRef ? await runModel(env, waitUntil, tried, modelRef, task) : await runAgent(env, waitUntil, tried, tier, task);
  if (!result) return json({ error: modelRef ? "model unavailable" : "all providers failed", tried: tried.slice(0, 20) }, 502);
  return json({ reply: linkSources(result.reply, found.sources), provider: result.provider, model: result.model, search: found.sources.length, sources: found.sources, effort: effort, ms: Object.assign(ms, { total: Date.now() - t0 }) });
}
