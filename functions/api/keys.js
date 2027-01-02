// Ключи пользователей, добавленные в общий пул. В D1 лежат только зашифрованными
// (AES-GCM, секрет KEY_SECRET). Наружу ключи никогда не отдаются.
import { json, preflight } from "../../server/http.js";

const NAMES = { groq: "GROQ_API_KEYS", google: "GOOGLE_API_KEYS", openrouter: "OPENROUTER_API_KEYS", arena: "ARENA_API_KEYS", github: "GITHUB_MODELS_KEYS", sambanova: "SAMBANOVA_API_KEYS", xkiro: "XKIRO_API_KEYS", zenmux: "ZENMUX_API_KEYS", dahl: "DAHL_API_KEYS", zai: "ZAI_API_KEYS", routeway: "ROUTEWAY_API_KEYS", sharellm: "SHARELLM_API_KEYS" };
const CHECK = {
  groq: "https://api.groq.com/openai/v1/models",
  google: "https://generativelanguage.googleapis.com/v1beta/models",
  openrouter: "https://openrouter.ai/api/v1/key",
  arena: "https://api.arena.ai/v1/models",
  github: "https://models.github.ai/v1/models",
  sambanova: "https://api.sambanova.ai/v1/models",
  xkiro: "https://api.xkiro.com/v1/models",
  zenmux: "https://zenmux.ai/api/v1/models",
  dahl: "https://inference.dahl.global/v1/models",
  zai: "https://api.z.ai/api/paas/v4/models",
  routeway: "https://api.routeway.ai/v1/models",
  sharellm: "https://sharellm.net/v1/models",
};
const enc = new TextEncoder();
const b64 = (u) => btoa(String.fromCharCode(...u));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const sha = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const aes = async (env) => crypto.subtle.importKey("raw", await sha(env.KEY_SECRET), "AES-GCM", false, ["encrypt", "decrypt"]);
const table = (env) => env.DB.prepare("CREATE TABLE IF NOT EXISTS yama_keys (id TEXT PRIMARY KEY, provider TEXT NOT NULL, data TEXT NOT NULL)").run();

// env + ключи пользователей. Любой сбой = работаем только на ключах владельца.
export async function withUserKeys(env) {
  env = env || {};
  if (!env.DB || !env.KEY_SECRET) return env;
  try {
    await table(env);
    const rows = (await env.DB.prepare("SELECT provider, data FROM yama_keys").all()).results || [];
    const out = Object.assign({}, env); // DB и AI остаются теми же объектами
    const key = await aes(env);
    for (const r of rows) {
      const name = NAMES[r.provider];
      if (!name) continue;
      try {
        const [iv, data] = r.data.split(".");
        const plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(data)));
        const list = String(out[name] || "").split(",").map((s) => s.trim()).filter(Boolean);
        if (!list.includes(plain)) out[name] = list.concat(plain).join(",");
      } catch (e) { /* повреждённая запись или сменился секрет */ }
    }
    return out;
  } catch (e) { return env; }
}

// POST — добавить ключ, DELETE — забрать свой (нужно знать сам ключ).
async function handle(context, remove) {
  const env = context.env || {};
  if (!env.DB || !env.KEY_SECRET) return json({ error: "not_configured" }, 503);
  let body;
  try { body = await context.request.json(); } catch (e) { return json({ error: "bad_request" }, 400); }
  const provider = String((body && body.provider) || "");
  const value = String((body && body.key) || "").trim();
  if (!Object.hasOwn(NAMES, provider) || !/^[A-Za-z0-9._\-]{16,300}$/.test(value)) return json({ error: "bad_key" }, 400);
  try {
    await table(env);
    const id = b64(await sha(provider + ":" + value));
    if (remove) {
      await env.DB.prepare("DELETE FROM yama_keys WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
    const headers = provider === "google" ? { "x-goog-api-key": value } : { Authorization: "Bearer " + value };
    const check = await fetch(CHECK[provider], { headers, signal: AbortSignal.timeout(15000) });
    if (!check.ok) return json({ error: "bad_key" }, 400);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aes(env), enc.encode(value)));
    await env.DB.prepare("INSERT OR REPLACE INTO yama_keys (id, provider, data) VALUES (?, ?, ?)").bind(id, provider, b64(iv) + "." + b64(data)).run();
    return json({ ok: true });
  } catch (e) { return json({ error: "failed" }, 502); }
}
export const onRequestPost = (c) => handle(c, false);
export const onRequestDelete = (c) => handle(c, true);
export const onRequestOptions = preflight;
