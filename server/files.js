// Workspace Агента в D1 (yama_files): файлы по путям в пространстве синхронизации.
// Агент работает с workspace по задаче; файлы переживают закрытие чата.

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


export const WS_MAX_FILES = 500;
export const WS_MAX_BYTES = 64 * 1024 * 1024;

// Нормализация пути workspace: "docs//a/./b.txt" -> "docs/a/b.txt", ".." выкидываем.
export function normalizePath(p, fallback) {
  const raw = String(p == null ? "" : p).replace(/\\/g, "/");
  let parts = raw.split("/").map(function (s) { return s.trim(); })
    .filter(function (s) { return s && s !== "." && s !== ".."; })
    .map(function (s) { return s.replace(/[:*?"<>|]/g, "_").slice(0, 80); })
    .filter(Boolean);
  if (!parts.length) return cleanFileName(fallback || "file.txt");
  if (parts.length > 5) parts = parts.slice(0, 4).concat([parts[parts.length - 1]]);
  parts[parts.length - 1] = cleanFileName(parts[parts.length - 1]);
  return parts.join("/");
}

export function displayPath(r) {
  return (r && r.path) || (r && r.name) || "file.txt";
}

function uuidFile() {
  return (typeof crypto !== "undefined" && crypto.randomUUID)
    ? crypto.randomUUID()
    : "f" + Date.now().toString(36) + Math.random().toString(16).slice(2, 14);
}

export async function filesSchema(env) {
  if (!env || !env.DB) return false;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS yama_files (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, content TEXT NOT NULL, ts INTEGER NOT NULL, namespace_id TEXT DEFAULT '', chat_id TEXT DEFAULT '', version INTEGER DEFAULT 1, updated_at INTEGER DEFAULT 0, path TEXT DEFAULT '')").run();
  // таблица уже могла существовать в старом виде — досоздаём колонки по одной
  const adds = [["namespace_id", "TEXT DEFAULT ''"], ["chat_id", "TEXT DEFAULT ''"], ["version", "INTEGER DEFAULT 1"], ["updated_at", "INTEGER DEFAULT 0"], ["path", "TEXT DEFAULT ''"]];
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
    path: displayPath(r),
  };
}

async function byName(env, name) {
  const res = await env.DB.prepare("SELECT * FROM yama_files WHERE name = ? ORDER BY updated_at DESC, ts DESC").bind(name).all();
  return (res && res.results) || [];
}

// Поиск файла: точный путь в workspace, потом имя в том же пространстве.
export async function findFileRow(env, scope, ref) {
  if (!env || !env.DB) return null;
  await filesSchema(env);
  scope = scope || {};
  if (ref && ref.id) {
    const r = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(String(ref.id)).first();
    return r || null;
  }
  const ns = scope.namespaceId || "", ch = scope.chatId || "";
  const wanted = normalizePath(ref && (ref.path || ref.name), ref && ref.name);
  const byP = await byPath(env, ns, ch, wanted);
  if (byP.length) return byP[0];
  const base = wanted.split("/").pop();
  const byN = await byName(env, base);
  if (!byN.length) return null;
  if (ch) {
    return byN.find(function (r) { return (r.namespace_id || "") === ns && (r.chat_id || "") === ch; })
      || byN.find(function (r) { return !(r.namespace_id || "") && !(r.chat_id || ""); })
      || null;
  }
  return (ns ? byN.find(function (r) { return (r.namespace_id || "") === ns; }) : null)
    || byN.find(function (r) { return !(r.namespace_id || ""); })
    || null;
}

async function byPath(env, ns, ch, path) {
  const res = await env.DB.prepare("SELECT * FROM yama_files WHERE (path = ? OR name = ?) ORDER BY updated_at DESC, ts DESC").bind(path, path).all();
  const rows = (res && res.results) || [];
  if (ch) {
    const mine = rows.filter(function (r) { return (r.namespace_id || "") === ns && (r.chat_id || "") === ch; });
    if (mine.length) return mine;
    return rows.filter(function (r) { return !(r.namespace_id || "") && !(r.chat_id || ""); });
  }
  return ns ? rows.filter(function (r) { return (r.namespace_id || "") === ns || !(r.namespace_id || ""); }) : rows;
}

// Все файлы workspace пространства (без привязки к чату) + легаси без namespace.
export async function listWorkspaceRows(env, namespaceId, chatId) {
  if (!env || !env.DB) return [];
  await filesSchema(env);
  let res;
  if (namespaceId && chatId) res = await env.DB.prepare("SELECT * FROM yama_files WHERE (namespace_id = ? AND chat_id = ?) OR (namespace_id = '' AND chat_id = '') ORDER BY updated_at DESC, ts DESC").bind(namespaceId, chatId).all();
  else if (namespaceId) res = await env.DB.prepare("SELECT * FROM yama_files WHERE namespace_id = ? OR namespace_id = '' ORDER BY updated_at DESC, ts DESC").bind(namespaceId).all();
  else res = await env.DB.prepare("SELECT * FROM yama_files ORDER BY updated_at DESC, ts DESC LIMIT 500").all();
  return (res && res.results) || [];
}

/* Текстовый инвентарь workspace для контекста моделей (build 157): одна строка
   на файл — путь, размер, версия. Чистая функция (тестируется без D1);
   пустой список -> пустая строка, в промпт ничего не добавляется. */
export function formatWorkspaceInventory(rows, cap) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "";
  const max = cap && cap > 0 ? cap : 120;
  const lines = list.slice(0, max).map(function (r) {
    const p = String((r && (r.path || r.name)) || "file");
    const sz = Number(r && r.size) || 0;
    const human = sz >= 1048576 ? (sz / 1048576).toFixed(1) + "MB" : sz >= 1024 ? (sz / 1024).toFixed(1) + "KB" : sz + "B";
    return "- " + p + " (" + human + (r && r.version ? ", v" + r.version : "") + ")";
  });
  if (list.length > max) lines.push("- …и ещё " + (list.length - max) + " файлов");
  return lines.join("\n").slice(0, 6000);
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

// Создать файл по пути workspace или обновить существующий (версия растёт).
export async function upsertFile(env, scope, nameOrPath, content) {
  if (!await filesSchema(env)) throw new Error("хранилище файлов недоступно");
  const path = normalizePath(nameOrPath, nameOrPath);
  const base = path.split("/").pop();
  content = String(content || "");
  const mime = fileMime(base);
  const now = Date.now();
  const ns = (scope && scope.namespaceId) || "", ch = (scope && scope.chatId) || "";
  let existing = null;
  const byP = await byPath(env, ns, ch, path);
  if (byP.length) existing = byP[0];
  if (!existing && (ns || ch)) {
    const rows = await byName(env, base);
    if (ch) {
      existing = rows.find(function (r) { return (r.namespace_id || "") === ns && (r.chat_id || "") === ch && !(r.path || ""); })
        || rows.find(function (r) { return !(r.namespace_id || "") && !(r.chat_id || "") && !(r.path || ""); })
        || null;
    } else {
      existing = rows.find(function (r) { return (r.namespace_id || "") === ns && !(r.path || ""); }) || null;
    }
  }
  if (existing) {
    await env.DB.prepare("UPDATE yama_files SET content = ?, mime = ?, path = ?, version = version + 1, updated_at = ? WHERE id = ?").bind(content, mime, path, now, existing.id).run();
    const r = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(existing.id).first();
    return { row: r, created: false };
  }
  if (ns) {
    const cnt = ch
      ? await env.DB.prepare("SELECT COUNT(*) AS c FROM yama_files WHERE namespace_id = ? AND chat_id = ?").bind(ns, ch).first()
      : await env.DB.prepare("SELECT COUNT(*) AS c FROM yama_files WHERE namespace_id = ?").bind(ns).first();
    if (cnt && Number(cnt.c) >= WS_MAX_FILES) throw new Error("workspace переполнен (лимит " + WS_MAX_FILES + " файлов на чат)");
  }
  const id = uuidFile();
  await env.DB.prepare("INSERT INTO yama_files (id, name, mime, content, ts, namespace_id, chat_id, version, updated_at, path) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)").bind(id, base, mime, content, now, ns, ch, now, path).run();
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

/* ---------- ZIP (store, без сжатия) для скачивания всего workspace ---------- */
const CRC_TABLE = (function () {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// entries = [{name, content}] — content строкой (UTF-8) или Uint8Array.
export function zipStore(entries) {
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  const dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1, dosTime = 0;
  for (const e of entries) {
    const nameB = enc.encode(e.name);
    const data = typeof e.content === "string" ? enc.encode(e.content) : e.content;
    const crc = crc32(data);
    const lh = new Uint8Array(30), lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 имя
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameB.length, true);
    lv.setUint16(28, 0, true);
    chunks.push(lh, nameB, data);
    const ch = new Uint8Array(46), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameB.length, true);
    cv.setUint32(42, offset, true);
    central.push(ch, nameB);
    offset += 30 + nameB.length + data.length;
  }
  const cenSize = central.reduce(function (a, b) { return a + b.length; }, 0);
  const eh = new Uint8Array(22), ev = new DataView(eh.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cenSize + 22);
  let p = 0;
  for (const c of chunks.concat(central, [eh])) { out.set(c, p); p += c.length; }
  return out;
}

/* ---------- автосохранение документа-ответа в workspace (build 154) ----------
   Планировщик может не выбрать create_file — тогда готовый ответ сам становится
   файлом, если задача/ответ документоподобны. Агент понимает по смыслу, а не по команде. */
const DOC_MARKERS = /(план|программ|скрипт|конспект|документ|инструкц|чеклист|чек-лист|разбор|шпаргал|реферат|сочинен|сценарий|стать|руководств|отч[её]т|резюме|шаблон|памятк)/i;

export function workspacePathFor(question, reply) {
  const q = String(question || "");
  const text = String(reply || "");
  let folder = "docs", ext = ".md";
  if (/план/i.test(q)) folder = "plans";
  else if (/(программ|скрипт|код\b|функци|алгоритм)/i.test(q)) folder = "code";
  else if (/(конспект|шпаргал)/i.test(q)) folder = "notes";
  if (folder === "code") {
    const head = q + "\n" + text.slice(0, 3000);
    if (/```python|python|питон/i.test(head)) ext = ".py";
    else if (/```javascript|```js\b|javascript/i.test(head)) ext = ".js";
    else if (/```bash|```sh\b|bash|shell/i.test(head)) ext = ".sh";
    else if (/```go\b/i.test(head)) ext = ".go";
    else if (/```rust|rust/i.test(head)) ext = ".rs";
  }
  const hm = text.match(/^#{1,3}\s+(.+)$/m);
  const headLine = hm ? hm[1] : q;
  const slug = headLine.replace(/[#>*_`~[\](){}|]/g, " ").replace(/\s+/g, " ").trim()
    .split(" ").filter(Boolean).slice(0, 5).join("-").slice(0, 48) || "заметка";
  return folder + "/" + slug + ext;
}

// Возвращает meta сохранённого файла или null, если ответ — не документ.
export async function maybeAutoSaveWorkspaceFile(env, scope, question, reply) {
  const text = String(reply || "");
  if (!env || !env.DB || text.length < 60) return null;
  const docish = (DOC_MARKERS.test(String(question || "")) && text.length >= 300)
    || (text.length >= 1500 && /^#{1,3}\s/m.test(text));
  if (!docish) return null;
  const path = workspacePathFor(question, text);
  const out = await upsertFile(env, scope || {}, path, text.slice(0, 60000));
  return fileMeta(out.row);
}
