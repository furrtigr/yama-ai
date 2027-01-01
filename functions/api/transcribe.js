// POST /api/transcribe — распознавание речи сервером (качественный голос вместо Web Speech).
// multipart/form-data: audio=<blob>, language=ru|en (необязательно; без него Whisper сам определяет язык)
// Цепочка: Groq whisper-large-v3-turbo (пул ключей) → Workers AI @cf/openai/whisper-large-v3-turbo.
// Ответ: { ok, text, provider }
import { withUserKeys } from "./keys.js";
import { json, preflight } from "../../server/http.js";
import { pool, KEY_ENV, UA } from "../../server/providers.js";
import { recordUsage } from "../../server/usage.js";

export const onRequestOptions = preflight;

const MAX_AUDIO_BYTES = 12 * 1024 * 1024;

export async function onRequestGet() {
  return json({ ok: true, providers: ["groq:whisper-large-v3-turbo", "cfai:@cf/openai/whisper-large-v3-turbo"] });
}

function bytesToBase64(bytes) {
  let bin = "";
  const CH = 32768;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

async function groqTranscribe(env, waitUntil, buf, type, lang) {
  const keys = pool(env, KEY_ENV.groq);
  const tried = [];
  for (let i = 0; i < Math.min(3, keys.length); i++) {
    try {
      const form = new FormData();
      form.append("file", new Blob([buf], { type: type || "audio/webm" }), "voice" + (type && type.indexOf("mp4") >= 0 ? ".mp4" : type && type.indexOf("ogg") >= 0 ? ".ogg" : ".webm"));
      form.append("model", "whisper-large-v3-turbo");
      form.append("response_format", "json");
      if (lang) form.append("language", lang);
      const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + keys[i], "User-Agent": UA },
        body: form,
        signal: AbortSignal.timeout(60000),
      });
      await recordUsage(env, "groq", { status: r.status }, waitUntil);
      if (!r.ok) { tried.push("groq:" + r.status); continue; }
      const d = await r.json();
      const text = String((d && d.text) || "").trim();
      if (text) return { text: text, provider: "groq" };
      tried.push("groq:empty");
    } catch (e) { tried.push("groq:error"); }
  }
  return { error: tried.join(",") || "groq:no-keys" };
}

async function cfaiTranscribe(env, waitUntil, buf, lang) {
  if (!env.AI || typeof env.AI.run !== "function") return { error: "cfai:no-binding" };
  try {
    const input = { audio: bytesToBase64(new Uint8Array(buf)) };
    if (lang) input.language = lang;
    const res = await env.AI.run("@cf/openai/whisper-large-v3-turbo", input);
    await recordUsage(env, "cfai", { status: 200 }, waitUntil);
    const text = String((res && res.text) || "").trim();
    if (text) return { text: text, provider: "cfai" };
    return { error: "cfai:empty" };
  } catch (e) {
    await recordUsage(env, "cfai", { status: 0 }, waitUntil);
    return { error: "cfai:error" };
  }
}

export async function onRequestPost(context) {
  const env = await withUserKeys(context.env || {});
  const waitUntil = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;
  let form;
  try { form = await context.request.formData(); } catch (e) { return json({ error: "bad form" }, 400); }
  const file = form.get("audio");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") return json({ error: "no audio" }, 400);
  const buf = await file.arrayBuffer();
  if (!buf.byteLength) return json({ error: "empty audio" }, 400);
  if (buf.byteLength > MAX_AUDIO_BYTES) return json({ error: "audio too large" }, 413);
  const langRaw = String(form.get("language") || "").trim().toLowerCase();
  const lang = (langRaw === "ru" || langRaw === "en") ? langRaw : "";

  const g = await groqTranscribe(env, waitUntil, buf, file.type || "", lang);
  if (g.text) return json({ ok: true, text: g.text, provider: g.provider });
  const c = await cfaiTranscribe(env, waitUntil, buf, lang);
  if (c.text) return json({ ok: true, text: c.text, provider: c.provider });
  return json({ error: "transcription failed", tried: [g.error, c.error] }, 502);
}
