// GET /api/limits — лимиты провайдеров и серверный учёт запросов (без ключей и текстов).
import { withUserKeys } from "./keys.js";
import { json, preflight } from "../../server/http.js";
import { pool, KEY_ENV } from "../../server/providers.js";
import { getProviderStatus } from "../../server/usage.js";
import { vaultCounts } from "../../server/vault.js";

export const onRequestOptions = preflight;

export async function onRequestGet(context) {
  try {
    const env = Object.assign({}, await withUserKeys(context.env));
    const counts = await vaultCounts();
    // для расчёта лимита нужно только количество ключей владельца
    Object.keys(KEY_ENV).forEach(function (k) {
      if (counts[k]) env[KEY_ENV[k]] = pool(env, KEY_ENV[k]).concat(Array(counts[k]).fill("vault")).join(",");
    });
    return json(await getProviderStatus(env));
  } catch (e) {
    return json({ ok: false, error: "limits_unavailable" }, 503);
  }
}
