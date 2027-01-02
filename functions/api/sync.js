// Синхронизация чатов/профиля между устройствами по коду (X-Yama-Sync).
// GET  /api/sync         → { chats: [...полностью...], profile }
// POST /api/sync/push    { chats: [...], profile? } → upsert (сообщения заменяются присланными)
// DELETE /api/sync       { chatId } → удалить чат навсегда (только владелец namespace)
import { json, preflight } from "../../server/http.js";
import {
  ensureSchema, namespaceFromToken, validChatId, embedMissing,
} from "../../server/memory.js";
import { clipRun } from "../../server/activity.js";

export const onRequestOptions = preflight;

async function ownNamespace(context) {
  const env = context.env || {};
  if (!env.DB) return { env: env, ns: null };
  await ensureSchema(env);
  const ns = await namespaceFromToken(env, context.request.headers.get("X-Yama-Sync") || "");
  return { env: env, ns: ns };
}

function clipChat(c) {
  return {
    id: String(c.id || ""),
    title: String(c.title || "").slice(0, 200),
    ts: Number(c.ts || Date.now()),
    archived: !!c.archived,
    archivedAt: c.archivedAt ? Number(c.archivedAt) : undefined,
    messages: (Array.isArray(c.messages) ? c.messages : []).slice(0, 3000).map(function (m) {
      const out = {
        role: m && (m.role === "assistant" || m.role === "agent") ? "assistant" : "user",
        text: String((m && m.text) || "").slice(0, 20000),
      };
      if (m && m.attach) out.attach = m.attach;
      if (m && m.tag) out.tag = String(m.tag).slice(0, 80);
      if (m && m.fail) out.fail = true;
      if (m && m.err) out.err = true;
      if (m && m.run){ const run = clipRun(m.run); if (run) out.run = run; }
      return out;
    }),
  };
}

// Канонизация роли для клиента: сервер хранит "assistant", клиент рисует "agent"/"user".
// Дополнительно чинит старые испорченные ряды: два "user" подряд в этом приложении
// невозможны (пользователь не пишет дважды без ответа агента) — второй испорчен
// старым маппингом push-пути и на самом деле был агентом.
export function clientRole(prev, raw) {
  if (raw === "assistant" || raw === "agent") return "agent";
  return prev === "user" ? "agent" : "user";
}

export async function onRequestGet(context) {
  const { env, ns } = await ownNamespace(context);
  if (!env.DB) return json({ error: "not_configured" }, 503);
  if (!ns) return json({ error: "bad_sync_token" }, 401);
  await ensureSchema(env);
  const chats = [];
  const rows = (await env.DB.prepare(
    "SELECT id, title, archived, updated_at FROM yama_chats WHERE namespace_id = ? ORDER BY updated_at DESC LIMIT 300"
  ).bind(ns.namespaceId).all()).results || [];
  for (const r of rows) {
    const msgs = (await env.DB.prepare(
      "SELECT role, content, meta_json FROM yama_messages WHERE chat_id = ? ORDER BY seq ASC LIMIT 3000"
    ).bind(r.id).all()).results || [];
    const roles = [];
    let prevRole = "";
    for (const m of msgs) { const cr = clientRole(prevRole, m.role); roles.push(cr); prevRole = cr; }
    chats.push({
      id: r.id,
      title: r.title || "",
      ts: Number(r.updated_at || 0),
      archived: !!Number(r.archived || 0),
      messages: msgs.map(function (m, i) {
        const out = { role: roles[i], text: m.content || "" };
        try {
          const meta = m.meta_json ? JSON.parse(m.meta_json) : null;
          if (meta && meta.attach) out.attach = meta.attach;
          if (meta && meta.tag && meta.tag !== "Yama") out.tag = meta.tag;
          if (meta && meta.fail) out.fail = true;
          if (meta && meta.err) out.err = true;
          if (meta && meta.run){ const run = clipRun(meta.run); if (run) out.run = run; }
        } catch (e) {}
        return out;
      }),
    });
  }
  let profile = null;
  const pr = await env.DB.prepare("SELECT data_json FROM yama_profiles WHERE namespace_id = ?").bind(ns.namespaceId).first();
  if (pr && pr.data_json) { try { profile = JSON.parse(pr.data_json); } catch (e) { profile = null; } }
  return json({ ok: true, chats: chats, profile: profile });
}

export async function onRequestPost(context) {
  const { env, ns } = await ownNamespace(context);
  if (!env.DB) return json({ error: "not_configured" }, 503);
  if (!ns) return json({ error: "bad_sync_token" }, 401);
  let body;
  try { body = await context.request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const waitUntil = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;

  if (body && body.profile && typeof body.profile === "object") {
    try {
      await env.DB.prepare("INSERT INTO yama_profiles (namespace_id, data_json, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(namespace_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at")
        .bind(ns.namespaceId, JSON.stringify(body.profile).slice(0, 20000), Date.now()).run();
    } catch (e) {}
  }

  const incoming = Array.isArray(body && body.chats) ? body.chats : [];
  let pushed = 0, skipped = 0;
  const touched = [];
  for (const raw of incoming) {
    const c = clipChat(raw || {});
    if (!validChatId(c.id)) { skipped++; continue; }
    const existing = await env.DB.prepare("SELECT namespace_id FROM yama_chats WHERE id = ?").bind(c.id).first();
    if (existing && existing.namespace_id && existing.namespace_id !== ns.namespaceId) { skipped++; continue; }
    const now = c.ts || Date.now();
    if (existing) {
      await env.DB.prepare("UPDATE yama_chats SET namespace_id = ?, title = ?, archived = ?, updated_at = ? WHERE id = ?")
        .bind(ns.namespaceId, c.title, c.archived ? 1 : 0, now, c.id).run();
    } else {
      await env.DB.prepare("INSERT INTO yama_chats (id, namespace_id, title, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(c.id, ns.namespaceId, c.title, c.archived ? 1 : 0, now, now).run();
    }
    await env.DB.prepare("DELETE FROM yama_messages WHERE chat_id = ?").bind(c.id).run();
    let seq = 0;
    for (const m of c.messages) {
      seq++;
      const meta = {};
      if (m.attach) meta.attach = m.attach;
      if (m.tag) meta.tag = m.tag;
      if (m.fail) meta.fail = true;
      if (m.err) meta.err = true;
      if (m.run){ const run = clipRun(m.run); if (run) meta.run = run; }
      await env.DB.prepare("INSERT INTO yama_messages (id, chat_id, seq, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind("m" + c.id + "-" + seq, c.id, seq, m.role, m.text, JSON.stringify(meta), now).run();
    }
    pushed++;
    touched.push(c.id);
  }
  if (touched.length && waitUntil) {
    waitUntil(Promise.all(touched.map(function (id) { return embedMissing(env, id, 200).catch(function () { return 0; }); })));
  }
  return json({ ok: true, pushed: pushed, skipped: skipped });
}

export async function onRequestDelete(context) {
  const { env, ns } = await ownNamespace(context);
  if (!env.DB) return json({ error: "not_configured" }, 503);
  if (!ns) return json({ error: "bad_sync_token" }, 401);
  let chatId = "";
  try { const b = await context.request.json(); chatId = String((b && b.chatId) || ""); } catch (e) {}
  if (!chatId) chatId = String(new URL(context.request.url).searchParams.get("chatId") || "");
  if (!validChatId(chatId)) return json({ error: "bad_chat_id" }, 400);
  const row = await env.DB.prepare("SELECT namespace_id FROM yama_chats WHERE id = ?").bind(chatId).first();
  if (row && row.namespace_id && row.namespace_id !== ns.namespaceId) return json({ error: "foreign_chat" }, 403);
  await env.DB.prepare("DELETE FROM yama_messages WHERE chat_id = ?").bind(chatId).run();
  await env.DB.prepare("DELETE FROM yama_facts WHERE chat_id = ?").bind(chatId).run();
  await env.DB.prepare("DELETE FROM yama_chats WHERE id = ?").bind(chatId).run();
  return json({ ok: true });
}
