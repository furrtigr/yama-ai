// Хранилище ключей владельца.
//
// Ключи провайдеров лежат секретами в деплое 2f457a31 (и в более ранних копиях).
// Cloudflare не отдаёт значения секретов наружу, поэтому этот деплой работает только
// как шлюз к провайдерам: промпт, поиск, выбор модели и учёт живут в текущей версии.
// НЕ УДАЛЯТЬ эти деплои, пока ключи не добавлены в текущий проект.
const VAULTS = [
  "https://2f457a31.yama-ai.pages.dev",
  "https://b9b43e3f.yama-ai.pages.dev",
  "https://1b79dff3.yama-ai.pages.dev",
];
const HEAD = { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" };
export const VAULT_IMAGE_LIMIT = 800000; // шлюз обрезает более длинные data URL

let countsCache = null;
let countsPromise = null;

function fetchCounts() {
  // Копии шлюза отвечают параллельно: первый успешный ответ побеждает (раньше — последовательно,
  // до 6 с × 3 копии на холодном изоляте: вкладка лимитов висела в «Обновляем…»).
  const tries = VAULTS.map(async function (base) {
    const r = await fetch(base + "/api/chat", { headers: HEAD, signal: AbortSignal.timeout(2500) });
    const d = r.ok ? await r.json() : null;
    if (d && d.pools) return d.pools;
    throw new Error("no pools");
  });
  return Promise.any(tries).catch(function () { return null; });
}

export async function vaultCounts() {
  const now = Date.now();
  if (countsCache && now - countsCache.at < 600000) return countsCache.pools;
  if (!countsPromise) {
    countsPromise = fetchCounts()
      .then(function (pools) { if (pools) countsCache = { pools: pools, at: Date.now() }; })
      .catch(function () { /* кэш не трогаем */ })
      .finally(function () { countsPromise = null; });
  }
  // Протухший кэш отдаём сразу и обновляем в фоне: лимиты не ждут шлюз.
  if (countsCache) return countsCache.pools;
  await countsPromise;
  return countsCache ? countsCache.pools : {};
}

// Возвращает { data } при успехе или { status } при отказе. Следующую копию пробуем,
// только если сама копия недоступна: 502 = провайдеры отказали, ключи у копий одни.
async function post(path, body, timeout) {
  for (const base of VAULTS) {
    try {
      const r = await fetch(base + path, { method: "POST", headers: HEAD, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
      const d = await r.json().catch(function () { return null; });
      if (r.ok && d) return { data: d };
      if (d && d.error) return { status: r.status, tried: d.tried };
    } catch (e) {
      if (e && e.name === "TimeoutError") return { status: 0 };
    }
  }
  return { status: 0 };
}

// Триггеры встроенного поиска шлюза: он не должен искать сам, это делает search.js.
// Шлюз не ищет, если в последнем сообщении есть блок ``` — этим и пользуемся.
function fenced(messages, context) {
  const out = messages.map(function (m) { return Object.assign({}, m); });
  const last = out[out.length - 1];
  const block = "\n\n```\n" + (context ? context.replace(/```/g, "'''") : "Служебная отметка приложения, не упоминай её.") + "\n```";
  last.content = String(last.content || "").slice(0, 32000 - block.length) + block;
  return out;
}

export async function vaultChat(task, modelRef, timeout) {
  const body = {
    system: task.system,
    temperature: task.temperature,
    messages: fenced(task.messages, task.context),
  };
  if (task.effort) body.effort = task.effort;
  if (modelRef) body.modelRef = modelRef;
  const r = await post("/api/chat", body, timeout || 90000);
  return r.data && r.data.reply ? r.data : null;
}

export async function vaultImage(body) {
  const r = await post("/api/image", body, 85000);
  return r.data && r.data.image ? r.data : null;
}
