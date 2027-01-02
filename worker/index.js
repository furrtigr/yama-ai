// Yama Ai — запасной адрес API (Cloudflare Worker, *.workers.dev).
// Те же Pages Functions, но на другом домене: если pages.dev недоступен из сети
// пользователя (DNS/блокировки), зеркало на GitHub Pages ходит сюда (см. js/api.js).
// Деплой: npx wrangler deploy --config worker/wrangler.toml
import { CORS } from "../server/http.js";
import { onRequestGet as chatGet, onRequestPost as chatPost, onRequestOptions as chatOpt } from "../functions/api/chat.js";
import { onRequestGet as imageGet, onRequestPost as imagePost, onRequestOptions as imageOpt } from "../functions/api/image.js";
import { onRequestGet as limitsGet, onRequestOptions as limitsOpt } from "../functions/api/limits.js";
import { onRequestPost as keysPost, onRequestDelete as keysDelete, onRequestOptions as keysOpt } from "../functions/api/keys.js";
import { onRequestGet as syncGet, onRequestPost as syncPost, onRequestDelete as syncDelete, onRequestOptions as syncOpt } from "../functions/api/sync.js";
import { onRequestPost as pushPost, onRequestOptions as pushOpt } from "../functions/api/sync/push.js";
import { onRequestGet as transcribeGet, onRequestPost as transcribePost, onRequestOptions as transcribeOpt } from "../functions/api/transcribe.js";
import { onRequestGet as ttsGet, onRequestPost as ttsPost, onRequestOptions as ttsOpt } from "../functions/api/tts.js";
import { onRequestGet as fileGet, onRequestPost as filePost, onRequestOptions as fileOpt } from "../functions/api/file.js";
import { onRequestGet as memoryGet, onRequestPost as memoryPost, onRequestOptions as memoryOpt } from "../functions/api/memory.js";

const ROUTES = {
  "GET /api/chat": chatGet,
  "POST /api/chat": chatPost,
  "OPTIONS /api/chat": chatOpt,
  "GET /api/image": imageGet,
  "POST /api/image": imagePost,
  "OPTIONS /api/image": imageOpt,
  "GET /api/limits": limitsGet,
  "OPTIONS /api/limits": limitsOpt,
  "GET /api/memory": memoryGet,
  "POST /api/memory": memoryPost,
  "OPTIONS /api/memory": memoryOpt,
  "POST /api/keys": keysPost,
  "DELETE /api/keys": keysDelete,
  "OPTIONS /api/keys": keysOpt,
  "GET /api/sync": syncGet,
  "POST /api/sync": syncPost,
  "DELETE /api/sync": syncDelete,
  "OPTIONS /api/sync": syncOpt,
  "POST /api/sync/push": pushPost,
  "OPTIONS /api/sync/push": pushOpt,
  "GET /api/transcribe": transcribeGet,
  "POST /api/transcribe": transcribePost,
  "OPTIONS /api/transcribe": transcribeOpt,
  "GET /api/tts": ttsGet,
  "POST /api/tts": ttsPost,
  "OPTIONS /api/tts": ttsOpt,
  "GET /api/file": fileGet,
  "POST /api/file": filePost,
  "OPTIONS /api/file": fileOpt,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "yama-api-fallback" }), {
        headers: Object.assign({ "Content-Type": "application/json" }, CORS),
      });
    }
    const handler = ROUTES[request.method + " " + url.pathname];
    if (!handler) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      return new Response(JSON.stringify({ error: "not found" }), {
        status: 404,
        headers: Object.assign({ "Content-Type": "application/json" }, CORS),
      });
    }
    const context = {
      request: request,
      env: env,
      params: {},
      waitUntil: function (p) { if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p); },
      next: async function () { return new Response("not found", { status: 404 }); },
    };
    return handler(context);
  },
};
