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
  const env = context.env || {};
  return json({
    ok: true,
    pools: { pollinations: pool(env, "POLLINATIONS_API_KEYS").length },
    models: AUTO_MODELS,
  });
}

export async function onRequestPost(context) {
  const env = context.env || {};
  let req;
  try {
    req = await context.request.json();
  } catch (e) {
    return json({ error: "bad json" }, 400);
  }
  const prompt = String(req.prompt || "").trim().slice(0, 600);
  if (!prompt) return json({ error: "no prompt" }, 400);

  let preferred = null;
  if (typeof req.modelRef === "string") {
    const i = req.modelRef.indexOf(":");
    if (i > 0) preferred = req.modelRef.slice(i + 1).slice(0, 120);
  }
  const models = preferred
    ? [preferred].concat(AUTO_MODELS.filter(function (m) { return m !== preferred; }))
    : AUTO_MODELS.slice();
  // Workers AI FLUX: если выбрана cfai-модель — пробуем её первой (нейроны аккаунта),
  // при неудаче откатываемся на Pollinations-цепочку ниже.
  if (preferred && preferred.indexOf("@cf/") === 0 && context.env && context.env.AI && typeof context.env.AI.run === "function") {
    try {
      const res = await context.env.AI.run(preferred, { prompt: prompt });
      if (res && res.image) {
        return json({ image: "data:image/png;base64," + res.image, provider: "cfai", model: preferred });
      }
    } catch (e) { /* дальше Pollinations */ }
  }

  const keys = pool(env, "POLLINATIONS_API_KEYS");
  const tried = [];
  for (let k = 0; k < keys.length; k++) {
    const attempts = models.slice(0, 3);
    for (let mi = 0; mi < attempts.length; mi++) {
      const model = attempts[mi];
      const r = await genImage(keys[k], model, prompt);
      if (r.ok) return json({ image: r.dataUrl, provider: "pollinations", model: model });
      tried.push(model + ":" + r.status);
      // 401/403/429 — умирает ключ, не модель: следующий ключ пула.
      // 404/5xx — пробуем следующую модель тем же ключом.
      if (r.status === 401 || r.status === 403 || r.status === 429) break;
    }
  }
  // Та же FLUX у Workers AI: Pollinations-пул исчерпан — пробуем нейроны аккаунта.
  if (preferred !== "@cf/black-forest-labs/flux-1-schnell" && context.env && context.env.AI && typeof context.env.AI.run === "function") {
    try {
      const res = await context.env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt: prompt });
      if (res && res.image) {
        return json({ image: "data:image/png;base64," + res.image, provider: "cfai", model: "@cf/black-forest-labs/flux-1-schnell" });
      }
    } catch (e) { /* дальше честный 502 */ }
  }
  return json({ error: "image generation failed", tried: tried.slice(0, 12) }, 502);
}
