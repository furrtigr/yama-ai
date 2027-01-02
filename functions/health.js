// GET /health — лёгкая точка прогрева соединения (клиент пингует её на старте
// и зеркало пробует адреса именно по ней). Без БД и ключей: только ответ «жив».
import { json, preflight } from "../server/http.js";

export const onRequestOptions = preflight;

export function onRequestGet() {
  return json({ ok: true, service: "yama-pages" });
}
