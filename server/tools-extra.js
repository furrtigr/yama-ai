// Локальные инструменты: без сети и ключей. name: [подпись, аргументы, функция]
const S = a => String(a.text ?? "");
const N = a => (a.numbers || []).map(Number).filter(Number.isFinite);
const W = a => S(a).match(/[\p{L}\p{N}]+/gu) || [];
const L = a => S(a).split(/\r?\n/);
const sum = x => x.reduce((s, v) => s + v, 0);
const T = "{text}", NN = "{numbers:[]}", V = "{value}", AB = "{a,b}";
const conv = (label, f) => [label, V, a => f(Number(a.value))];
const text = (label, f) => [label, T, a => f(S(a), a)];
const nums = (label, f) => [label, NN, a => { const n = N(a); if (!n.length) throw new Error("нужны числа"); return f(n); }];
const two = (label, f) => [label, AB, a => f(Number(a.a), Number(a.b))];
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)));
const gcd = (a, b) => b ? gcd(b, a % b) : Math.abs(a);

export const EXTRA = {
  word_count: text("Считает слова", (s, a) => W(a).length),
  char_count: text("Считает символы", s => [...s].length),
  line_count: text("Считает строки", (s, a) => L(a).length),
  to_upper: text("Меняет регистр", s => s.toUpperCase()),
  to_lower: text("Меняет регистр", s => s.toLowerCase()),
  title_case: text("Оформляет заголовок", s => s.replace(/(^|\s)(\p{L})/gu, (m, p, c) => p + c.toUpperCase())),
  reverse_text: text("Переворачивает текст", s => [...s].reverse().join("")),
  trim_spaces: text("Убирает пробелы", s => s.replace(/[ \t]+/g, " ").trim()),
  sort_lines: text("Сортирует строки", (s, a) => L(a).sort((x, y) => x.localeCompare(y, "ru")).join("\n")),
  unique_lines: text("Убирает дубли", (s, a) => [...new Set(L(a))].join("\n")),
  number_lines: text("Нумерует строки", (s, a) => L(a).map((x, i) => i + 1 + ". " + x).join("\n")),
  extract_emails: text("Ищет email", s => s.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []),
  extract_urls: text("Ищет ссылки", s => s.match(/https?:\/\/[^\s<>"']+/g) || []),
  extract_numbers: text("Ищет числа", s => s.match(/-?\d+([.,]\d+)?/g) || []),
  slugify: text("Делает slug", s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")),
  base64_encode: text("Кодирует Base64", b64),
  base64_decode: text("Декодирует Base64", unb64),
  url_encode: text("Кодирует URL", encodeURIComponent),
  url_decode: text("Декодирует URL", decodeURIComponent),
  json_format: text("Форматирует JSON", s => JSON.stringify(JSON.parse(s), null, 2)),
  json_minify: text("Сжимает JSON", s => JSON.stringify(JSON.parse(s))),
  sum: nums("Суммирует", sum),
  average: nums("Считает среднее", n => sum(n) / n.length),
  median: nums("Считает медиану", n => { n.sort((a, b) => a - b); const m = n.length >> 1; return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; }),
  min_max: nums("Ищет минимум и максимум", n => ({ min: Math.min(...n), max: Math.max(...n) })),
  percent_of: two("Считает проценты (a% от b)", (a, b) => a * b / 100),
  percent_change: two("Считает изменение в %", (a, b) => (b - a) / a * 100),
  gcd: two("Ищет НОД", gcd),
  lcm: two("Ищет НОК", (a, b) => Math.abs(a * b) / gcd(a, b)),
  random_int: two("Случайное число", (a, b) => a + Math.floor(Math.random() * (b - a + 1))),
  c_to_f: conv("Переводит °C в °F", v => v * 9 / 5 + 32),
  f_to_c: conv("Переводит °F в °C", v => (v - 32) * 5 / 9),
  km_to_miles: conv("Переводит км в мили", v => v / 1.609344),
  miles_to_km: conv("Переводит мили в км", v => v * 1.609344),
  kg_to_lb: conv("Переводит кг в фунты", v => v / 0.45359237),
  lb_to_kg: conv("Переводит фунты в кг", v => v * 0.45359237),
  cm_to_inch: conv("Переводит см в дюймы", v => v / 2.54),
  inch_to_cm: conv("Переводит дюймы в см", v => v * 2.54),
  mb_to_gb: conv("Переводит МБ в ГБ", v => v / 1024),
  to_binary: conv("В двоичную систему", v => v.toString(2)),
  to_hex: conv("В шестнадцатеричную", v => v.toString(16)),
  uuid: ["Создаёт UUID", "{}", () => crypto.randomUUID()],
  now_utc: ["Смотрит время", "{}", () => new Date().toISOString()],
  days_between: ["Считает дни", "{a:\"2027-01-01\",b}", a => Math.round((Date.parse(a.b) - Date.parse(a.a)) / 864e5)],
  weekday: ["Определяет день недели", "{date}", a => new Date(a.date).toLocaleDateString("ru", { weekday: "long", timeZone: "UTC" })]
};
export const EXTRA_DOC = Object.entries(EXTRA).map(([n, t]) => `- ${n} ${t[1]} — ${t[0]}.`).join("\n");
export function runExtra(name, args) {
  const r = EXTRA[name][2](args);
  const out = typeof r === "object" ? JSON.stringify(r) : String(r);
  if (out === "NaN" || out === "Infinity") throw new Error("некорректные аргументы");
  return { context: name + ": " + out, detail: [out.slice(0, 200)] };
}
