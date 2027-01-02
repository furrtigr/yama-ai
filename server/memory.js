// Память и синхронизация Yama (D1 `yama-ai`).
//
// Модель: сервер хранит ПОЛНУЮ историю каждого чата (безлимитно): сообщения,
// сводку (rolling summary), факты и эмбеддинги (bge-m3 на Workers AI).
// На каждый запрос собирается контекст: system(профиль/персона) + summary +
// факты + top-k релевантного из векторки + последние 10 реплик.
// Синхронизация между устройствами — по коду (токен → namespace в D1):
// заголовок X-Yama-Sync; сам секрет на сервере не хранится, только SHA-256.

const EMBED_MODEL = "@cf/baai/bge-m3";
let schemaPromise = null;

export function ensureSchema(env) {
  if (!env || !env.DB) return Promise.resolve(false);
  if (!schemaPromise) {
    schemaPromise = (async function () {
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS yama_sync_tokens (
        token_hash TEXT PRIMARY KEY, namespace_id TEXT NOT NULL, created_at INTEGER NOT NULL)`).run();
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS yama_chats (
        id TEXT PRIMARY KEY, namespace_id TEXT, title TEXT, archived INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        summary TEXT, summary_seq INTEGER DEFAULT 0)`).run();
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS yama_messages (
        id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, seq INTEGER NOT NULL,
        role TEXT NOT NULL, content TEXT NOT NULL, meta_json TEXT, embedding_json TEXT,
        created_at INTEGER NOT NULL, UNIQUE(chat_id, seq))`).run();
      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_yama_messages_chat ON yama_messages(chat_id, seq)`).run();
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS yama_facts (
        id TEXT PRIMARY KEY, namespace_id TEXT, chat_id TEXT, kind TEXT,
        text TEXT NOT NULL, text_hash TEXT NOT NULL, embedding_json TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`).run();
      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_yama_facts_ns ON yama_facts(namespace_id, chat_id)`).run();
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS yama_profiles (
        namespace_id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at INTEGER NOT NULL)`).run();
      return true;
    })().catch(function () { schemaPromise = null; return false; });
  }
  return schemaPromise;
}

const enc = new TextEncoder();
export async function sha256hex(s) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(String(s || "")));
  return Array.from(new Uint8Array(d)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}
export function validChatId(id) { return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id); }
export function validSyncToken(tok) { return typeof tok === "string" && /^[A-Za-z0-9_-]{32,200}$/.test(tok); }
function newId(prefix) {
  try { return prefix + crypto.randomUUID().replace(/-/g, ""); } catch (e) { return prefix + Date.now() + Math.random().toString(36).slice(2); }
}

// Токен синхронизации → namespace. Создаёт namespace при первом предъявлении.
export async function namespaceFromToken(env, token) {
  if (!validSyncToken(token) || !env.DB) return null;
  if (!(await ensureSchema(env))) return null;
  const hash = await sha256hex(token);
  const row = await env.DB.prepare("SELECT namespace_id FROM yama_sync_tokens WHERE token_hash = ?").bind(hash).first();
  if (row) return { tokenHash: hash, namespaceId: row.namespace_id };
  const ns = newId("ns");
  await env.DB.prepare("INSERT OR IGNORE INTO yama_sync_tokens (token_hash, namespace_id, created_at) VALUES (?, ?, ?)")
    .bind(hash, ns, Date.now()).run();
  const again = await env.DB.prepare("SELECT namespace_id FROM yama_sync_tokens WHERE token_hash = ?").bind(hash).first();
  return { tokenHash: hash, namespaceId: again ? again.namespace_id : ns };
}

export async function getChat(env, chatId) {
  if (!env.DB || !validChatId(chatId)) return null;
  return env.DB.prepare("SELECT * FROM yama_chats WHERE id = ?").bind(chatId).first();
}

// Создаёт/забирает строку чата. foreign=true — чат принадлежит другому namespace.
export async function ensureChatRow(env, chatId, namespaceId, title) {
  if (!env.DB || !validChatId(chatId)) return null;
  await ensureSchema(env);
  const row = await getChat(env, chatId);
  if (row) {
    // Не даём использовать или привязывать чужой чат.
    // Чат без namespace переносится только через явный sync push.
    const rowNamespace = row.namespace_id || null;
    const requestedNamespace = namespaceId || null;
    if (rowNamespace !== requestedNamespace) return { chat: row, foreign: true };
    return { chat: row, foreign: false };
  }
  const now = Date.now();
  await env.DB.prepare("INSERT INTO yama_chats (id, namespace_id, title, archived, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)")
    .bind(chatId, namespaceId || null, String(title || "").slice(0, 200), now, now).run();
  return { chat: await getChat(env, chatId), foreign: false };
}

export async function countMessages(env, chatId) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM yama_messages WHERE chat_id = ?").bind(chatId).first();
  return r ? Number(r.n || 0) : 0;
}
export async function maxSeq(env, chatId) {
  const r = await env.DB.prepare("SELECT MAX(seq) AS s FROM yama_messages WHERE chat_id = ?").bind(chatId).first();
  return r && r.s != null ? Number(r.s) : 0;
}
export async function listMessages(env, chatId, afterSeq, limit) {
  const rows = (await env.DB.prepare(
    "SELECT id, seq, role, content, meta_json, embedding_json, created_at FROM yama_messages WHERE chat_id = ? AND seq >= ? ORDER BY seq ASC LIMIT ?"
  ).bind(chatId, afterSeq || 0, limit || 5000).all()).results || [];
  return rows;
}

async function insertMessageAt(env, chatId, seq, role, content, meta) {
  const id = newId("m");
  await env.DB.prepare("INSERT INTO yama_messages (id, chat_id, seq, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, chatId, seq, role, String(content || "").slice(0, 32000), meta ? JSON.stringify(meta) : null, Date.now()).run();
  return id;
}
async function appendMessage(env, chatId, role, content, meta) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const seq = (await maxSeq(env, chatId)) + 1;
    try { return await insertMessageAt(env, chatId, seq, role, content, meta); }
    catch (e) { if (attempt === 3) throw e; }
  }
  return null;
}

// Первичное наполнение из локальной истории клиента (один раз на чат).
export async function seedMessages(env, chatId, msgs) {
  if ((await countMessages(env, chatId)) > 0) return 0;
  let n = 0;
  for (const m of msgs) {
    if (!m || !m.content) continue;
    await appendMessage(env, chatId, m.role === "assistant" ? "assistant" : "user", m.content, null);
    n++;
  }
  if (n) await env.DB.prepare("UPDATE yama_chats SET updated_at = ? WHERE id = ?").bind(Date.now(), chatId).run();
  return n;
}

// Сохраняет пару пользователь+ассистент после успешного ответа. Возвращает id сообщений.
export async function persistExchange(env, info) {
  const chatId = info.chatId;
  const userId = await appendMessage(env, chatId, "user", info.userContent, null);
  const asstId = await appendMessage(env, chatId, "assistant", info.assistantReply, info.meta || null);
  await env.DB.prepare("UPDATE yama_chats SET updated_at = ? WHERE id = ?").bind(Date.now(), chatId).run();
  return { userId: userId, asstId: asstId };
}

/* ---------- эмбеддинги (bge-m3, мультиязычный, Workers AI) ---------- */
export async function embedTexts(env, texts) {
  if (!env || !env.AI || typeof env.AI.run !== "function" || !texts.length) return texts.map(function () { return null; });
  try {
    const res = await env.AI.run(EMBED_MODEL, { text: texts.map(function (t) { return String(t || "").slice(0, 6000); }) });
    const data = res && res.data;
    if (Array.isArray(data) && data.length === texts.length && Array.isArray(data[0])) return data;
    if (Array.isArray(data) && Array.isArray(data[0])) return data;
    return texts.map(function () { return null; });
  } catch (e) { return texts.map(function () { return null; }); }
}
async function storeEmbeddings(env, pairs) {
  // pairs: [{id, embedding}]
  for (const p of pairs) {
    if (!p.id || !p.embedding) continue;
    try {
      await env.DB.prepare("UPDATE yama_messages SET embedding_json = ? WHERE id = ?").bind(JSON.stringify(p.embedding), p.id).run();
    } catch (e) { /* строка могла быть заменена sync-пушем */ }
  }
}
export async function embedMissing(env, chatId, limit) {
  const rows = (await env.DB.prepare(
    "SELECT id, content FROM yama_messages WHERE chat_id = ? AND embedding_json IS NULL ORDER BY seq DESC LIMIT ?"
  ).bind(chatId, limit || 200).all()).results || [];
  if (!rows.length) return 0;
  const vecs = await embedTexts(env, rows.map(function (r) { return r.content; }));
  await storeEmbeddings(env, rows.map(function (r, i) { return { id: r.id, embedding: vecs[i] }; }));
  return rows.length;
}

function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (!na || !nb) return -1;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
function wordsOf(text) {
  return String(text || "").toLowerCase().match(/[a-zа-яё0-9]{4,}/g) || [];
}
function lexicalScore(queryWords, text) {
  if (!queryWords.length) return 0;
  const set = new Set(queryWords);
  const tw = wordsOf(text);
  if (!tw.length) return 0;
  let hits = 0;
  tw.forEach(function (w) { if (set.has(w)) hits++; });
  return hits / tw.length;
}

// Релевантные старые сообщения: векторный поиск, при пустых эмбеддингах — лексический фолбэк.
export async function retrieveRelevant(env, chatId, query, fromSeq, toSeq, topK) {
  const rows = (await env.DB.prepare(
    "SELECT seq, role, content, embedding_json FROM yama_messages WHERE chat_id = ? AND seq >= ? AND seq <= ? ORDER BY seq DESC LIMIT 400"
  ).bind(chatId, fromSeq || 0, toSeq).all()).results || [];
  if (!rows.length) return [];
  const haveEmbeddings = rows.some(function (r) { return r.embedding_json; });
  let scored;
  if (haveEmbeddings) {
    const qvec = (await embedTexts(env, [query]))[0];
    scored = rows.map(function (r) {
      let v = null;
      try { v = r.embedding_json ? JSON.parse(r.embedding_json) : null; } catch (e) { v = null; }
      return { row: r, score: v && qvec ? cosine(qvec, v) : lexicalScore(wordsOf(query), r.content) };
    }).filter(function (x) { return x.score > 0.12; });
  } else {
    const qw = wordsOf(query);
    scored = rows.map(function (r) { return { row: r, score: lexicalScore(qw, r.content) }; })
      .filter(function (x) { return x.score > 0.02; });
  }
  scored.sort(function (a, b) { return b.score - a.score; });
  return scored.slice(0, topK || 6).map(function (x) { return x.row; }).sort(function (a, b) { return a.seq - b.seq; });
}

/* ---------- факты ---------- */
export async function listFacts(env, namespaceId, chatId, limit) {
  // Глобальные факты аккаунта + факты этого чата, свежайшие сверху.
  const rows = (await env.DB.prepare(
    "SELECT text FROM yama_facts WHERE (namespace_id = ? AND chat_id IS NULL) OR chat_id = ? ORDER BY updated_at DESC LIMIT ?"
  ).bind(namespaceId || "", chatId || "", limit || 40).all()).results || [];
  return rows.map(function (r) { return r.text; });
}
export async function addFacts(env, namespaceId, chatId, facts) {
  let added = 0;
  const fresh = [];
  for (const raw of facts || []) {
    const text = String(raw || "").trim().slice(0, 300);
    if (text.length < 8) continue;
    const hash = await sha256hex(text.toLowerCase());
    const exists = await env.DB.prepare(
      "SELECT id FROM yama_facts WHERE text_hash = ? AND ((namespace_id = ? AND chat_id IS NULL) OR chat_id = ?)"
    ).bind(hash, namespaceId || "", chatId || "").first();
    if (exists) continue;
    const id = newId("f");
    const now = Date.now();
    await env.DB.prepare("INSERT INTO yama_facts (id, namespace_id, chat_id, kind, text, text_hash, created_at, updated_at) VALUES (?, ?, ?, 'fact', ?, ?, ?, ?)")
      .bind(id, namespaceId || null, chatId || null, text, hash, now, now).run();
    fresh.push({ id: id, text: text });
    added++;
  }
  if (fresh.length) {
    const vecs = await embedTexts(env, fresh.map(function (f) { return f.text; }));
    for (let i = 0; i < fresh.length; i++) {
      if (!vecs[i]) continue;
      try { await env.DB.prepare("UPDATE yama_facts SET embedding_json = ? WHERE id = ?").bind(JSON.stringify(vecs[i]), fresh[i].id).run(); } catch (e) {}
    }
  }
  return added;
}

/* ---------- явные команды памяти («запомни: …» / «забудь всё») ---------- */
// Чистая функция (без D1) — покрыта юнит-тестами. Срабатывает только если
// сообщение НАЧИНАЕТСЯ с команды, чтобы не ловить просьбы в середине текста.
export function parseMemoryCommand(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  const m = t.match(/^(?:запомни(?:\s|,|:)+|remember(?:\s+that)?[:\s]+)([\s\S]{8,400})$/i);
  if (m) return { type: "remember", text: m[1].trim().slice(0, 300) };
  if (/^(?:забудь\s+всё|забудь\s+все|очисти(?:те)?\s+память|забудь\s+обо\s+мне|forget\s+everything|clear\s+(?:your\s+)?memory)/i.test(t)) {
    return { type: "forgetAll" };
  }
  return null;
}

// Факты с id — для панели памяти в UI (пользователь видит, что сохранено, и может удалить).
export async function listFactsFull(env, namespaceId, chatId, limit) {
  if (!env.DB) return [];
  const rows = (await env.DB.prepare(
    "SELECT id, text, chat_id, updated_at FROM yama_facts WHERE (namespace_id = ? AND chat_id IS NULL) OR chat_id = ? ORDER BY updated_at DESC LIMIT ?"
  ).bind(namespaceId || "", chatId || "", limit || 100).all()).results || [];
  return rows.map(function (r) { return { id: r.id, text: r.text, chatId: r.chat_id || null, updatedAt: r.updated_at || 0 }; });
}

// Удаление фактов строго внутри области: глобальные факты namespace + факты чата.
// ids === null — очистить всё в области. Без области (ни ns, ни чата) ничего не трогаем.
export async function deleteFacts(env, namespaceId, chatId, ids) {
  if (!env.DB) return 0;
  if (!namespaceId && !chatId) return 0;
  await ensureSchema(env);
  const binds = [namespaceId || "", chatId || ""];
  let sql = "DELETE FROM yama_facts WHERE ((namespace_id = ? AND chat_id IS NULL) OR chat_id = ?)";
  if (Array.isArray(ids)) {
    const clean = ids.filter(function (x) { return typeof x === "string" && /^[\w-]{4,64}$/.test(x); }).slice(0, 200);
    if (!clean.length) return 0;
    sql += " AND id IN (" + clean.map(function () { return "?"; }).join(",") + ")";
    for (const id of clean) binds.push(id);
  }
  /* bind() у D1 требует нормальный this: apply(null, …) бросает «illegal invocation»,
     ошибка молча глоталась в chat.js — и «Забудь всё» ничего не удаляло. Вызываем честно. */
  const stmt = env.DB.prepare(sql);
  const bound = binds.length ? stmt.bind(...binds) : stmt;
  const r = await bound.run();
  return (r && r.meta && r.meta.changes) || 0;
}

/* ---------- сборка контекста на запрос ---------- */
// Возвращает { count, recent: [{role,content}], addition } — addition встраивается в system.
export async function assembleContext(env, chatId, namespaceId, latestText) {
  const chat = await getChat(env, chatId);
  if (!chat) return { count: 0, recent: [], addition: "" };
  const total = await countMessages(env, chatId);
  if (!total) return { count: 0, recent: [], addition: chat.summary ? "[Сводка ранней части этого чата]\n" + chat.summary : "" };
  const topSeq = await maxSeq(env, chatId);
  const summarySeq = Number(chat.summary_seq || 0);
  const recentFrom = Math.max(summarySeq, topSeq - 9);
  const recentRows = await listMessages(env, chatId, recentFrom, 5000);
  const recent = recentRows.slice(-10).map(function (r) {
    return { role: r.role === "assistant" ? "assistant" : "user", content: String(r.content || "").slice(0, 8000) };
  });

  const parts = [];
  if (chat.summary) parts.push("[Сводка ранней части этого чата — сжатая история происходившего; учитывай как контекст, но не пересказывай без нужды]\n" + String(chat.summary).slice(0, 5000));

  const facts = await listFacts(env, namespaceId || chat.namespace_id || "", chatId, 40);
  if (facts.length) parts.push("[Проверенные факты о пользователе и принятых решениях. Используй только относящееся к текущему запросу; не перечисляй всё подряд]\n" + facts.map(function (f) { return "- " + f; }).join("\n").slice(0, 3000));

  const retrTo = topSeq - 10;
  if (retrTo >= summarySeq && String(latestText || "").trim().length >= 8) {
    try {
      const rel = await retrieveRelevant(env, chatId, latestText, summarySeq, retrTo, 6);
      if (rel.length) {
        const block = rel.map(function (r) {
          return (r.role === "assistant" ? "Ассистент: " : "Пользователь: ") + String(r.content || "").slice(0, 2000);
        }).join("\n").slice(0, 8000);
        parts.push("[Фрагменты ранней переписки этого чата, релевантные текущему запросу]\n" + block);
      }
    } catch (e) { /* поиск релевантного не должен ронять ответ */ }
  }
  return { count: total, recent: recent, addition: parts.join("\n\n") };
}

/* ---------- фоновая работа после ответа: эмбеддинги, факты, rolling summary ---------- */
const FACT_SYSTEM = "Извлеки из переписки только устойчивые факты о пользователе: имя, место, предпочтения, решения, договорённости, планы и проекты. Факт — только то, что пользователь прямо сказал о себе или что было явно решено; без домыслов, выводов и обещаний ассистента. Верни только JSON-массив строк на языке пользователя, максимум 5 штук, каждая — короткое конкретное утверждение («Пользователь живёт в Гомеле», «Решили делать отчёт по четвергам»). Если устойчивого нового нет — верни [].";
const SUMMARY_SYSTEM = "Сожми переписку в рабочую сводку для продолжения диалога. Сохрани: обсуждавшиеся темы, принятые решения и договорённости, имена, числа, даты и обещания с обеих сторон; выброси повторы, приветствия и пустую болтовню. Пиши конспективно, на языке переписки, до 3500 символов. Верни только текст сводки, без вступлений и без оценки.";

async function postProcess(env, info, askCheap) {
  /* После «Забудь всё» ничего не извлекаем и не пересобираем: транскрипт ещё
     содержит старые реплики, и фоновый разбор воскресил бы только что удалённые факты */
  const mc = parseMemoryCommand(info.userText || "");
  if (mc && mc.type === "forgetAll") return;
  try {
    await embedMissing(env, info.chatId, 60);
  } catch (e) {}
  // Факты — не каждый обмен, а раз в несколько реплик и только по свежим сообщениям.
  try {
    const total = await countMessages(env, info.chatId);
    if (total >= 2 && total % 2 === 0 && String(info.userText || "").length >= 8) {
      const rows = await listMessages(env, info.chatId, Math.max(0, (await maxSeq(env, info.chatId)) - 7), 20);
      const transcript = rows.map(function (r) { return (r.role === "assistant" ? "Ассистент: " : "Пользователь: ") + String(r.content || "").slice(0, 1000); }).join("\n");
      const out = await askCheap(FACT_SYSTEM, transcript);
      const m = String(out || "").match(/\[[\s\S]*\]/);
      if (m) {
        const arr = JSON.parse(m[0]);
        if (Array.isArray(arr)) await addFacts(env, info.namespaceId, info.chatId, arr.slice(0, 5));
      }
    }
  } catch (e) {}
  // Rolling summary: держим последние 10 реплик дословно, остальное сжимаем в сводку.
  try {
    const chat = await getChat(env, info.chatId);
    if (!chat) return;
    const topSeqNow = await maxSeq(env, info.chatId);
    const summarySeq = Number(chat.summary_seq || 0);
    const unsummarized = topSeqNow - summarySeq;
    if (unsummarized >= 24 && topSeqNow - 10 > summarySeq) {
      const segTo = topSeqNow - 10;
      const rows = (await env.DB.prepare(
        "SELECT seq, role, content FROM yama_messages WHERE chat_id = ? AND seq >= ? AND seq <= ? ORDER BY seq ASC LIMIT 200"
      ).bind(info.chatId, summarySeq, segTo).all()).results || [];
      if (rows.length >= 12) {
        const transcript = ((chat.summary ? "Предыдущая сводка:\n" + chat.summary + "\n\nНовый фрагмент:\n" : "") +
          rows.map(function (r) { return (r.role === "assistant" ? "Ассистент: " : "Пользователь: ") + String(r.content || "").slice(0, 1200); }).join("\n")).slice(0, 24000);
        const out = await askCheap(SUMMARY_SYSTEM, transcript);
        const summary = String(out || "").trim().slice(0, 5000);
        if (summary.length > 50) {
          await env.DB.prepare("UPDATE yama_chats SET summary = ?, summary_seq = ? WHERE id = ?")
            .bind(summary, segTo + 1, info.chatId).run();
        }
      }
    }
  } catch (e) {}
}

// Ставит фоновую работу в waitUntil (ответ клиенту не ждёт её завершения).
export function schedulePostProcessing(env, waitUntil, info, askCheap) {
  const job = postProcess(env, info, askCheap).catch(function () {});
  if (typeof waitUntil === "function") { try { waitUntil(job); return; } catch (e) {} }
  // без waitUntil не блокируем: работа продолжается, пока живёт изолят
}
