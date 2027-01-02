// Память агента для пользователя: список фактов и удаление по одному / всё сразу.
// GET  /api/memory?chatId=... → { facts: [{id, text, chatId, updatedAt}] }
// POST /api/memory { chatId?, action: "delete", ids: [...] } → { ok, deleted }
// POST /api/memory { chatId?, action: "clear" }              → { ok, deleted }
// Область: глобальные факты namespace (по X-Yama-Sync) + факты конкретного чата.
// Без namespace допустима только область чата (chatId); без обоих — 400.
import { json, preflight } from "../../server/http.js";
import {
  ensureSchema, namespaceFromToken, validChatId, listFactsFull, deleteFacts,
} from "../../server/memory.js";

export const onRequestOptions = preflight;

async function ownNamespace(context) {
  const env = context.env || {};
  if (!env.DB) return { env: env, ns: null };
  await ensureSchema(env);
  const ns = await namespaceFromToken(env, context.request.headers.get("X-Yama-Sync") || "");
  return { env: env, ns: ns };
}

export async function onRequestGet(context) {
  const { env, ns } = await ownNamespace(context);
  if (!env.DB) return json({ error: "not_configured" }, 503);
  let chatId = "";
  try { chatId = new URL(context.request.url).searchParams.get("chatId") || ""; } catch (e) {}
  if (chatId && !validChatId(chatId)) chatId = "";
  if (!ns && !chatId) return json({ error: "no_scope" }, 400);
  const facts = await listFactsFull(env, ns ? ns.namespaceId : null, chatId, 100);
  return json({ facts: facts, chatId: chatId || null });
}

export async function onRequestPost(context) {
  const { env, ns } = await ownNamespace(context);
  if (!env.DB) return json({ error: "not_configured" }, 503);
  let body = {};
  try { body = await context.request.json(); } catch (e) { /* пустое тело */ }
  const chatId = typeof body.chatId === "string" && validChatId(body.chatId) ? body.chatId : "";
  const nsId = ns ? ns.namespaceId : null;
  if (!nsId && !chatId) return json({ error: "no_scope" }, 400);
  if (body.action === "clear") {
    const deleted = await deleteFacts(env, nsId, chatId, null);
    return json({ ok: true, deleted: deleted });
  }
  const ids = Array.isArray(body.ids) ? body.ids.filter(function (x) { return typeof x === "string"; }).slice(0, 200) : [];
  if (!ids.length) return json({ error: "no_ids" }, 400);
  const deleted = await deleteFacts(env, nsId, chatId, ids);
  return json({ ok: true, deleted: deleted });
}
