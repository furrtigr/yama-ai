export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Yama-Sync",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};
export function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ "Content-Type": "application/json" }, CORS) });
}
export function preflight() { return new Response(null, { status: 204, headers: CORS }); }
