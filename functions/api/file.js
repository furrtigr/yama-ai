// Файлы-артефакты Агента: скачивание по id + список/чтение/правка для интерфейса.
// GET ?id=…            — скачивание (как раньше)
// GET ?action=list&chatId=… — файлы чата (нужен X-Yama-Sync)
// GET ?action=get&id=…  — содержимое для просмотра/правки (нужен свой namespace)
// POST {action:"update"|"delete", id, content?} — правка или удаление (свой namespace)
import { json, preflight } from "../../server/http.js";
import { namespaceFromToken, validChatId } from "../../server/memory.js";
import { filesSchema, listFileRows, saveFileContent, deleteFileRow, fileMeta } from "../../server/files.js";

async function nsId(context) {
  try {
    const ns = await namespaceFromToken(context.env, context.request.headers.get("X-Yama-Sync") || "");
    return ns ? ns.namespaceId : "";
  } catch (e) { return ""; }
}

function canTouch(row, ns) {
  return !(row.namespace_id || "") || (row.namespace_id || "") === ns;
}

export async function onRequestGet(context) {
  try {
    const env = context.env;
    const url = new URL(context.request.url);
    const id = String(url.searchParams.get("id") || "");
    const action = String(url.searchParams.get("action") || "");
    await filesSchema(env);
    if (action === "list") {
      const ns = await nsId(context);
      if (!ns) return json({ error: "no namespace" }, 403);
      const chatId = String(url.searchParams.get("chatId") || "");
      const files = await listFileRows(env, { namespaceId: ns, chatId: chatId && validChatId(chatId) ? chatId : "" });
      return json({ files: files });
    }
    if (action === "get") {
      if (!/^[a-f0-9-]{8,64}$/i.test(id)) return json({ error: "bad id" }, 400);
      const row = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(id).first();
      if (!row) return json({ error: "not found" }, 404);
      if (!canTouch(row, await nsId(context))) return json({ error: "forbidden" }, 403);
      return json({ file: fileMeta(row), content: String(row.content || "") });
    }
    if (!/^[a-f0-9-]{8,64}$/i.test(id)) return json({ error: "bad id" }, 400);
    const row = await env.DB.prepare("SELECT name, mime, content FROM yama_files WHERE id = ?").bind(id).first();
    if (!row) return json({ error: "not found" }, 404);
    return new Response(row.content, {
      headers: {
        "Content-Type": row.mime || "text/plain;charset=utf-8",
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(row.name || "file.txt"),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (e) {
    return json({ error: "file unavailable" }, 503);
  }
}

export async function onRequestPost(context) {
  try {
    const env = context.env;
    const body = await context.request.json().catch(function () { return null; });
    if (!body || !/^[a-f0-9-]{8,64}$/i.test(String(body.id || ""))) return json({ error: "bad id" }, 400);
    await filesSchema(env);
    const row = await env.DB.prepare("SELECT * FROM yama_files WHERE id = ?").bind(String(body.id)).first();
    if (!row) return json({ error: "not found" }, 404);
    if (!canTouch(row, await nsId(context))) return json({ error: "forbidden" }, 403);
    if (body.action === "delete") {
      await deleteFileRow(env, row.id);
      return json({ ok: true });
    }
    const content = String(body.content == null ? "" : body.content);
    if (content.length > 200000) return json({ error: "too large" }, 413);
    const saved = await saveFileContent(env, row.id, content);
    return json({ ok: true, file: fileMeta(saved) });
  } catch (e) {
    return json({ error: "file unavailable" }, 503);
  }
}

export const onRequestOptions = preflight;
