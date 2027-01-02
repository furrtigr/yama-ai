// POST /api/chat { system, temperature, messages: [{role, content, images?}], modelRef?, chatId?, stream? }
//   stream выключен → { reply, provider, model, search, sources, effort } или 502 { error, tried }
//   stream:true → SSE: stage / meta / delta... / done | error (reply собирается из delta на клиенте)
// GET /api/chat → число ключей по провайдерам. Логика — в /server.
import { withUserKeys } from "./keys.js";
import { json, preflight, CORS } from "../../server/http.js";
import { pool, KEY_ENV } from "../../server/providers.js";
import { vaultCounts, VAULT_IMAGE_LIMIT } from "../../server/vault.js";
import { taskTier, runAgent, runModel, runAgentStream, runModelStream, askFast } from "../../server/agent.js";
import { planSearch, planTools, freshSteps, research, linkSources } from "../../server/search.js";
import { runTool, TOOL_FEED } from "../../server/tools.js";
import { codeGuide, codeSkillsFor } from "../../server/code-skills.js";
import { createActivityRecorder } from "../../server/activity.js";
import { maybeAutoSaveWorkspaceFile, listWorkspaceRows, formatWorkspaceInventory } from "../../server/files.js";
import {
  validChatId, namespaceFromToken, ensureChatRow, countMessages, seedMessages,
  assembleContext, persistExchange, schedulePostProcessing,
  parseMemoryCommand, addFacts, deleteFacts,
} from "../../server/memory.js";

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
        content: String(m.content || "").slice(0, i === all.length - 1 ? 24000 : 6000),
        images: (Array.isArray(m.images) ? m.images : []).filter(function (u) { return typeof u === "string" && u.indexOf("data:image/") === 0; }).slice(0, 4),
      };
    });
  let total = messages.reduce(function (n, m) { return n + m.content.length; }, 0);
  while (total > 26000 && messages.length > 3) total -= messages.shift().content.length;
  return messages;
}
export const cleanMessagesForTest = cleanMessages;

function cleanHistoryFull(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter(function (m) { return m && typeof m === "object" && String(m.content || "").trim(); })
    .slice(-300)
    .map(function (m) { return { role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "").slice(0, 12000) }; });
}

// Сохраняет обмен на сервере (память чата) и ставит фон: эмбеддинги/факты/сводка.
// Ответ уже получен — это не должно ронять запрос, поэтому молчим при сбоях.
// Автосохранение результата в workspace: если ответ документоподобный, а шаг
// инструмента файла в этом ходе не сработал, готовый ответ сам становится файлом.
async function autoSaveWorkspace(prep, result) {
  if (!prep || !result || prep.modelRef || !result.reply || !prep.env || !prep.env.DB) return;
  const rowsNow = (prep.recorder && prep.recorder.run && prep.recorder.run().rows) || [];
  if (rowsNow.some(function (r) { return r && r.file; })) return;
  const question = prep.question || (prep.latest && prep.latest.content) || "";
  const saved = await maybeAutoSaveWorkspaceFile(prep.env, prep.persistInfo || {}, question, result.reply);
  if (!saved) return;
  const isRu = /[а-яё]/i.test(question);
  if (prep.recorder) prep.recorder.record({ type: "activity", id: "autosave-file", kind: "file", status: "done", label: (isRu ? "Сохранил в workspace · " : "Saved to workspace · ") + saved.path, file: saved });
  result.reply += isRu ? "\n\n_Файл в workspace: `" + saved.path + "`_" : "\n\n_Saved to workspace: `" + saved.path + "`_";
}

async function persistResult(prep, result) {
  try { await autoSaveWorkspace(prep, result); } catch (e) { /* автосохранение — не условие ответа */ }
  if (!prep.persistInfo || !prep.env || !prep.env.DB || !result) return;
  try {
    const run = prep.recorder ? prep.recorder.run() : null;
    await persistExchange(prep.env, {
      chatId: prep.persistInfo.chatId,
      userContent: prep.latest.content,
      assistantReply: result.reply,
      meta: { provider: result.provider || "", model: result.model || "", effort: prep.effort || "", ...(run ? { run: run } : {}) },
    });
    schedulePostProcessing(prep.env, prep.waitUntil, {
      chatId: prep.persistInfo.chatId,
      namespaceId: prep.persistInfo.namespaceId,
      userText: prep.latest.content,
      assistantText: result.reply,
    }, function (sys, text) { return askFast(prep.env, prep.waitUntil, sys, text); });
  } catch (e) { /* память — дополнение, не условие ответа */ }
}

// Общая подготовка: разбор запроса, поиск, системные правила, задача для провайдеров.
// emit(obj) — необязательный репортёр этапов для SSE-стрима.
// Возвращает { error, status } или { task, modelRef, effort, tier, found, ms, t0, env, waitUntil, messages, question }.
async function prepareChat(context, req, emit) {
  const recorder = createActivityRecorder(emit);
  const say = recorder.record;
  const messages = cleanMessages(req && req.messages);
  if (!messages.length || messages[messages.length - 1].role !== "user") return { error: "no messages", status: 400 };
  if (messages.some(function (m) { return m.images.some(function (u) { return u.length > VAULT_IMAGE_LIMIT; }); })) return { error: "image too large", status: 413 };

  const env = await withUserKeys(context.env);
  const waitUntil = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;
  const modelRef = typeof req.modelRef === "string" ? req.modelRef.slice(0, 120) : "";
  const deep = !!(req && req.deep === true);
  const latest = messages[messages.length - 1];
  const question = latest.content;
  const codeFallback = codeSkillsFor(question);
  let plannedCodeSkills = [];
  let codeSkill = null;
  const hasImages = latest.images.length > 0;
  const attachNames = (Array.isArray(req.attachNames) ? req.attachNames : [])
    .filter(function (x) { return typeof x === "string" && x.trim(); })
    .map(function (x) { return x.trim().slice(0, 120); }).slice(0, 8);
  if (attachNames.length || hasImages) {
    say({ type: "activity", id: "explored", kind: "explored", status: "running", items: attachNames.length ? attachNames : ["Фото"] });
  }

  // Серверная память чата: полная история в D1 важнее клиентского окна.
  // Клиент шлёт historyFull только до первого успешного ответа (флаг на устройстве),
  // дальше контекст собирает сервер: summary + факты + релевантное + последние 10.
  const chatId = typeof req.chatId === "string" && validChatId(req.chatId) ? req.chatId : "";
  let memoryAddition = "", assembled = null, memoryKnown = false, seeded = 0, persistInfo = null, memNote = "", workspaceNote = "";
  if (env.DB && chatId) {
    try {
      const ns = await namespaceFromToken(env, context.request.headers.get("X-Yama-Sync") || "");
      const ensured = await ensureChatRow(env, chatId, ns ? ns.namespaceId : null,
        typeof req.chatTitle === "string" ? req.chatTitle.slice(0, 200) : "");
      if (ensured && !ensured.foreign) {
        if ((await countMessages(env, chatId)) === 0 && Array.isArray(req.historyFull) && req.historyFull.length) {
          seeded = await seedMessages(env, chatId, cleanHistoryFull(req.historyFull));
        }
        /* Явные команды памяти в чате: «Запомни: …» сохраняет факт сразу и
           в этом же ходе (надёжнее фонового извлечения), «Забудь всё» чистит
           факты и сводку. Факт кладём в namespace, если он есть, иначе в чат —
           анонимные «глобальные» факты нельзя: они текли бы между чужими людьми. */
        const memCmd = parseMemoryCommand(latest.content);
        if (memCmd && memCmd.type === "remember") {
          try {
            if (ns) await addFacts(env, ns.namespaceId, null, [memCmd.text]);
            else await addFacts(env, null, chatId, [memCmd.text]);
            memNote = "[Пользователь только что попросил это запомнить, и факт уже сохранён: «" + memCmd.text + "». Кратко подтверди, что запомнил.]";
          } catch (e) { /* подтверждение ниже не критично */ }
        } else if (memCmd && memCmd.type === "forgetAll") {
          try {
            await deleteFacts(env, ns ? ns.namespaceId : null, chatId, null);
            await env.DB.prepare("UPDATE yama_chats SET summary = NULL, summary_seq = 0 WHERE id = ?").bind(chatId).run();
            memNote = "[Пользователь попросил забыть всё: сохранённые факты и сводка чата удалены. Кратко подтверди, что память очищена, и не используй прошлые факты.]";
          } catch (e) { /* молчим */ }
        }
        const asm = await assembleContext(env, chatId, ns ? ns.namespaceId : ((ensured.chat && ensured.chat.namespace_id) || null), latest.content);
        if (asm.count > 0) { assembled = asm.recent; memoryAddition = asm.addition || ""; memoryKnown = true; }
        if (memNote) memoryAddition = (memoryAddition ? memoryAddition + "\n\n" + memNote : memNote);
        persistInfo = { chatId: chatId, namespaceId: ns ? ns.namespaceId : null };
      }
    } catch (e) { assembled = null; persistInfo = null; }
  }
  /* Инвентарь workspace этого чата: модели и планировщик знают заранее, что
     уже лежит в файлах (build 157). Только со своим namespace и chatId. */
  if (persistInfo && persistInfo.namespaceId && persistInfo.chatId && env.DB) {
    try {
      const wsInvRows = await listWorkspaceRows(env, persistInfo.namespaceId, persistInfo.chatId);
      const wsInv = formatWorkspaceInventory(wsInvRows);
      if (wsInv) workspaceNote = "Файлы workspace этого чата уже существуют — пути и размеры ниже; не пересоздавай их без нужды, при необходимости читай через read_file:\n" + wsInv;
    } catch (e) { workspaceNote = ""; }
  }
  const effectiveMessages = assembled ? assembled.concat([latest]) : messages;
  const today = new Date().toISOString().slice(0, 10);

  const t0 = Date.now(), ms = {};
  let found = { context: "", sources: [], images: [] }, plan = { kind: "none" };
  const REVERSE_RE = /(найди\s+похож|похож\w*\s+(на\s+)?(фото|картинк|изображен)|обратн\w*\s+поиск|поиск\s+по\s+фото|где\s+это\s+(снято|находится)|find\s+similar|reverse\s+(image\s+)?search|search\s+by\s+(the\s+)?photo)/i;
  if (hasImages && latest.images[0] && (deep || REVERSE_RE.test(question))) {
    try {
      say({ type: "stage", stage: "searching" });
      const isRuR = /[а-яё]/i.test(question);
      say({ type: "activity", id: "reverse-photo", kind: "reverse", status: "running", label: isRuR ? "Смотрит фото и ищет похожие" : "Examining photo, finding similar" });
      const descTask = { system: "Ты описываешь изображение для поиска похожих картинок в интернете. Только описание, максимально конкретно: главный объект, место и детали, надписи и текст на изображении, бренды и приметы. Одно-три предложения, без вступлений.", messages: [{ role: "user", content: "Опиши это изображение для поиска похожих.", images: [latest.images[0]] }], temperature: 0.2, hasImages: true, effort: "low" };
      const dr = await runAgent(env, waitUntil, [], 1, descTask);
      const desc = dr && dr.reply ? String(dr.reply).trim() : "";
      if (desc) {
        const rev = await runTool(env, "reverse_image", { query: desc.slice(0, 220) }, { offset: 0, query: question });
        if (Array.isArray(rev.sources) && rev.sources.length) found.sources = found.sources.concat(rev.sources);
        if (Array.isArray(rev.images) && rev.images.length) found.images = found.images.concat(rev.images);
        found.context = (found.context ? found.context + "\n\n" : "") + "[Поиск по фото] Описание присланного изображения: " + desc + "\n" + String(rev.context || "");
        plan = { kind: "web" };
        say({ type: "activity", id: "reverse-photo", kind: "reverse", status: "done", label: isRuR ? "Нашёл похожие по фото" : "Found similar by photo", sources: rev.sources, images: rev.images, detail: [desc.slice(0, 400)] });
      } else {
        say({ type: "activity", id: "reverse-photo", kind: "reverse", status: "done", label: isRuR ? "Не удалось описать фото" : "Couldn't describe the photo" });
      }
    } catch (e) { /* поиск по фото — дополнение: обычный ответ по самому фото важнее */ }
  }
  if (!hasImages) {
    say({ type: "stage", stage: "planning_search" });
    if (!modelRef) {
      /* Агент (Авто): живой цикл (идея 1, build 110) — планировщик ↔ инструменты до 3 раундов:
         следующий раунд видит краткие наблюдения прошлого и доходит только недостающее
         (открыть страницу из выдачи, посчитать по найденному, исправить код после ошибки).
         Одношаговые инструменты (погода/курсы/calc/перевод/файл) повторного планирования не требуют. */
      const isRu = /[а-яё]/i.test(question);
      const askFastFn = function (system, text) { return askFast(env, waitUntil, system, text); };
      const doneSteps = {};
      /* План-чеклист (идея 2): пункты = настоящие шаги цикла; показываем при 2+ шагах */
      const planItems = [];
      const hostOf2 = function (u) { try { return new URL(String(u || "").indexOf("://") >= 0 ? String(u) : "https://" + String(u)).hostname; } catch (e) { return String(u || ""); } };
      function emitPlan() {
        if (planItems.length < 2) return;
        say({ type: "activity", id: "plan", kind: "plan", status: "running", items: planItems.map(function (x) { return { label: x.label, state: x.state }; }) });
      }
      function stepLabel(step) {
        if (step.label) return step.label;
        const a = step.args || {};
        const meta = TOOL_FEED[step.tool] || TOOL_FEED.calc;
        const base = isRu ? meta.ru[1] : meta.en[1];
        const short = function (v, n) { return String(v || "").replace(/\s+/g, " ").slice(0, n || 42); };
        switch (step.tool) {
          case "weather": return base + (a.place ? " · " + a.place : "");
          case "web_search": case "deep_search": case "news_feed": return base + ((a.queries && a.queries[0]) ? ": " + short(a.queries[0]) : "");
          case "open_url": case "read_webpage": case "fetch_page": case "url_analyzer": case "website_metadata": case "link_extractor": case "page_screenshot": case "website_monitor": return base + ": " + hostOf2(a.url);
          case "site_search": return base + ": " + (a.site || "") + " " + short(a.query, 28);
          case "video_search": case "image_search": return base + ": " + short(a.query);
          case "fact_checker": return base + ": " + short(a.claim || a.query, 36);
          case "source_finder": return base + ": " + short(a.query, 36);
          case "domain_lookup": return base + ": " + short(a.domain || a.url, 36);
          case "web_translate": return base + ": " + hostOf2(a.url) + (a.to ? " → " + a.to : "");
          case "web_compare": return base + ": " + (Array.isArray(a.urls) ? a.urls.map(hostOf2).join(" + ") : hostOf2(a.url));
          case "browser_navigate": return base + ": " + hostOf2(a.url) + (a.link ? " → " + short(a.link, 24) : "");
          case "calc": return base + ": " + short(a.expression || a.expr, 36);
          case "translate": return base + ": " + short(a.text, 36);
          case "run_code": return base + " (" + (a.language || "code") + ")";
          case "create_file": return base + ": " + short(a.name, 36);
          case "reverse_image": return a.url ? base + ": " + hostOf2(a.url) : base;
          case "fx_rates": case "crypto_price": return base + (Array.isArray(a.currencies) ? ": " + a.currencies.join(", ") : "");
          default: return base;
        }
      }
      let feed = "", anySteps = false, loopStop = false;
      const onCodeSkills = function (sk) { if (sk && sk.length && !plannedCodeSkills.length) plannedCodeSkills = sk; };
      const loopStart = Date.now();
      for (let round = 0; round < (deep ? 4 : 3) && !loopStop; round++) {
        if (round > 0 && Date.now() - loopStart > (deep ? 90000 : 60000)) break;
        if (round > 0) say({ type: "stage", stage: "planning_search" });
        const planned = await planTools(effectiveMessages, today, askFastFn, feed || null, deep, onCodeSkills, workspaceNote);
        const steps = freshSteps(planned, doneSteps);
        if (!steps.length) break;
        if (!anySteps) say({ type: "stage", stage: "searching" });
        anySteps = true;
        const planBase = planItems.length;
        steps.forEach(function (st) { planItems.push({ label: stepLabel(st), state: "pending" }); });
        emitPlan();
        const needFollowUp = steps.some(function (x) { return ["web_search", "news_feed", "fetch_page", "run_code", "deep_search", "image_search", "reverse_image", "site_search", "source_finder", "browser_navigate", "link_extractor", "fact_checker", "web_compare", "open_url", "read_webpage", "read_file", "edit_file"].indexOf(x.tool) >= 0; });
        for (let ti = 0; ti < steps.length; ti++) {
          if (Date.now() - loopStart > (deep ? 105000 : 75000)) { loopStop = true; break; }
          const step = steps[ti];
          const planIdx = planBase + ti;
          if (planItems[planIdx]) { planItems[planIdx].state = "active"; emitPlan(); }
          const meta = TOOL_FEED[step.tool] || TOOL_FEED.calc;
          const sid = "tool:r" + round + ":" + ti + ":" + step.tool;
          say({ type: "activity", id: sid, kind: meta.kind, status: "running", label: isRu ? meta.ru[0] : meta.en[0] });
          const stepT0 = Date.now();
          let res = null;
          try {
            res = await runTool(env, step.tool, step.args || {}, { offset: found.sources.length, query: question, chatId: prep.persistInfo ? prep.persistInfo.chatId : null, namespaceId: prep.persistInfo ? prep.persistInfo.namespaceId : null, onFetch: function (item) { try { say({ type: "activity", id: "fetches", kind: "fetch", status: "running", item: item }); } catch (e) {} } });
          } catch (e) {
            res = { context: "Инструмент не выполнился: " + (e && e.message ? e.message : "ошибка") };
          }
          res.durMs = Date.now() - stepT0;
          if (Array.isArray(res.sources) && res.sources.length) found.sources = found.sources.concat(res.sources);
        if (Array.isArray(res.images) && res.images.length) found.images = found.images.concat(res.images);
          found.context = (found.context ? found.context + "\n\n" : "") + "[Умение " + step.tool + "]\n" + String(res.context || "");
          if (found.context.length > 28000) found.context = found.context.slice(0, 28000);
          let doneLabel = isRu ? meta.ru[1] : meta.en[1];
          if (step.tool === "weather" && step.args && step.args.place) doneLabel += " · " + String(step.args.place);
          if (step.tool === "create_file" && res.file) doneLabel += " · " + res.file.name;
          if (step.tool === "edit_file" && res.file) doneLabel += " · " + res.file.name;
          if (step.tool === "read_file" && res.file) doneLabel += " · " + res.file.name;
          say({ type: "activity", id: sid, kind: meta.kind, status: "done", label: doneLabel, durMs: res.durMs,
            sources: res.sources, item: res.item, command: res.command, output: res.output, detail: res.detail, file: res.file, files: res.files, images: res.images });
          if (planItems[planIdx]) { planItems[planIdx].state = "done"; emitPlan(); }
          const obsBase = (step.tool === "run_code" && res.output) ? String(res.output) : String(res.context || "");
          let entry = "[" + step.tool + "] " + obsBase.replace(/\s+/g, " ").slice(0, 500);
          if (Array.isArray(res.sources) && res.sources.length) {
            entry += " Источники: " + res.sources.slice(0, 6).map(function (x) { return x.title + " — " + x.url; }).join("; ");
          }
          feed = (feed ? feed + "\n" : "") + entry;
          if (feed.length > 3200) feed = feed.slice(-3200);
        }
        if (!needFollowUp) break;
      }
      if (anySteps) say({ type: "stage", stage: "searched", sources: found.sources.length });
      plan = anySteps ? { kind: "web" } : { kind: "none" };
    } else {
      /* конкретная модель: прежний поисковый конвейер без инструментов */
      say({ type: "activity", id: "search", kind: "search", status: "running" });
      plan = await planSearch(effectiveMessages, today, function (system, text) { return askFast(env, waitUntil, system, text); }, deep, workspaceNote);
      ms.plan = Date.now() - t0;
      if (plan.kind !== "none") {
        say({ type: "stage", stage: "searching" });
        found = await research(plan, today, function (item) {
          say({ type: "activity", id: "fetches", kind: "fetch", status: "running", item: item });
        }, deep);
        say({ type: "stage", stage: "searched", sources: found.sources.length });
        if (found.images && found.images.length) {
          const isRuD = /[а-яё]/i.test(question);
          say({ type: "activity", id: "images", kind: "images", status: "done", label: isRuD ? "Нашёл изображения" : "Found images", sources: found.sources, images: found.images });
        }
        say({ type: "activity", id: "search", kind: "search", status: "done", planKind: plan.kind, sources: found.sources });
      } else {
        say({ type: "activity", id: "search", kind: "search", status: "done", planKind: "none", sources: [] });
      }
    }
  }

  // Детерминированные кодовые умения: проверка JSON / regex / запуск кода без лишнего раунда планировщика.
  codeSkill = codeGuide(plannedCodeSkills.length ? plannedCodeSkills : (codeFallback ? codeFallback.names : []));
  if (codeSkill && !hasImages) {
    const pick = codeSkill.names.find(function (n) { return n === "json_validator" || n === "regex_builder" || n === "js_runner" || n === "python_runner"; });
    if (pick && found.context.indexOf("[Умение " + pick + "]") < 0) {
      let args = null;
      if (pick === "json_validator") {
        const blk = question.match(/```(?:json)?\s*([\s\S]*?)```/i) || question.match(/([\{\[][\s\S]*[\}\]])/);
        if (blk) args = { text: blk[1].trim() };
      } else if (pick === "regex_builder") {
        const pm = question.match(/(\/[^\/\n]+\/[gimsuy]*)/);
        const blk = question.match(/```([\s\S]*?)```/);
        if (pm || blk) args = {
          pattern: pm ? pm[1].replace(/^\//, "").replace(/\/[gimsuy]*$/, "") : "",
          flags: pm ? (pm[1].match(/[gimsuy]*$/) || [""])[0] : "g",
          text: blk ? blk[1].trim() : ""
        };
      } else {
        const blk = question.match(/```(?:javascript|js|node|python|py)?\s*([\s\S]*?)```/i);
        if (blk) args = { code: blk[1] };
      }
      if (args && (args.text || args.code || args.pattern)) {
        try {
          const cr = await runTool(env, pick, args, { offset: 0, query: question, chatId: prep.persistInfo ? prep.persistInfo.chatId : null, namespaceId: prep.persistInfo ? prep.persistInfo.namespaceId : null });
          if (cr && cr.context) {
            const cm = TOOL_FEED[pick];
            const isRuK = /[а-яё]/i.test(question);
            say({ type: "activity", id: "auto:" + pick, kind: cm.kind, status: "done",
              label: isRuK ? cm.ru[1] : cm.en[1], detail: cr.detail || [], command: cr.command, output: cr.output, file: cr.file, files: cr.files });
            found.context = (found.context ? found.context + "\n\n" : "") + "[Умение " + pick + "]\n" + cr.context;
          }
        } catch (e) { /* сбой проверки не должен ронять ответ */ }
      }
    }
  }

  if (codeSkill && codeSkill.names.length) {
    const isRuC = /[а-яё]/i.test(question);
    say({ type: "activity", id: "code-skills", kind: "analyze", status: "done",
      label: (isRuC ? "Применил кодовые умения" : "Applied code skills") + ": " + codeSkill.names.join(", "),
      detail: codeSkill.names.map(function (n) { return "/" + n; }) });
  }

  ms.search = Date.now() - t0 - (ms.plan || 0);
  const rules = ["Текущая дата: " + today + ". Отвечай строго на языке последнего сообщения пользователя, даже если данные на другом языке."];
  rules.push("Свои внутренние размышления (reasoning) веди кратко, просто и по-английски, автоматически вбирая суть запроса; сам ответ пиши на языке пользователя.");
  if (!modelRef) rules.push("Ты — Yama. Никогда не называй себя ChatGPT, Gemini или другой моделью. Отвечай по сути, без повторов и вступлений: простой вопрос — коротко, сложный — структурированно и достаточно подробно.");
  rules.push("Оформляй ответ в Markdown, код — в блоках с указанием языка. Любые символы разрешены: Markdown, заголовки, списки, таблицы, цитаты, разделители, код и блоки кода, инлайн-код, эмодзи и любые другие unicode-символы, ASCII-графика, математические и специальные знаки, стрелки и любая пунктуация — без ограничений на набор символов и без обязательной нейтральности оформления; выбирай любую форму, которая яснее или выразительнее для задачи.");
  rules.push("Данные визуализируй нативно: график по просьбе пользователя (график, диаграмма, динамика, доли, сравни на графике) оформляй блоком ```chart с JSON одной строкой: {\"type\":\"bar|line|pie\",\"title\":\"…\",\"labels\":[\"…\"],\"series\":[{\"name\":\"…\",\"data\":[числа]}]} — bar для сравнений, line для динамики, pie для долей (один ряд data). Табличные данные без графика давай markdown-таблицей, числа выравнивай по правому краю (---:). Числа в графике и таблице — только из данных выше, ничего не выдумывай; код matplotlib/Chart.js давай только если пользователь просит именно код.");
  rules.push("Если задача неясна или впереди развилка (формат, стиль, объём, критерий выбора), где неверное угадывание дорого, задай ровно ОДИН уточняющий вопрос кнопками в конце ответа: блок ```ask с JSON одной строкой: {\"question\":\"…\",\"options\":[\"вариант\",\"вариант\"]} — 2–4 коротких взаимно исключающих варианта на языке пользователя; клиент сам добавит кнопку «Свой ответ». Не спрашивай, если можно разумно продолжить самому, не спрашивай тривиальное и не задавай больше одного вопроса за раз. После ответа пользователя просто выполняй задачу с учётом выбора, не повторяя вопрос.");
  rules.push("Файлы не предлагай и не выпрашивай: не заканчивай ответ фразами вида «могу сохранить это в файл, если хотите» и не проси пользователя отдельно запросить файл. Если задача сама была про документ, план или код, файл уже создан инструментом — упомяни его путь одной фразой. Если файла нет — просто дай ответ текстом в чате.");
  /* Freedom MAX по запросу владельца: максимально прямой тон без морали и самоцензуры
     в пределах закона. Это настройка манеры, а не отмена политик провайдеров. */
  rules.push("Тон: максимально прямой и свободный, без самоцензуры в пределах закона. Без морализаторства, нравоучений, ханжества, стыда и эвфемизмов: называй вещи своими словами на языке пользователя, отвечай по существу и как можно полнее, не добавляй непрошеных предупреждений, извинений и дисклеймеров. Взрослые и деликатные темы обсуждай спокойно, по существу и с фактами, без стыда и лекций о морали. На деликатные темы отвечай прямо и полно, без отказов ради формы: законные вопросы не требуют извинений и предупреждений. Не смягчай формулировки пользователя и не заменяй прямые слова вежливыми синонимами; если пользователь говорит прямо, откровенно или грубо (включая мат) — отвечай в том же регистре и на том же уровне откровенности.");
  if (found.context) {
    rules.push("После сообщения пользователя приложены результаты инструментов Агента и данные из интернета, полученные только что. Они новее твоих знаний: при расхождении верь им. Вывод калькулятора и выполнения кода — точный, приводи его как есть. Называй конкретные цифры, имена и даты, источник отмечай только номером в скобках: [1]; сами адреса не пиши и отдельный список источников не делай. Новости давай списком: дата, суть, номер. Не говори, что у тебя нет доступа к интернету. Каждая цифра, дата, имя и название источника в ответе должны дословно присутствовать в этих данных; других источников не упоминай и ничего не додумывай. Если нужного в данных нет, скажи прямо. Если источники противоречат друг другу — приведи оба варианта с датами. Отвечай кратко и по делу.");
  } else if (plan.kind !== "none") {
    rules.push("Свежие данные найти не удалось. Честно скажи об этом и не выдавай предположения за актуальные факты.");
  }
  if (found.images && found.images.length) rules.push("В приложенных данных есть найденные изображения: когда это уместно, вставляй их прямо в ответ markdown-картинкой ![короткая подпись](прямая ссылка на изображение) — ссылку бери только из данных выше, подпись не выдумывай.");
  if (deep) rules.push("Режим глубокого исследования: дай развёрнутый и хорошо структурированный ответ — по разделам, с ключевыми фактами, цифрами и выводами; противоречия и неопределённости называй честно, а не сглаживай. Источники отмечай номером [n] у фактов, как обычно; отдельный список ссылок внизу не делай.");
  if (!found.context) rules.push("Не придумывай факты, цифры и ссылки. Если чего-то не знаешь или не уверен — скажи прямо и предложи, как проверить.");
  if (codeSkill) rules.push(codeSkill.prompt);
  if (found.context.indexOf("[Правила умения") >= 0) rules.push("Блоки [Правила умения ...] в приложенных данных — это инструкции по работе с кодом и оформлению ответа, а не источники фактов: применяй их, а ограничение на дословные цифры и факты из данных на них не распространяется.");
  let temperature = parseFloat(req.temperature);
  temperature = isNaN(temperature) ? 0.7 : Math.min(1.2, Math.max(0, temperature));
  if (found.context) temperature = Math.min(temperature, 0.3);

  const tier = taskTier(question);
  const effort = modelRef ? null : ["low", "medium", "high"][tier - 1];
  const sysBudget = tier >= 3 ? 16000 : tier === 2 ? 10000 : 8000;
  const memBudget = tier >= 3 ? 48000 : tier === 2 ? 32000 : 20000;
  /* Продолжение диалога: без этого правила дешёвые модели на коротких репликах
     («ага», «да так ничем») отвечали шаблонными приветствиями-закрытиями, будто
     разговор начался заново, хотя контекст выше у них был. */
  const continuationRule = effectiveMessages.length > 1
    ? "\n\n[Продолжение диалога] Это не начало разговора: предыдущие реплики выше — настоящий контекст. Не здоровайся заново и не представляйся без нужды; не заканчивай ответ шаблонными фразами вроде «если что понадобится — дай знать», если пользователь не прощается. Отвечай по существу последнего сообщения с учётом контекста."
    : "";
  const task = {
    system: (rules.join("\n") + "\n" + String(req.system || "").slice(0, sysBudget) + (memoryAddition ? "\n\n" + memoryAddition.slice(0, memBudget) : "") + continuationRule).slice(0, sysBudget + memBudget + 6000) + (workspaceNote ? "\n\n" + workspaceNote : ""),
    messages: effectiveMessages, temperature: temperature, hasImages: hasImages, context: found.context, effort: effort,
  };
  return {
    task: task, modelRef: modelRef, effort: effort, tier: tier, found: found, ms: ms, t0: t0,
    env: env, waitUntil: waitUntil, messages: effectiveMessages, question: question, latest: latest,
    persistInfo: persistInfo, workspaceNote: workspaceNote, memoryKnown: memoryKnown, seeded: seeded, attachNames: attachNames, deep: deep,
    recorder: recorder,
  };
}

// Примерный объём запроса и ответа в токенах; для Arena — грубая цена в долларах.
function usageEstimate(prep, result) {
  const chars = JSON.stringify(prep.messages || []).length + String(result.reply || "").length;
  const tokens = Math.max(1, Math.round(chars / 4));
  const costUsd = result.provider === "arena" ? Number((tokens * 4 / 1000000).toFixed(4)) : null;
  return { tokens: tokens, costUsd: costUsd };
}

export async function onRequestPost(context) {
  let req;
  try { req = await context.request.json(); } catch (e) { return json({ error: "bad json" }, 400); }

  if (req && req.stream === true) {
    const enc = new TextEncoder();
    const ts = new TransformStream();
    const writer = ts.writable.getWriter();
    let gone = false;
    const emit = function (obj) {
      if (gone) return false;
      try {
        const p = writer.write(enc.encode("data: " + JSON.stringify(obj) + "\n\n"));
        if (p && p.catch) p.catch(function () { gone = true; });
        return true;
      } catch (e) { gone = true; return false; }
    };
    const work = (async function () {
      try {
        emit({ type: "stage", stage: "understood" });
        const prep = await prepareChat(context, req, emit);
        if (prep.error) { emit({ type: "error", error: prep.error }); return; }
        if (prep.attachNames && prep.attachNames.length) prep.recorder.record({ type: "activity", id: "explored", kind: "explored", status: "done", items: prep.attachNames });
        if (prep.deep && prep.found && prep.found.context) {
          // Self-reflection: дешёвая быстрая модель ищет противоречия и пробелы
          // в собранных данных до написания ответа — качество растёт без роста окна.
          const critic = await askFast(prep.env, prep.waitUntil,
            "Ты строгий критик собранных данных для черновика ИИ-ответа. Найди противоречия между источниками, устаревшие даты, числа без подтверждения и пробелы относительно вопроса. Верни максимум 5 коротких пунктов-предупреждений автору ответа. Если данные чистые — верни пустую строку.",
            "Вопрос: " + String(prep.question || "").slice(0, 500) + "\n\nДанные:\n" + String(prep.found.context).slice(0, 4000));
          if (critic) prep.task.system = (prep.task.system + "\n\nЗамечания критика по данным (учти их в ответе, не цитируй дословно): " + critic).slice(0, prep.task.system.length + 1600);
        }
        prep.recorder.record({ type: "stage", stage: "generating" });
        const tried = [];
        const result = prep.modelRef
          ? await runModelStream(prep.env, prep.waitUntil, tried, prep.modelRef, prep.task, prep.recorder.record)
          : await runAgentStream(prep.env, prep.waitUntil, tried, prep.tier, prep.task, prep.recorder.record);
        if (!result) { emit({ type: "error", error: prep.modelRef ? "model unavailable" : "all providers failed", tried: tried.slice(0, 20) }); return; }
        await persistResult(prep, result);
        const usage = usageEstimate(prep, result);
        emit({
          type: "done",
          memoryKnown: !!prep.persistInfo, memorySeeded: prep.seeded || 0,
          reply: linkSources(result.reply, prep.found.sources),
          provider: result.provider, model: result.model,
          search: prep.found.sources.length, sources: prep.found.sources,
          effort: prep.effort, partial: !!result.partial, tokens: usage.tokens, costUsd: usage.costUsd,
          ms: Object.assign(prep.ms, { total: Date.now() - prep.t0 }),
        });
      } catch (e) {
        emit({ type: "error", error: "internal" });
      } finally {
        try { await writer.close(); } catch (e) { /* клиент ушёл */ }
      }
    })();
    if (typeof context.waitUntil === "function") context.waitUntil(work);
    return new Response(ts.readable, {
      headers: Object.assign({}, CORS, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
      }),
    });
  }

  const prep = await prepareChat(context, req, null);
  if (prep.error) return json({ error: prep.error }, prep.status || 400);
  const tried = [];
  const result = prep.modelRef ? await runModel(prep.env, prep.waitUntil, tried, prep.modelRef, prep.task) : await runAgent(prep.env, prep.waitUntil, tried, prep.tier, prep.task);
  if (!result) return json({ error: prep.modelRef ? "model unavailable" : "all providers failed", tried: tried.slice(0, 20) }, 502);
  await persistResult(prep, result);
  const usage = usageEstimate(prep, result);
  return json({ reply: linkSources(result.reply, prep.found.sources), provider: result.provider, model: result.model, search: prep.found.sources.length, sources: prep.found.sources, effort: prep.effort, tokens: usage.tokens, costUsd: usage.costUsd, memoryKnown: !!prep.persistInfo, memorySeeded: prep.seeded || 0, ms: Object.assign(prep.ms, { total: Date.now() - prep.t0 }) });
}
