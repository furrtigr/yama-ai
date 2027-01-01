// Временный мост к резервному деплою v1.6.4 (2f457a31), где ещё живут
// ключи владельца. Используется только пока собственные пулы пусты:
// как только ключи добавляются через приложение (D1, общий пул),
// мост перестаёт использоваться и остаётся неактивным.
// Значения ключей здесь нет — только адрес резервного деплоя.
const BRIDGE = "https://2f457a31.yama-ai.pages.dev";

export async function bridgePools() {
  try {
    const r = await fetch(BRIDGE + "/api/chat", { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) return null;
    const d = await r.json();
    return d && d.pools ? d.pools : null;
  } catch (e) {
    return null;
  }
}

// Проксирует POST-запрос как есть и возвращает ответ резервного деплоя.
export async function bridgePost(path, body) {
  const r = await fetch(BRIDGE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  return new Response(text, {
    status: r.status,
    headers: { "Content-Type": r.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" },
  });
}
