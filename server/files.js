// Файлы-артефакты Агента в D1 (yama_files): создание, чтение, правки, списки.
// Привязка к чату (namespace + chat_id): Агент помнит файлы между сообщениями.

export const FILE_MIME = {
  txt: "text/plain;charset=utf-8", md: "text/markdown;charset=utf-8", csv: "text/csv;charset=utf-8",
  json: "application/json", html: "text/html;charset=utf-8", htm: "text/html;charset=utf-8",
  py: "text/plain;charset=utf-8", js: "text/javascript;charset=utf-8", ts: "text/plain;charset=utf-8",
  sh: "text/plain;charset=utf-8", xml: "text/xml;charset=utf-8", log: "text/plain;charset=utf-8",
};

export function fileMime(name) {
  const ext = (String(name || "").split(".").pop() || "").toLowerCase();
  return FILE_MIME[ext] || "text/plain;charset=utf-8";
}

export function cleanFileName(name) {
  const n = String(name || "file.txt").replace(/[\\/:*?"<>|]/g, "_").trim().slice(0, 120);
  return n || "file.txt";
}

function uuidFile() {
  return (typeof crypto !== "undefined" && crypto.randomUUID)
    ? crypto.randomUUID()
    : "f" + Date.now().toString(36) + Math.random().toString(16).slice(2, 14);
}

export async function filesSchema(env) {
  if (!env || !env.DB) return false;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS yama_files (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, content TEXT NOT NULL, ts INTEGER NOT NULL, namespace_id TEXT DEFAULT '', chat_id TEXT DEFAULT '', version INTEGER DEFAULT 1, updated_at INTEGER DEFAULT 0)").run();
  // таблица уже могла существовать в старом виде — досоздаём колонки по одной
  const adds = [["namespace_id", "TEXT DEFAULT ''"], ["chat_id", "TEXT DEFAULT ''"], ["version", "INTEGER DEFAULT 1"], ["updated_at", "INTEGER DEFAULT 0"]];
  for (const [col, def] of adds) {
    try { await env.DB.prepare("ALTER TABLE yama_files ADD COLUMN " + col + " " + def).run(); } catch (e) { /* колонка уже есть */ }
  }
  return true;
}

export function fileMeta(r) {
  return {
    id: r.id,
    name: r.name,
    mime: r.mime || fileMime(r.name),
    size: new TextEncoder().encode(String(r.content || "")).length,
    version: r.version || 1,
    updated: r.updated_at || r.ts || 0,
    chatId: r.chat_id || "",
  };
}

async function byName(env, name) {
  const res = await env.DB.prepare("SELECT * FROM yama_files WHERE name = ? ORDER BY updated_at DESC, ts DESC").bind(name).all();
  return (res && res.results) || [];
}

// Поиск файла: сначала точный чат, потом то же пространство (namespace), потом старые строки без привязки.
export async function findFileRow(env, scope, ref) {
  if (!env || !env.DB) return null;
  await filesSchema(env);
  scope = scope || {};
  if (ref && ref.id) {
    const r = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(String(ref.id)).first();
    return r || null;
  }
  const rows = await byName(env, cleanFileName(ref && ref.name));
  if (!rows.length) return null;
  const ns = scope.namespaceId || "", ch = scope.chatId || "";
  return rows.find(function (r) { return (r.namespace_id || "") === ns && (r.chat_id || "") === ch; })
    || (ns ? rows.find(function (r) { return (r.namespace_id || "") === ns; }) : null)
    || rows.find(function (r) { return !(r.namespace_id || ""); })
    || null;
}

export async function listFileRows(env, scope) {
  if (!env || !env.DB) return [];
  await filesSchema(env);
  scope = scope || {};
  const ns = scope.namespaceId || "", ch = scope.chatId || "";
  let res;
  if (ns && ch) res = await env.DB.prepare("SELECT * FROM yama_files WHERE namespace_id = ? AND chat_id = ? ORDER BY updated_at DESC, ts DESC").bind(ns, ch).all();
  else if (ns) res = await env.DB.prepare("SELECT * FROM yama_files WHERE namespace_id = ? ORDER BY updated_at DESC, ts DESC").bind(ns).all();
  else if (ch) res = await env.DB.prepare("SELECT * FROM yama_files WHERE chat_id = ? ORDER BY updated_at DESC, ts DESC").bind(ch).all();
  else res = await env.DB.prepare("SELECT * FROM yama_files ORDER BY updated_at DESC, ts DESC LIMIT 50").all();
  return ((res && res.results) || []).map(fileMeta);
}

// Создать файл или обновить одноимённый в том же чате (версия растёт).
export async function upsertFile(env, scope, name, content) {
  if (!await filesSchema(env)) throw new Error("хранилище файлов недоступно");
  name = cleanFileName(name);
  content = String(content || "");
  const mime = fileMime(name);
  const now = Date.now();
  const ns = (scope && scope.namespaceId) || "", ch = (scope && scope.chatId) || "";
  let existing = null;
  if (ns || ch) {
    const rows = await byName(env, name);
    existing = rows.find(function (r) { return (r.namespace_id || "") === ns && (r.chat_id || "") === ch; }) || null;
  }
  if (existing) {
    await env.DB.prepare("UPDATE yama_files SET content = ?, mime = ?, version = version + 1, updated_at = ? WHERE id = ?").bind(content, mime, now, existing.id).run();
    const r = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(existing.id).first();
    return { row: r, created: false };
  }
  const id = uuidFile();
  await env.DB.prepare("INSERT INTO yama_files (id, name, mime, content, ts, namespace_id, chat_id, version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)").bind(id, name, mime, content, now, ns, ch, now).run();
  const r = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(id).first();
  return { row: r, created: true };
}

export async function saveFileContent(env, id, content) {
  if (!await filesSchema(env)) throw new Error("хранилище файлов недоступно");
  const row = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(id).first();
  if (!row) throw new Error("файл не найден");
  await env.DB.prepare("UPDATE yama_files SET content = ?, mime = ?, version = version + 1, updated_at = ? WHERE id = ?")
    .bind(String(content || ""), fileMime(row.name), Date.now(), id).run();
  return await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(id).first();
}

export async function deleteFileRow(env, id) {
  if (!await filesSchema(env)) throw new Error("хранилище файлов недоступно");
  await env.DB.prepare("DELETE FROM yama_files WHERE id = ?").bind(id).run();
}
