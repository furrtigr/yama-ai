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
import { json, preflight } from "../../server/http.js";
import { UA, pool } from "../../server/providers.js";
import { vaultCounts, vaultImage } from "../../server/vault.js";
import { recordUsage } from "../../server/usage.js";

const AUTO_MODELS = [
  "black-forest-labs/flux.1-schnell",
  "flux",
  "black-forest-labs/flux.2-klein-4b",
  "microsoft/mai-image-2.7-flash",
];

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

export const onRequestOptions = preflight;

export async function onRequestGet(context) {
  const env = await withUserKeys(context.env);
  const counts = await vaultCounts();
  return json({ ok: true, pools: { pollinations: pool(env, "POLLINATIONS_API_KEYS").length + (counts.pollinations || 0) }, models: AUTO_MODELS });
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
  // Ключи владельца: рисует шлюз, но выбранная модель не подменяется другой.
  const d = await vaultImage(preferred ? { prompt: prompt, modelRef: "pollinations:" + preferred } : { prompt: prompt });
  if (d) {
    await track(d.provider, 200);
    if (!preferred || d.model === preferred) return json({ image: d.image, provider: d.provider, model: d.model });
    tried.push("pollinations:" + preferred + ":unavailable");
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
  return json({ error: "image generation failed", tried: tried.slice(0, 12) }, 502);
}
