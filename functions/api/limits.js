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
    const data = await getProviderStatus(await withUserKeys(context.env));
    // Мост: собственные пулы пусты — провайдеры доступны через резервный деплой.
    const anyOwn = data.providers && Object.keys(data.providers).some(function (k) {
      return k !== "cfai" && data.providers[k] && data.providers[k].available;
    });
    if (!anyOwn) {
      const bridged = await bridgePools();
      if (bridged && data.providers) {
        Object.keys(bridged).forEach(function (k) {
          if (data.providers[k] && bridged[k] > 0) data.providers[k].available = true;
        });
        data.bridged = true;
      }
    }
    return json(data);
  } catch (e) {
    return json({ ok: false, error: "limits_unavailable" }, 503);
  }
}
