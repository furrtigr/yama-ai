// Aggregate provider limits and server-side usage counters.
// No provider credentials, prompts, or chat history are returned.
import { withUserKeys } from "./keys.js";
import { getProviderStatus } from "./usage.js";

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
    return json(data);
  } catch (e) {
    return json({ ok: false, error: "limits_unavailable" }, 503);
  }
}
