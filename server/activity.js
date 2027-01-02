// Лента активности: компактная запись для D1 и синхронизации.
// Исходные события приходят от планировщика, инструментов и потокового провайдера.

export function clipRun(run) {
  if (!run || typeof run !== "object") return null;
  const text = (value, max) => String(value == null ? "" : value).slice(0, max);
  const number = (value) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
  const rows = (Array.isArray(run.rows) ? run.rows : []).slice(0, 20).map(function (r) {
    if (!r || typeof r !== "object") return null;
    const out = { kind: text(r.kind, 24) || "tool" };
    if (r.host) out.host = text(r.host, 120);
    if (r.url) out.url = text(r.url, 500);
    if (r.title) out.title = text(r.title, 160);
    if (r.planKind) out.planKind = text(r.planKind, 24);
    if (r.durMs) out.durMs = number(r.durMs);
    if (r.command) out.command = text(r.command, 2500);
    if (r.output) out.output = text(r.output, 1500);
    if (r.label) out.label = text(r.label, 120);
    if (Array.isArray(r.items)) out.items = r.items.slice(0, 8).map(function (x) { return text(x, 120); });
    if (Array.isArray(r.detail)) out.detail = r.detail.slice(0, 4).map(function (x) { return text(x, 400); });
    if (r.item && r.item.url) out.item = { title: text(r.item.title, 160), url: text(r.item.url, 500) };
    if (r.file && r.file.id) out.file = { id: text(r.file.id, 64), name: text(r.file.name || "file.txt", 120), size: number(r.file.size), path: text(r.file.path || "", 200) };
    if (Array.isArray(r.images)) out.images = r.images.slice(0, 8).map(function (x) {
      return { title: text(x && x.title, 120), url: text(x && x.url, 500), image: text(x && x.image, 700), thumb: text(x && x.thumb, 700) };
    }).filter(function (x) { return x.image || x.thumb; });
    if (Array.isArray(r.sources)) out.sources = r.sources.slice(0, 9).map(function (x) {
      return { title: text(x && x.title, 160), url: text(x && x.url, 500) };
    });
    return out;
  }).filter(Boolean);
  const out = {
    thoughtMs: number(run.thoughtMs),
    reasoning: text(run.reasoning, 6000),
    stages: (Array.isArray(run.stages) ? run.stages : []).slice(0, 8).map(function (x) { return text(x, 32); }),
    rows: rows,
  };
  if (run.durMs) out.durMs = number(run.durMs);
  if (run.ts) out.ts = number(run.ts);
  if (Array.isArray(run.plan) && run.plan.length) out.plan = run.plan.slice(0, 8).map(function (x) {
    return { label: text(x && x.label, 80), state: x && x.state === "done" ? "done" : (x && x.state === "active" ? "active" : "pending") };
  });
  if (!out.rows.length && !out.reasoning && !out.stages.length && !out.plan) return null;
  return out;
}

function hostOf(value) {
  try { return new URL(String(value || "")).hostname; } catch (e) { return ""; }
}

function rowFromEvent(obj) {
  const item = obj.item && typeof obj.item === "object" ? obj.item : {};
  const row = { kind: String(obj.kind || "tool").slice(0, 24) || "tool" };
  const put = (key, value) => { if (value != null && value !== "") row[key] = value; };
  put("label", obj.label);
  put("durMs", obj.durMs);
  put("planKind", obj.planKind);
  put("command", obj.command);
  put("output", obj.output);
  put("detail", obj.detail);
  put("sources", obj.sources);
  put("items", obj.items);
  put("file", obj.file);
  put("images", obj.images);
  if (obj.kind === "fetch" || item.url) {
    const url = obj.url || item.url || "";
    put("url", url);
    put("host", obj.host || hostOf(url));
    put("title", obj.title || item.title || "");
    if (item.url) row.item = { title: item.title || "", url: item.url };
  }
  return row;
}

// record() одновременно пишет событие в клиентский поток и собирает его для сохранения.
export function createActivityRecorder(emit) {
  const started = Date.now();
  const rows = new Map();
  const stages = [];
  let reasoning = "";
  let plan = null;
  let sequence = 0;

  function record(obj) {
    if (!obj || typeof obj !== "object") return true;
    if (obj.type === "stage" && obj.stage) {
      const stage = String(obj.stage).slice(0, 32);
      if (stages[stages.length - 1] !== stage) stages.push(stage);
    } else if (obj.type === "reasoning" && obj.text) {
      reasoning = (reasoning + String(obj.text)).slice(-6000);
    } else if (obj.type === "activity") {
      const kind = String(obj.kind || "tool");
      if (kind === "plan") {
        plan = Array.isArray(obj.items) ? obj.items.slice(0, 8) : plan;
      } else if (kind === "search" && obj.status === "done" && obj.planKind === "none") {
        rows.delete("search");
      } else {
        const item = obj.item && typeof obj.item === "object" ? obj.item : {};
        const key = kind === "fetch"
          ? "fetch:" + String(item.url || item.title || obj.id || (++sequence))
          : String(obj.id || kind + ":" + (++sequence));
        rows.set(key, Object.assign({}, rows.get(key) || {}, rowFromEvent(obj)));
      }
    }
    return typeof emit === "function" ? emit(obj) : true;
  }

  function run() {
    return clipRun({
      thoughtMs: Date.now() - started,
      reasoning: reasoning,
      stages: stages.slice(-8),
      rows: Array.from(rows.values()).slice(0, 20),
      plan: plan,
    });
  }

  return { record: record, run: run };
}
