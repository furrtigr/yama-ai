// POST /api/tts { text, lang?: "ru"|"en", voice?: "female"|"male" }
// Качественный голос: серверная цепочка TTS, при недоступности клиент уходит в браузерный голос.
//   en → Groq Orpheus (canopylabs/orpheus-v1-english) → Gemini TTS → Workers AI Aura-2-en
//   ru → Gemini TTS → Groq Orpheus (если примет) → Aura (нет).
// Ответ: { ok, audio: "data:<mime>;base64,...", mime, provider, voice, lang }
import { withUserKeys } from "./keys.js";
import { json, preflight } from "../../server/http.js";
import { pool, KEY_ENV, UA } from "../../server/providers.js";
import { recordUsage } from "../../server/usage.js";

export const onRequestOptions = preflight;

export async function onRequestGet() {
  return json({ ok: true, chain: ["groq:canopylabs/orpheus-v1-english", "google:gemini-2.5-flash-preview-tts", "cfai:@cf/deepgram/aura-2-en"] });
}

function bytesToBase64(bytes) {
  let bin = "";
  const CH = 32768;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}
function dataUrl(mime, bytes) { return "data:" + mime + ";base64," + bytesToBase64(bytes); }

// Gemini TTS отдаёт сырой PCM (L16). Оборачиваем в WAV, чтобы играл <audio>.
function pcm16ToWavDataUrl(b64, sampleRate) {
  const bin = atob(b64);
  const len = bin.length;
  const out = new Uint8Array(44 + len);
  const dv = new DataView(out.buffer);
  const wstr = function (off, s) { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); };
  wstr(0, "RIFF"); dv.setUint32(4, 36 + len, true); wstr(8, "WAVEfmt ");
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  wstr(36, "data"); dv.setUint32(40, len, true);
  for (let i = 0; i < len; i++) out[44 + i] = bin.charCodeAt(i);
  return "data:audio/wav;base64," + bytesToBase64(out);
}

async function groqTts(env, waitUntil, text, voice, tried) {
  const keys = pool(env, KEY_ENV.groq);
  for (let i = 0; i < Math.min(3, keys.length); i++) {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + keys[i], "User-Agent": UA },
        body: JSON.stringify({
          model: "canopylabs/orpheus-v1-english",
          voice: voice === "male" ? "daniel" : "hannah",
          input: text,
          response_format: "mp3",
        }),
        signal: AbortSignal.timeout(45000),
      });
      await recordUsage(env, "groq", { status: r.status }, waitUntil);
      if (!r.ok) { tried.push("groq:" + r.status); continue; }
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length > 1000) return { audio: dataUrl("audio/mpeg", buf), mime: "audio/mpeg", provider: "groq" };
      tried.push("groq:empty");
    } catch (e) { tried.push("groq:error"); }
  }
  if (!keys.length) tried.push("groq:no-keys");
  return null;
}

async function googleTts(env, waitUntil, text, voice, tried) {
  const keys = pool(env, KEY_ENV.google);
  for (let i = 0; i < Math.min(2, keys.length); i++) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": keys[i], "User-Agent": UA },
        body: JSON.stringify({
          contents: [{ parts: [{ text: text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice === "male" ? "Puck" : "Kore" } } },
          },
        }),
        signal: AbortSignal.timeout(45000),
      });
      await recordUsage(env, "google", { status: r.status }, waitUntil);
      if (!r.ok) { tried.push("google:" + r.status); continue; }
      const d = await r.json();
      const cand = d && d.candidates && d.candidates[0];
      const part = cand && cand.content && cand.content.parts && cand.content.parts[0];
      const inline = part && (part.inlineData || part.inline_data);
      if (inline && inline.data) {
        const mime = String(inline.mimeType || inline.mime_type || "");
        if (mime.indexOf("audio/wav") >= 0 || mime.indexOf("wav") >= 0) {
          return { audio: "data:audio/wav;base64," + inline.data, mime: "audio/wav", provider: "google" };
        }
        const m = mime.match(/rate=(\d+)/);
        const rate = m ? parseInt(m[1], 10) || 24000 : 24000;
        return { audio: pcm16ToWavDataUrl(inline.data, rate), mime: "audio/wav", provider: "google" };
      }
      tried.push("google:no-audio");
    } catch (e) { tried.push("google:error"); }
  }
  if (!keys.length) tried.push("google:no-keys");
  return null;
}

async function cfaiTts(env, waitUntil, text, voice, tried) {
  if (!env.AI || typeof env.AI.run !== "function") { tried.push("cfai:no-binding"); return null; }
  try {
    const out = await env.AI.run("@cf/deepgram/aura-2-en", {
      text: text,
      speaker: voice === "male" ? "apollo" : "luna",
    });
    await recordUsage(env, "cfai", { status: 200 }, waitUntil);
    let bytes = null;
    if (out instanceof ArrayBuffer) bytes = new Uint8Array(out);
    else if (ArrayBuffer.isView(out)) bytes = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    else if (out && out.audio instanceof ArrayBuffer) bytes = new Uint8Array(out.audio);
    else if (out && ArrayBuffer.isView(out.audio)) bytes = new Uint8Array(out.audio.buffer, out.audio.byteOffset, out.audio.byteLength);
    else if (out && typeof out.audio === "string" && out.audio) {
      const a = out.audio.indexOf("base64,") >= 0 ? out.audio : "data:audio/mpeg;base64," + out.audio;
      return { audio: a, mime: "audio/mpeg", provider: "cfai" };
    }
    if (bytes && bytes.length > 1000) return { audio: dataUrl("audio/mpeg", bytes), mime: "audio/mpeg", provider: "cfai" };
    tried.push("cfai:empty");
  } catch (e) { tried.push("cfai:error"); }
  return null;
}

export async function onRequestPost(context) {
  let req;
  try { req = await context.request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const text = String((req && req.text) || "").trim().slice(0, 900);
  if (!text) return json({ error: "no text" }, 400);
  const voice = req && req.voice === "male" ? "male" : "female";
  const lang = req && (req.lang === "ru" || req.lang === "en") ? req.lang : (/[а-яё]/i.test(text) ? "ru" : "en");
  const env = await withUserKeys(context.env || {});
  const waitUntil = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;
  const tried = [];
  const attempts = [];
  if (lang === "ru") {
    attempts.push(function () { return googleTts(env, waitUntil, text, voice, tried); });
    attempts.push(function () { return groqTts(env, waitUntil, text, voice, tried); });
  } else {
    attempts.push(function () { return groqTts(env, waitUntil, text, voice, tried); });
    attempts.push(function () { return googleTts(env, waitUntil, text, voice, tried); });
    attempts.push(function () { return cfaiTts(env, waitUntil, text, voice, tried); });
  }
  for (const attempt of attempts) {
    const r = await attempt();
    if (r) return json({ ok: true, audio: r.audio, mime: r.mime, provider: r.provider, voice: voice, lang: lang });
  }
  return json({ error: "tts unavailable", tried: tried }, 502);
}
