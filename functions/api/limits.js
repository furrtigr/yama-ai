// Aggregate provider limits and server-side usage counters.
// No provider credentials, prompts, or chat history are returned.
import { withUserKeys } from "./keys.js";
import { getProviderStatus } from "./usage.js";
import { bridgePools } from "./bridge.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json" }, CORS)
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  try {
    const env = await withUserKeys(context.env);
    // Мост: суммируем счётчики резервного деплоя с собственными (D1).
    // Для расчёта лимитов достаточно количества ключей — значения не нужны.
    const bridged = await bridgePools();
    let effEnv = env;
    if (bridged) {
      const names = { groq: "GROQ_API_KEYS", google: "GOOGLE_API_KEYS", openrouter: "OPENROUTER_API_KEYS", pollinations: "POLLINATIONS_API_KEYS", arena: "ARENA_API_KEYS" };
      effEnv = Object.assign({}, env);
      Object.keys(names).forEach(function (k) {
        const own = String(effEnv[names[k]] || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean).length;
        const total = own + (bridged[k] || 0);
        if (total > own) effEnv[names[k]] = Array(total).fill("bridged").join(",");
      });
    }
    const data = await getProviderStatus(effEnv);
    if (bridged) data.bridged = true;
    return json(data);
  } catch (e) {
    return json({ ok: false, error: "limits_unavailable" }, 503);
  }
}
