// Yama AI — генерация картинок через серверный прокси (Cloudflare Pages Function).
//
// POST /api/image { prompt, modelRef? }
//   modelRef: "pollinations:<modelId>" — выбранная в пикере модель; без неё
//   прокси сам идёт по цепочке быстрых FLUX-моделей Pollinations.
// Ответ: { image: "data:image/jpeg;base64,…", provider, model }
//
// Ключ Pollinations — только серверный секрет POLLINATIONS_API_KEYS (пул через запятую).
// Gemini image на free-уровне не используется: квота generate_content_free_tier
// для image-моделей упирается в HTTP 429 (проверено 31.12.2026).

import { withUserKeys } from "./keys.js";
import { bridgePost } from "./bridge.js";
import { recordUsage } from "./usage.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const AUTO_MODELS = [
  "black-forest-labs/flux.1-schnell",
  "flux",
  "black-forest-labs/flux.2-klein-4b",
  "microsoft/mai-image-2.7-flash",
];

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({}, CORS, { "Content-Type": "application/json" }),
  });
}

function pool(env, name) {
  const v = env[name] || "";
  return String(v).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

async function genImage(key, model, prompt) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 45000);
  try {
    const url = "https://gen.pollinations.ai/image/" + encodeURIComponent(prompt)
      + "?model=" + encodeURIComponent(model) + "&width=1024&height=1024";
    const r = await fetch(url, {
      headers: { "Authorization": "Bearer " + key, "User-Agent": UA },
      signal: ctrl.signal,
    });
    if (!r.ok) {
      try { await r.text(); } catch (e) { /* тело не нужно */ }
      return { ok: false, status: r.status };
    }
    const buf = await r.arrayBuffer();
    const ct = (r.headers.get("Content-Type") || "image/jpeg").split(";")[0];
    const bytes = new Uint8Array(buf);
    let bin = "";
    const CH = 32768;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return { ok: true, dataUrl: "data:" + ct + ";base64," + btoa(bin) };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const env = await withUserKeys(context.env);
  let n = pool(env, "POLLINATIONS_API_KEYS").length;
  try {
    const r = await fetch("https://2f457a31.yama-ai.pages.dev/api/image", { headers: { "User-Agent": "Mozilla/5.0" } });
    if (r.ok) { const d = await r.json(); if (d && d.pools) n += d.pools.pollinations || 0; }
  } catch (e) { /* мост недоступен */ }
  return json({ ok: true, pools: { pollinations: n }, models: AUTO_MODELS });
}

export async function onRequestPost(context) {
  const env = await withUserKeys(context.env);
  const usageWait = typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : null;
  const track = async function (provider, status) {
    await recordUsage(env, provider, { status: status }, usageWait);
  };
  let req;
  try {
    req = await context.request.json();
  } catch (e) {
    return json({ error: "bad json" }, 400);
  }
  const prompt = String(req.prompt || "").trim().slice(0, 600);
  if (!prompt) return json({ error: "no prompt" }, 400);
  // Мост: пул Pollinations пуст — картинку рисует резервный деплой.
  if (!pool(env, "POLLINATIONS_API_KEYS").length && req.modelRef !== "cfai:@cf/black-forest-labs/flux-1-schnell") {
    return bridgePost("/api/image", req);
  }

  let preferred = null;
  let preferredProvider = "";
  if (typeof req.modelRef === "string" && req.modelRef) {
    const i = req.modelRef.indexOf(":");
    if (i <= 0) return json({ error: "bad modelRef" }, 400);
    preferredProvider = req.modelRef.slice(0, i);
    preferred = req.modelRef.slice(i + 1).slice(0, 120);
    if (!preferred) return json({ error: "bad modelRef" }, 400);
    // A selected image model is bound to its own provider. There is no silent
    // fallback to another provider or to a different model after a failure.
    if (preferredProvider !== "pollinations" && preferredProvider !== "cfai") {
      return json({ error: "image provider unavailable", provider: preferredProvider }, 502);
    }
  }

  if (preferredProvider === "cfai") {
    if (preferred !== "@cf/black-forest-labs/flux-1-schnell") return json({ error: "bad modelRef" }, 400);
    if (!env.AI || typeof env.AI.run !== "function") return json({ error: "image provider unavailable", provider: "cfai" }, 502);
    try {
      const res = await env.AI.run(preferred, { prompt: prompt });
      await track("cfai", res && res.image ? 200 : 0);
      if (res && res.image) return json({ image: "data:image/png;base64," + res.image, provider: "cfai", model: preferred });
    } catch (e) {
      await track("cfai", 0);
    }
    return json({ error: "image generation failed", tried: [preferred] }, 502);
  }

  // With no explicit modelRef, retain the automatic image chain. An explicit
  // Pollinations model is a one-model/one-provider request.
  const models = preferredProvider === "pollinations" ? [preferred] : AUTO_MODELS.slice();
  const keys = pool(env, "POLLINATIONS_API_KEYS");
  const tried = [];
  for (let k = 0; k < keys.length; k++) {
    const attempts = preferredProvider ? models.slice(0, 1) : models.slice(0, 3);
    for (let mi = 0; mi < attempts.length; mi++) {
      const model = attempts[mi];
      const r = await genImage(keys[k], model, prompt);
      await track("pollinations", r.status);
      if (r.ok) return json({ image: r.dataUrl, provider: "pollinations", model: model });
      tried.push(model + ":" + r.status);
      if (r.status === 401 || r.status === 403 || r.status === 429) break;
    }
  }
  if (preferredProvider) return json({ error: "image generation failed", tried: tried.slice(0, 12) }, 502);

  // Automatic mode only: the same FLUX model in Workers AI as a final fallback.
  if (env.AI && typeof env.AI.run === "function") {
    try {
      const res = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt: prompt });
      await track("cfai", res && res.image ? 200 : 0);
      if (res && res.image) return json({ image: "data:image/png;base64," + res.image, provider: "cfai", model: "@cf/black-forest-labs/flux-1-schnell" });
    } catch (e) {
      await track("cfai", 0);
    }
  }
  // Мост как запасной: собственные ключи не справились — пробуем ключи владельца.
  try { return await bridgePost("/api/image", req); } catch (e) { /* ниже — ошибка */ }
  return json({ error: "image generation failed", tried: tried.slice(0, 12) }, 502);
}
