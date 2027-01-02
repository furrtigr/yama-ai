import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { CORS, preflight } from "../server/http.js";
import { ensureChatRow, listFacts, addFacts, parseMemoryCommand, listFactsFull, deleteFacts } from "../server/memory.js";
import { getProviderStatus, usageRatio, arenaAutoCap, arenaAutoCapped, ARENA_AUTO_CAP_DEFAULT, markProviderAuthDown, isProviderDown, providerDownSec, clearProviderDown } from "../server/usage.js";
import { agentOrder } from "../server/agent.js";
import { askDirect, isBadReply } from "../server/providers.js";
import { onRequestGet, onRequestPost, clientRole } from "../functions/api/sync.js";
import { createActivityRecorder } from "../server/activity.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const hash = (text) => createHash("sha256").update(text).digest("hex");

function memoryDb(row) {
  return {
    prepare(sql) {
      return {
        run: async () => ({}),
        bind() {
          return {
            first: async () => sql.startsWith("SELECT * FROM yama_chats") ? row : null,
            all: async () => ({ results: [] }),
          };
        },
      };
    },
  };
}

function factsDb(rows) {
  const inScope = (row, namespace, chat) =>
    (row.namespace_id === namespace && row.chat_id === null) || row.chat_id === chat;
  return {
    prepare(sql) {
      return {
        run: async () => ({}),
        bind(...args) {
          return {
            first: async () => {
              if (!sql.startsWith("SELECT id FROM yama_facts")) return null;
              const [textHash, namespace, chat] = args;
              return rows.find((row) => row.text_hash === textHash && inScope(row, namespace, chat)) || null;
            },
            all: async () => {
              if (!sql.startsWith("SELECT text FROM yama_facts")) return { results: [] };
              const [namespace, chat] = args;
              return { results: rows.filter((row) => inScope(row, namespace, chat)).map((row) => ({ text: row.text })) };
            },
            run: async () => {
              if (sql.startsWith("INSERT INTO yama_facts")) {
                const [id, namespace, chat, text, textHash, createdAt, updatedAt] = args;
                rows.push({ id, namespace_id: namespace, chat_id: chat, text, text_hash: textHash, created_at: createdAt, updated_at: updatedAt });
              }
              return {};
            },
          };
        },
      };
    },
  };
}

function usageDb(minuteCount, monthCount = 0) {
  return {
    prepare() {
      return {
        run: async () => ({}),
        bind() {
          return { first: async () => ({ minute_count: minuteCount, day_count: 0, rolling_day_count: 0, month_count: monthCount }) };
        },
      };
    },
  };
}

class FakeNode {
  constructor(tag, text = "") {
    this.tagName = tag;
    this.children = [];
    this.textContent = text;
    this.style = {};
    this.className = "";
  }
  appendChild(node) { this.children.push(node); return node; }
  set href(value) { this._href = value; }
  get href() { return this._href; }
}

function markdownDocument() {
  const document = {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => new FakeNode("#text", String(text)),
  };
  const context = { window: {}, document, navigator: {}, URL, console, setTimeout, clearTimeout };
  vm.createContext(context);
  vm.runInContext(read("js/markdown.js"), context);
  return context.window.YamaMarkdown;
}

function flatten(node, result = []) {
  result.push(node);
  for (const child of node.children || []) flatten(child, result);
  return result;
}

function syncDb() {
  const state = {
    chat: null,
    messages: [],
    tokenNamespace: "nsA",
  };
  const db = {
    state,
    prepare(sql) {
      return {
        run: async () => ({}),
        bind(...args) {
          return {
            first: async () => {
              if (sql.startsWith("SELECT namespace_id FROM yama_sync_tokens")) return { namespace_id: state.tokenNamespace };
              if (sql.startsWith("SELECT namespace_id FROM yama_chats")) return state.chat ? { namespace_id: state.chat.namespace_id } : null;
              if (sql.startsWith("SELECT data_json FROM yama_profiles")) return null;
              return null;
            },
            all: async () => {
              if (sql.startsWith("SELECT id, title, archived, updated_at FROM yama_chats")) {
                return { results: state.chat ? [state.chat] : [] };
              }
              if (sql.startsWith("SELECT role, content, meta_json FROM yama_messages")) return { results: state.messages };
              return { results: [] };
            },
            run: async () => {
              if (sql.startsWith("INSERT INTO yama_chats")) {
                const [id, namespace, title, archived, createdAt, updatedAt] = args;
                state.chat = { id, namespace_id: namespace, title, archived, created_at: createdAt, updated_at: updatedAt };
              }
              if (sql.startsWith("DELETE FROM yama_messages")) state.messages = [];
              if (sql.startsWith("INSERT INTO yama_messages")) {
                const [id, chatId, seq, role, content, metaJson, createdAt] = args;
                state.messages.push({ id, chat_id: chatId, seq, role, content, meta_json: metaJson, created_at: createdAt });
              }
              return {};
            },
          };
        },
      };
    },
  };
  return db;
}

function syncContext(db, body) {
  const token = "audit-sync-token-1234567890-abcdef";
  return {
    env: { DB: db },
    request: {
      headers: { get: (name) => name.toLowerCase() === "x-yama-sync" ? token : null },
      json: async () => body,
      url: "https://yama-ai.pages.dev/api/sync/push",
    },
  };
}

test("CORS allows the sync header", async () => {
  assert.match(CORS["Access-Control-Allow-Headers"], /X-Yama-Sync/i);
  const response = preflight();
  assert.equal(response.status, 204);
  assert.match(response.headers.get("access-control-allow-headers"), /X-Yama-Sync/i);
  assert.match(response.headers.get("access-control-allow-headers"), /Content-Type/i);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-methods"), /POST/);
});

test("deploy stamp changes only CACHE and the HTML marker", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yama-deploy-test-"));
  fs.copyFileSync(path.join(root, "sw.js"), path.join(temp, "sw.js"));
  fs.copyFileSync(path.join(root, "index.html"), path.join(temp, "index.html"));
  const workflow = read(".github/workflows/deploy.yml");
  const match = workflow.match(/      - name: Stamp[\s\S]*?run: \|\n([\s\S]*?)\n      - name: Deploy/);
  assert.ok(match, "stamp step not found");
  const script = match[1].replaceAll("${{ github.sha }}", "abc123def456789");
  execFileSync("bash", ["-euo", "pipefail", "-c", script], { cwd: temp, stdio: "pipe" });
  const sw = fs.readFileSync(path.join(temp, "sw.js"), "utf8");
  const html = fs.readFileSync(path.join(temp, "index.html"), "utf8");
  assert.match(sw, /const CACHE_PREFIX = "yama-pwa-";/);
  assert.match(sw, /const CACHE = "yama-pwa-abc123def456";/);
  assert.doesNotMatch(sw, /const CACHE_PREFIX = "yama-pwa-abc123def456"/);
  assert.match(html, /var YAMA_BUILD_SW = "yama-pwa-abc123def456"/);
  fs.rmSync(temp, { recursive: true, force: true });
});

test("service worker deletes old Yama caches but keeps the current and other apps", async () => {
  const listeners = {};
  const deleted = [];
  const context = {
    self: {
      location: { origin: "https://yama-ai.pages.dev" },
      addEventListener: (name, fn) => { listeners[name] = fn; },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      keys: async () => ["yama-pwa-v140", "yama-pwa-v141", "another-app-cache"],
      delete: async (key) => { deleted.push(key); return true; },
      open: async () => ({}),
    },
    URL, Request, fetch: async () => new Response(""), console,
  };
  vm.createContext(context);
  vm.runInContext(read("sw.js"), context);
  assert.equal(typeof listeners.activate, "function");
  let pending;
  listeners.activate({ waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.ok(deleted.includes("yama-pwa-v141"));
  assert.ok(!deleted.includes("yama-pwa-v142"));
  assert.ok(!deleted.includes("another-app-cache"));
});

test("PWA shell has a mobile viewport, manifest and existing local assets", () => {
  const html = read("index.html");
  assert.match(html, /name="viewport"[^>]*width=device-width/i);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.ok(manifest.name && manifest.icons.length >= 2);
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, icon.src)));
  const sw = read("sw.js");
  const assets = sw.match(/const ASSETS = \[([\s\S]*?)\];/)[1]
    .split("\n").map((line) => line.match(/"(\.\/[^"]*)"/)?.[1]).filter(Boolean);
  assert.ok(assets.length >= 10);
  for (const asset of assets) {
    const clean = asset.split("?")[0];
    assert.ok(fs.existsSync(path.join(root, clean)), `missing PWA asset: ${asset}`);
  }
});

test("code skill guide is initialized before the deterministic guard", () => {
  const source = read("functions/api/chat.js");
  const assignment = source.indexOf("codeSkill = codeGuide");
  const guard = source.indexOf("if (codeSkill && !hasImages)");
  assert.ok(assignment >= 0 && guard >= 0 && assignment < guard);
  assert.equal(source.indexOf("codeSkill = codeGuide", assignment + 1), -1);
});

test("chat namespace is enforced without silent legacy claiming", async () => {
  const namespaced = { id: "chat", namespace_id: "nsA" };
  const db = memoryDb(namespaced);
  assert.equal((await ensureChatRow({ DB: db }, "chat", null, "")).foreign, true);
  assert.equal((await ensureChatRow({ DB: db }, "chat", "nsB", "")).foreign, true);
  assert.equal((await ensureChatRow({ DB: db }, "chat", "nsA", "")).foreign, false);

  const legacy = { id: "chat", namespace_id: null };
  const legacyDb = memoryDb(legacy);
  assert.equal((await ensureChatRow({ DB: legacyDb }, "chat", null, "")).foreign, false);
  assert.equal((await ensureChatRow({ DB: legacyDb }, "chat", "nsA", "")).foreign, true);
});

test("facts are limited to global facts and the current chat", async () => {
  const rows = [
    { id: "global", namespace_id: "nsA", chat_id: null, text: "Глобальный факт", text_hash: "global" },
    { id: "one", namespace_id: "nsA", chat_id: "chat1", text: "Факт первого чата", text_hash: "one" },
    { id: "two", namespace_id: "nsA", chat_id: "chat2", text: "Факт второго чата", text_hash: "two" },
  ];
  const db = factsDb(rows);
  const env = { DB: db };
  const current = await listFacts(env, "nsA", "chat1", 40);
  assert.ok(current.includes("Глобальный факт"));
  assert.ok(current.includes("Факт первого чата"));
  assert.ok(!current.includes("Факт второго чата"));

  rows.length = 0;
  const fact = "Пользователь любит чай";
  assert.equal(await addFacts(env, "nsA", "chat1", [fact]), 1);
  assert.equal(await addFacts(env, "nsA", "chat2", [fact]), 1);
  assert.equal(await addFacts(env, "nsA", "chat1", [fact]), 0);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].text_hash, hash(fact.toLowerCase()));
});

test("bytez provider is fully disabled", async () => {
  const status = await getProviderStatus({});
  assert.ok(!("bytez" in status.providers));
  assert.ok(!("mistral" in status.providers));
  const order = await agentOrder({}, 2, { hasImages: false }, {});
  assert.ok(!order.includes("bytez"));
  assert.ok(!order.includes("mistral"));
});

test("provider availability and Arena account-wide ratio are consistent", async () => {
  const status = await getProviderStatus({ GITHUB_MODELS_KEYS: "configured", XKIRO_API_KEYS: "configured", ZENMUX_API_KEYS: "configured", DAHL_API_KEYS: "configured", ZAI_API_KEYS: "configured", ROUTEWAY_API_KEYS: "configured", SHARELLM_API_KEYS: "configured" });
  assert.equal(status.providers.github.available, true);
  assert.equal(status.providers.xkiro.available, true);
  assert.equal(status.providers.zenmux.available, true);
  assert.equal(status.providers.dahl.available, true);
  assert.equal(status.providers.zai.available, true);
  assert.equal(status.providers.routeway.available, true);
  assert.equal(status.providers.sharellm.available, true);
  const ratio = await usageRatio({ DB: usageDb(4800) }, "arena", 4);
  assert.equal(ratio, 1);
});

test("Arena auto cap gates the automatic route but not the default accounting", async () => {
  assert.equal(arenaAutoCap({}), ARENA_AUTO_CAP_DEFAULT);
  assert.equal(arenaAutoCap({ ARENA_AUTO_CAP_MONTH: "10" }), 10);
  assert.equal(arenaAutoCap({ ARENA_AUTO_CAP_MONTH: "0" }), ARENA_AUTO_CAP_DEFAULT);
  assert.equal(arenaAutoCap({ ARENA_AUTO_CAP_MONTH: "junk" }), ARENA_AUTO_CAP_DEFAULT);

  const below = { DB: usageDb(0, 5), ARENA_AUTO_CAP_MONTH: "10" };
  assert.equal(await arenaAutoCapped(below), false);
  assert.equal(await usageRatio(below, "arena", 1), 0);
  const openOrder = await agentOrder(below, 2, { hasImages: false }, {});
  assert.ok(openOrder.includes("arena"));

  const atCap = { DB: usageDb(0, 10), ARENA_AUTO_CAP_MONTH: "10" };
  assert.equal(await arenaAutoCapped(atCap), true);
  assert.equal(await usageRatio(atCap, "arena", 1), 1);
  const cappedOrder = await agentOrder(atCap, 2, { hasImages: false }, {});
  assert.ok(!cappedOrder.includes("arena"));
  const cappedHardOrder = await agentOrder(atCap, 3, { hasImages: false }, {});
  assert.ok(!cappedHardOrder.includes("arena"));

  const status = await getProviderStatus({ DB: usageDb(0, 10), ARENA_API_KEYS: "configured", ARENA_AUTO_CAP_MONTH: "10" });
  assert.equal(status.providers.arena.autoCapMonth, 10);
  assert.equal(status.providers.arena.autoUsedMonth, 10);
  assert.equal(status.providers.arena.autoCapReached, true);
});

test("live limit discovery ignores vault placeholder keys", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error("offline"); };
  try {
    const status = await getProviderStatus({ GROQ_API_KEYS: "vault", OPENROUTER_API_KEYS: "vault" });
    assert.equal(status.providers.groq.available, true);
    assert.ok(!calls.some((u) => u.includes("api.groq.com") || u.includes("openrouter.ai")), "discovery must not call providers with placeholder keys");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("single-connection cooldown is honored and Gemini thoughts are filtered", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("{}", { status: 429 }); };
    const env = { GROQ_API_KEYS: "cooldown-test-key-1234" };
    const task = { system: "", messages: [{ role: "user", content: "test" }], temperature: 0, hasImages: false };
    await askDirect(env, null, [], "groq", "model", task);
    await askDirect(env, null, [], "groq", "model", task);
    assert.equal(calls, 1);

    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [
        { text: "PRIVATE_REASONING", thought: true },
        { text: "VISIBLE_ANSWER", thought: false },
      ] } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    const result = await askDirect({ GOOGLE_API_KEYS: "gemini-test-key-5678" }, null, [], "google", "gemini-test", task);
    assert.equal(result.reply, "VISIBLE_ANSWER");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Markdown renders image syntax as img and ordinary links as a", () => {
  const markdown = markdownDocument();
  const imageRoot = markdown.render("![диаграмма](https://example.com/a.png)", {});
  const imageNodes = flatten(imageRoot).filter((node) => node.tagName === "img");
  assert.equal(imageNodes.length, 1);
  assert.equal(imageNodes[0].src, "https://example.com/a.png");
  assert.equal(imageNodes[0].alt, "диаграмма");
  assert.equal(flatten(imageRoot).some((node) => node.tagName === "a"), false);

  const linkRoot = markdown.render("[сайт](https://example.com)", {});
  assert.equal(flatten(linkRoot).filter((node) => node.tagName === "a").length, 1);
  assert.equal(flatten(linkRoot).some((node) => node.tagName === "img"), false);
});

test("activity recorder keeps stages, reasoning and completed tool details", () => {
  const emitted = [];
  const recorder = createActivityRecorder((event) => { emitted.push(event); return true; });
  recorder.record({ type: "stage", stage: "searching" });
  recorder.record({ type: "activity", id: "tool:1", kind: "tool", status: "running", label: "Running" });
  recorder.record({ type: "reasoning", text: "private reasoning" });
  recorder.record({ type: "activity", id: "tool:1", kind: "tool", status: "done", label: "Done", output: "result", command: "test" });
  recorder.record({ type: "activity", id: "plan", kind: "plan", items: [{ label: "Step", state: "done" }] });
  const run = recorder.run();
  assert.equal(run.reasoning, "private reasoning");
  assert.deepEqual(run.stages, ["searching"]);
  assert.equal(run.rows.length, 1);
  assert.equal(run.rows[0].label, "Done");
  assert.equal(run.rows[0].output, "result");
  assert.equal(run.plan[0].state, "done");
  assert.equal(emitted.length, 5);
});

test("api base falls back to workers.dev when the primary host is unreachable", async () => {
  const src = read("js/api.js");
  assert.match(src, /yama-ai\.pages\.dev/);
  assert.match(src, /workers\.dev/);
  assert.match(src, /health/);
  const mk = (hostname, savedBase, reachable) => {
    const store = savedBase ? { yamaApiBase: savedBase } : {};
    const scope = { window: {}, location: { hostname }, localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = v; },
    }, AbortController, setTimeout };
    scope.fetch = (u) => Promise.resolve({ ok: reachable.includes(new URL(u, "https://x").origin) });
    vm.runInNewContext(src, scope);
    return { store, api: scope.window.YamaApi };
  };
  const bad = mk("furrtigr.github.io", "", ["https://yama-api.yamatayga.workers.dev"]);
  await new Promise((r) => setTimeout(r, 60));
  assert.match(bad.api.url("/api/limits"), /^https:\/\/yama-api\.yamatayga\.workers\.dev\/api\/limits$/);
  assert.equal(bad.store.yamaApiBase, "https://yama-api.yamatayga.workers.dev");
  const good = mk("furrtigr.github.io", "", ["https://yama-ai.pages.dev", "https://yama-api.yamatayga.workers.dev"]);
  await new Promise((r) => setTimeout(r, 60));
  assert.match(good.api.url("/api/limits"), /^https:\/\/yama-ai\.pages\.dev\/api\/limits$/);
  const own = mk("yama-ai.pages.dev", "", []);
  assert.equal(own.api.url("/api/limits"), "/api/limits");
});

test("worker fallback answers health and logs a search activity with sources", async () => {
  const worker = await import("../worker/index.js");
  const health = await worker.default.fetch(new Request("https://yama-api.yamatayga.workers.dev/health"));
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: "yama-api-fallback" });
  const responses = [];
  const recorder = createActivityRecorder((obj) => responses.push(obj));
  recorder.record({ type: "stage", stage: "planning_search" });
  recorder.record({ type: "activity", kind: "search", status: "running" });
  recorder.record({ type: "activity", kind: "search", status: "done", sources: [{ title: "S", url: "https://example.com" }] });
  assert.deepEqual(responses.map((r) => r.type + ":" + (r.stage || r.kind)), ["stage:planning_search", "activity:search", "activity:search"]);
  const run = recorder.run();
  const srow = run.rows.find((r) => r.kind === "search" && Array.isArray(r.sources) && r.sources.length);
  assert.ok(srow);
  assert.equal(srow.sources[0].url, "https://example.com");
});

test("offline queue note is appended once per queued message, duplicates only refresh the chip", async () => {
  const html = read("index.html");
  assert.match(html, /var dup = outbox\.some/);
  assert.match(html, /return !dup;/);
  assert.match(html, /if \(showNote\)\{[\s\S]{0,200}outbox\.note/);
  assert.match(html, /noteShown === true/);
  assert.match(html, /noteShown/);
});

test("stuck-shell rescue: hard update nukes SW+caches and alt-origin rescue when own origin is unreachable", async () => {
  const html = read("index.html");
  assert.match(html, /function hardUpdate\(/);
  assert.match(html, /function nukeSwAndCaches\(/);
  assert.match(html, /getElementById\("updNow"\)[\s\S]{0,300}hardUpdate\(\)/);
  assert.match(html, /yama-rescue-/);
  assert.match(html, /ownBuild>=YAMA_BUILD_NUM/);
  assert.match(html, /att >= 1\) hardUpdate\(\)/);
  const sw = read("sw.js");
  assert.match(sw, /c\.put\("\.\/index\.html", fresh\.clone\(\)\)/);
});

test("upfront connection: preconnect hints, /health warm ping on both addresses", async () => {
  const html = read("index.html");
  assert.match(html, /rel="preconnect" href="https:\/\/yama-ai\.pages\.dev"/);
  assert.match(html, /rel="preconnect" href="https:\/\/yama-api\.yamatayga\.workers\.dev"/);
  assert.match(html, /rel="dns-prefetch" href="https:\/\/yama-api\.yamatayga\.workers\.dev"/);
  const api = read("js/api.js");
  assert.match(api, /function warm\(\)/);
  assert.match(api, /\/health/);
  const health = await import("../functions/health.js");
  const res = health.onRequestGet();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, service: "yama-pages" });
});

test("update dialog shows skipped versions stack and offers update-now when a newer build exists", async () => {
  const html = read("index.html");
  assert.match(html, /function openUpdateAuto\(\)/);
  assert.match(html, /YAMA_UPDATES\.slice\(0, idx\)/);
  assert.match(html, /id="updNowInDialog"/);
  assert.match(html, /window\.__yamaHardUpdate = function\(\)/);
});

test("repository cleanup: unused assets and wrangler cache are gone", async () => {
  assert.equal(fs.existsSync(path.join(root, "assets/max-mark.png")), false);
  assert.equal(fs.existsSync(path.join(root, "assets/max-mark.svg")), false);
  assert.equal(fs.existsSync(path.join(root, ".wrangler/cache/pages.json")), false);
  const sw = read("sw.js");
  assert.doesNotMatch(sw, /max-mark/);
});

test("no white steps-card flash on send: run block appears immediately instead", async () => {
  const html = read("index.html");
  assert.doesNotMatch(html, /agentCard\.hidden = false/);
  assert.match(html, /ensureRunBlock\(\);\s*\n\s*var request =/);
  assert.match(html, /got\.offline\)\{[\s\S]{0,120}dropRunBlock\(\)/);
});

test("activity feed honesty: no pipeline stage lines, no fake thought label", async () => {
  const html = read("index.html");
  assert.doesNotMatch(html, /className = "thought-stage"/);
  assert.match(html, /understood: "stage\.understood"/);
  assert.match(html, /return k \? t\(k\) : "";/);
  assert.match(html, /thoughtLabelEl\.textContent = t\("act\.working"\)/);
  assert.match(html, /if \(!hasRealRun\(\) && runBlock\)\{[\s\S]{0,300}removeChild\(runBlock\)/);
  assert.match(html, /if \(!run \|\| \(!hasRows && !run\.reasoning && !hasPlan\)\) return null;/);
  assert.match(html, /if \(runLogRaw\.reasoning\) return thoughtDoneText\(runLogRaw\.thoughtMs\);/);
});

test("server: continuation rule prevents re-greeting template replies", async () => {
  const chat = read("functions/api/chat.js");
  assert.match(chat, /continuationRule/);
  assert.match(chat, /Не здоровайся заново/);
  assert.match(chat, /effectiveMessages\.length > 1/);
});

test("memory commands: remember/forgetAll parsed, mid-text mentions ignored", async () => {
  assert.deepEqual(parseMemoryCommand("Запомни: кошку зовут Марс"), { type: "remember", text: "кошку зовут Марс" });
  assert.deepEqual(parseMemoryCommand("запомни, что я живу в Гомеле"), { type: "remember", text: "что я живу в Гомеле" });
  assert.deepEqual(parseMemoryCommand("Remember: my cat is Mars"), { type: "remember", text: "my cat is Mars" });
  assert.equal(parseMemoryCommand("Забудь всё").type, "forgetAll");
  assert.equal(parseMemoryCommand("Очисти память, пожалуйста").type, "forgetAll");
  assert.equal(parseMemoryCommand("Я просил тебя запомнить это вчера"), null);
  assert.equal(parseMemoryCommand("Привет, как дела?"), null);
  assert.equal(parseMemoryCommand("Запомни:"), null);
});

test("memory panel backend: scoped listing and guarded deletion", async () => {
  const rows = [{ id: "fact-1", text: "Факт один", chat_id: null, updated_at: 5 }, { id: "fact-2", text: "Факт два", chat_id: "c1", updated_at: 9 }];
  /* Мок честный, как настоящий D1: bind() требует нормальный this.
     Регрессия bind.apply(null, …) на таком моке падает — как падало вживую. */
  const env = {
    DB: {
      prepare() {
        const stmt = {
          _b: null,
          bind(...a) { this._b = a; return this; },
          all: async () => ({ results: rows }),
          run: async function () { return { meta: { changes: this._b && this._b.length ? 1 : 0 } }; },
        };
        return stmt;
      },
    },
  };
  const facts = await listFactsFull(env, "ns1", "c1", 10);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts[1], { id: "fact-2", text: "Факт два", chatId: "c1", updatedAt: 9 });
  assert.equal(await deleteFacts({}, null, null, null), 0);
  assert.equal(await deleteFacts(env, "ns1", "c1", ["fact-1"]), 1);
  assert.equal(await deleteFacts(env, "ns1", "c1", ["bad id!"]), 0);
  const worker = read("worker/index.js");
  assert.match(worker, /"GET \/api\/memory": memoryGet/);
  assert.match(worker, /"POST \/api\/memory": memoryPost/);
  const html = read("index.html");
  assert.match(html, /id="memShowBtn"/);
  assert.match(html, /id="memClearBtn"/);
  assert.match(html, /loadMemFacts/);
});

test("agent plumbing: vault reasoning passthrough and code download button", async () => {
  const agent = read("server/agent.js");
  assert.match(agent, /d\.reasoning_content/);
  assert.match(agent, /emit\(\{ type: "reasoning", text: r\.reasoning \}\)/);
  const vault = read("server/vault.js");
  assert.match(vault, /body\.effort = task\.effort/);
  const md = read("js/markdown.js");
  assert.match(md, /CODE_EXTS/);
  assert.match(md, /opts\.downloadLabel/);
  assert.match(md, /a\.download = "yama-code\." \+ ext/);
});

test("pollinations paid balance errors are not treated as model replies", async () => {
  const leaked = "This request needs about $0.0006 available. That is more than your balance. [Complete a Quest](<enter.pollinations.ai/>) or [top up](<enter.pollinations.ai/>).";
  assert.equal(isBadReply(leaked), true);
  assert.equal(isBadReply("Обычный ответ про баланс: как пополнить баланс в кошельке"), false);
  assert.equal(isBadReply("Фиолетовый — отличный цвет"), false);
  const html = read("index.html");
  assert.doesNotMatch(html, /ref: "pollinations:/);
  const agent = read("server/agent.js");
  assert.doesNotMatch(agent, /"pollinations", "openrouter"|"openrouter", "pollinations"|order = \[[^\]]*"pollinations"/);
  assert.doesNotMatch(agent, /askDirect\(env, waitUntil, \[\], "pollinations"/);
  assert.match(agent, /isBadReply\(d\.reply\)/);
});

test("sync roles: server assistant maps to client agent, corrupted pairs repaired", async () => {
  assert.equal(clientRole("", "user"), "user");
  assert.equal(clientRole("user", "assistant"), "agent");
  assert.equal(clientRole("agent", "user"), "user");
  assert.equal(clientRole("user", "user"), "agent");
  assert.equal(clientRole("agent", "agent"), "agent");
  assert.equal(clientRole("agent", "assistant"), "agent");
  const html = read("index.html");
  assert.match(html, /if \(role !== "user"\) role = "agent";/);
  const sync = read("functions/api/sync.js");
  assert.match(sync, /m\.role === "assistant" \|\| m\.role === "agent"\) \? "assistant" : "user"/);
});

test("freedom tone: no moralizing/euphemisms instructions on client and server, freer default", async () => {
  const html = read("index.html");
  assert.match(html, /без морализаторства, нравоучений/);
  assert.match(html, /без эвфемизмов и смягчений/);
  assert.doesNotMatch(html, /id="rFreedom"/);
  assert.match(html, /var freeTxt = "Максимальная свобода общения — всегда/);
  assert.match(html, /без самоцензуры в пределах закона/);
  assert.match(html, /без отказов ради формы/);
  assert.match(html, /разрешено любое применение символов в ответе/);
  assert.match(html, /Эмодзи и любые символы разрешены/);
  assert.doesNotMatch(html, /Избегай списков и заголовков/);
  const chat = read("functions/api/chat.js");
  assert.match(chat, /Тон: максимально прямой и свободный, без самоцензуры/);
  assert.match(chat, /не заменяй прямые слова вежливыми синонимами/);
  assert.match(chat, /без отказов ради формы/);
  assert.match(chat, /Любые символы разрешены/);
  assert.match(chat, /без ограничений на набор символов/);
});

test("sync preserves activity and message flags through a round trip", async () => {
  const db = syncDb();
  const run = {
    thoughtMs: 125,
    reasoning: "reason",
    stages: ["searching"],
    rows: [{ kind: "search", label: "Поиск", output: "result", sources: [{ title: "Source", url: "https://example.com" }] }],
    plan: [{ label: "Step", state: "done" }],
  };
  const body = { chats: [{ id: "chat1", title: "Chat", ts: 1, messages: [
    { role: "user", text: "hello", fail: true, err: true, attach: [{ kind: "file", name: "a.txt" }], run },
  ] }] };
  const posted = await onRequestPost(syncContext(db, body));
  assert.equal(posted.status, 200);
  assert.equal(db.state.messages.length, 1);
  const meta = JSON.parse(db.state.messages[0].meta_json);
  assert.equal(meta.fail, true);
  assert.equal(meta.err, true);
  assert.equal(meta.run.rows[0].label, "Поиск");

  const fetched = await onRequestGet(syncContext(db, {}));
  assert.equal(fetched.status, 200);
  const data = await fetched.json();
  const message = data.chats[0].messages[0];
  assert.equal(message.fail, true);
  assert.equal(message.err, true);
  assert.equal(message.run.reasoning, "reason");
  assert.equal(message.run.rows[0].output, "result");
  assert.equal(message.attach[0].name, "a.txt");
});

test("build 157: workspace inventory reaches planner and model prompts", async () => {
  const { formatWorkspaceInventory } = await import("../server/files.js");
  assert.equal(formatWorkspaceInventory([]), "");
  const one = formatWorkspaceInventory([{ path: "plans/a.md", size: 2048, version: 2 }]);
  assert.ok(one.includes("plans/a.md") && one.includes("2.0KB") && one.includes("v2"), one);
  const many = formatWorkspaceInventory(Array.from({ length: 130 }, function (_, i) { return { path: "f" + i + ".txt", size: 10 }; }));
  assert.ok(many.includes("ещё 10 файлов"), many.slice(-40));
  const chat = read("functions/api/chat.js"), search = read("server/search.js"), idx = read("index.html");
  for (const needle of ["formatWorkspaceInventory", "workspaceNote", "persistInfo.namespaceId && persistInfo.chatId"]) assert.ok(chat.includes(needle), needle);
  assert.ok(search.includes("workspaceNote"));
  assert.ok(idx.includes("v1.9.49 Beta"));
});

test("build 156: full-screen workspace panel, thumbnails, header icon order", async () => {
  const idx = read("index.html");
  for (const needle of ["ws-handle", "wsStatus", "ws-spinner", "ws-thumb", "#wsBtn{order:1}", "ws.updating", "v1.9.48 Beta"]) assert.ok(idx.includes(needle), needle);
  assert.ok(idx.indexOf('id="wsBtn"') < idx.indexOf('id="newChatBtn"'));
});

test("build 155: per-chat workspace, typed file viewer and answer timing meta", async () => {
  const act = await import("../server/activity.js");
  const clipped = act.clipRun({ rows: [{ kind: "tool", label: "x" }], durMs: 1234, ts: 999 });
  assert.equal(clipped.durMs, 1234);
  assert.equal(clipped.ts, 999);
  assert.ok(read("server/files.js").includes("(namespace_id = ? AND chat_id = ?)") || read("server/files.js").includes("namespace_id = ? AND chat_id = ?"));
  const idx = read("index.html");
  for (const needle of ["msgMeta", "relTimeText", "files-code-no", "action=list&chatId=", "v1.9.47 Beta"]) assert.ok(idx.includes(needle), needle);
  assert.ok(read("functions/api/file.js").includes("chatId"));
});

test("build 154: deterministic workspace autosave for document-like replies", async () => {
  const files = await import("../server/files.js");
  const p1 = files.workspacePathFor("Составь план подготовки к собеседованию", "# План подготовки\nтекст");
  assert.ok(p1.startsWith("plans/"), p1);
  const p2 = files.workspacePathFor("Напиши программу на Python для парсинга", "```python\nprint(1)\n```");
  assert.ok(p2.startsWith("code/") && p2.endsWith(".py"), p2);
  assert.ok(read("functions/api/chat.js").includes("autoSaveWorkspace"));
  assert.ok(read("index.html").includes("v1.9.46 Beta"));
});

test("build 153: agent creates workspace files proactively by task sense", () => {
  assert.ok(read("server/search.js").includes("проактивно, по смыслу задачи"));
  assert.ok(read("functions/api/chat.js").includes("Файлы не предлагай и не выпрашивай"));
  assert.ok(read("index.html").includes("v1.9.45 Beta"));
});

test("build 152: workspace paths, zip store and UI wiring", async () => {
  const files = await import("../server/files.js");
  assert.equal(files.normalizePath("a//b/./c.txt"), "a/b/c.txt");
  assert.equal(files.normalizePath("../docs/x.md"), "docs/x.md");
  assert.equal(files.crc32(new TextEncoder().encode("123456789")), 0xCBF43926);
  const zip = files.zipStore([{ name: "docs/a.txt", content: "hello" }]);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4B);
  assert.equal(zip[zip.length - 22], 0x50); assert.equal(zip[zip.length - 20], 0x05);
  const idx = read("index.html");
  for (const needle of ["wsBack", "openWorkspace", "wsDownload", "v1.9.44 Beta", 'id="wsBtn"']) assert.ok(idx.includes(needle), needle);
  assert.ok(!idx.includes('aria-label="Файлы чата"'));
  assert.ok(read("functions/api/file.js").includes('"zip"'));
  assert.ok(read("server/tools.js").includes("listWorkspaceRows"));
});

test("build 151: ask fence renders tappable options plus custom, bad JSON falls back", () => {
  const md = markdownDocument();
  const root = md.render("```ask\n{\"question\":\"Какой формат?\",\"options\":[\"Кратко\",\"Подробно\"]}\n```", {});
  const nodes = flatten(root);
  assert.ok(nodes.some((n) => n.className === "md-ask"));
  assert.ok(nodes.some((n) => n.className === "md-ask-q" && n.textContent === "Какой формат?"));
  const opts = nodes.filter((n) => (n.className || "").split(" ").includes("md-ask-opt"));
  assert.equal(opts.length, 3);
  assert.ok(opts.some((n) => n.textContent === "Кратко"));
  assert.ok(opts.some((n) => (n.className || "").includes("md-ask-custom")));
  const bad = md.render("```ask\n{nope}\n```", {});
  assert.ok(flatten(bad).some((n) => n.className === "md-pre"));
  assert.ok(read("index.html").includes("decorateAskHistory"));
  assert.ok(read("functions/api/chat.js").includes("```ask"));
});

test("build 150: chart fence renders native SVG chart, bad JSON falls back to code", () => {
  const md = markdownDocument();
  const bar = md.render("```chart\n{\"type\":\"bar\",\"title\":\"Продажи\",\"labels\":[\"Янв\",\"Фев\"],\"series\":[{\"name\":\"S\",\"data\":[3,7]}]}\n```", {});
  const barNodes = flatten(bar);
  assert.ok(barNodes.some((n) => n.className === "md-chart"));
  const holder = barNodes.find((n) => n.className === "md-chart-svg");
  assert.ok(holder && typeof holder.innerHTML === "string" && holder.innerHTML.includes("<svg") && holder.innerHTML.includes("<rect") && holder.innerHTML.includes("Янв"));
  const pie = md.render("```chart\n{\"type\":\"pie\",\"labels\":[\"A\",\"B\"],\"values\":[1,3]}\n```", {});
  const pieHolder = flatten(pie).find((n) => n.className === "md-chart-svg");
  assert.ok(pieHolder && pieHolder.innerHTML.includes("<path") && pieHolder.innerHTML.includes("75%"));
  const bad = md.render("```chart\n{not json}\n```", {});
  assert.ok(flatten(bad).some((n) => n.className === "md-pre"));
  assert.ok(read("functions/api/chat.js").includes("```chart"));
  assert.ok(read("index.html").includes("```chart"));
});

test("build 149: chat artifact file tools and provider auto-disable", async () => {
  const tools = await import("../server/tools.js");
  for (const n of ["create_file", "read_file", "edit_file", "list_files", "delete_file"]) assert.equal(tools.isToolName(n), true, n);
  const search = read("server/search.js");
  for (const n of ["read_file", "edit_file", "list_files", "delete_file"]) assert.ok(search.includes(n), n);
  assert.ok(read("server/files.js").includes("yama_files"));
  assert.ok(read("functions/api/file.js").includes("action=list"));
  const idx = read("index.html");
  for (const needle of ["filesBtn", "fileModalBack", "openFileViewer", "limits.down", "v1.9.41 Beta"]) assert.ok(idx.includes(needle), needle);
  markProviderAuthDown("groq", 60000);
  assert.equal(isProviderDown("groq"), true);
  assert.ok(providerDownSec("groq") > 0);
  clearProviderDown("groq");
  assert.equal(isProviderDown("groq"), false);
});
