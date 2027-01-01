// GET /api/file?id=… — скачивание файла-артефакта, созданного инструментом create_file Агента.
import { json } from "../../server/http.js";

export async function onRequestGet(context) {
  try {
    const id = String(new URL(context.request.url).searchParams.get("id") || "");
    if (!/^[a-f0-9-]{8,64}$/i.test(id)) return json({ error: "bad id" }, 400);
    const row = await context.env.DB.prepare("SELECT name, mime, content FROM yama_files WHERE id = ?").bind(id).first();
    if (!row) return json({ error: "not found" }, 404);
    return new Response(row.content, {
      headers: {
        "Content-Type": row.mime || "text/plain;charset=utf-8",
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(row.name || "file.txt"),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (e) {
    return json({ error: "file unavailable" }, 503);
  }
}
