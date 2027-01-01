// Кодовые умения Yama (20 специализаций).
// Часть исполняется детерминированно на сервере, остальные подключают к ответу
// точные правила работы с кодом — без лишнего раунда планировщика и лишних задержек.
// Каталог из интерфейса убран: Агент выбирает умения по смыслу запроса сам.

export const CODE_SKILLS = [
  {
    name: "code_generator", ru: "Генерация программного кода по запросу", en: "Generates software code on request",
    args: "{task, language?, stack?}", exec: false,
    pat: /(напиши|сгенерируй|создай|сделай|generate|write)\s+.{0,40}(код|скрипт|программ|функц|компонент|function|script|code|component)/i,
    guide: "Сначала зафиксируй входы, выходы и ограничения, затем дай полный запускаемый код с указанием языка в блоке Markdown, минимальными комментариями на неочевидных местах и коротким примером запуска. Без заглушек, псевдокода и TODO, если не попросили эскиз."
  },
  {
    name: "code_explainer", ru: "Объяснение работы программного кода", en: "Explains how code works",
    args: "{code?, language?}", exec: false,
    pat: /(объясни|разбери|что делает|как работает|пошагово.*код|explain|what does|walk through)/i,
    guide: "Объясни поток выполнения: входные данные → ключевые шаги → результат, затем назначение функций, структур и побочных эффектов. Отдельно отметь неочевидные приёмы и граничные случаи; не пересказывай синтаксис построчно без просьбы."
  },
  {
    name: "code_debugger", ru: "Поиск и исправление ошибок в коде", en: "Finds and fixes bugs in code",
    args: "{code, error?}", exec: false,
    pat: /(исправ|почини|найди ошибк|отлад|дебаг|почему не работает|не запускается|debug|fix the bug|traceback|exception|error in)/i,
    guide: "Ищи первопричину, а не симптом: восстанови цепочку состояния до сбоя, назови точное место и причину, дай минимальный исправленный фрагмент и способ проверить исправление. Если не хватает traceback, входных данных или версии, прямо запроси их."
  },
  {
    name: "code_refactor", ru: "Улучшение структуры и читаемости кода", en: "Improves code structure and readability",
    args: "{code, goal?}", exec: false,
    pat: /(рефактор|улучши структур|читаемост|упрости код|приведи к порядку|refactor|clean up|readability)/i,
    guide: "Сохрани внешнее поведение без изменений: убери дублирование, снизь вложенность, уточни имена, раздели ответственности по функциям/модулям. Дай полный переработанный код и короткий список изменений; не добавляй новые зависимости без необходимости."
  },
  {
    name: "code_optimizer", ru: "Оптимизация производительности кода", en: "Optimizes code performance",
    args: "{code, bottleneck?}", exec: false,
    pat: /(оптимиз|ускор|быстрее|производительн|тормозит|memory leak|утечк.*памят|optimiz|performance|slow)/i,
    guide: "Сначала назови узкое место: сложность алгоритма, лишние проходы, аллокации, синхронный I/O или запросы к базе. Предложи конкретное улучшение с оценкой выигрыша, дай переписанный код и не жертвуй читаемостью ради микрооптимизаций без измеримой причины."
  },
  {
    name: "code_reviewer", ru: "Проверка качества и потенциальных проблем кода", en: "Reviews code quality and potential issues",
    args: "{code, language?, focus?}", exec: false,
    pat: /(ревью|код[- ]ревью|проверь код|аудит кода|качеств.*код|code review|review this code)/i,
    guide: "Проверь по слоям: корректность и крайние случаи, обработка ошибок, валидация ввода, производительность, читаемость, тесты. Выдай находки с приоритетом (критично / важно / мелочь), ссылкой на фрагмент и конкретным исправлением; хвалить без фактов не нужно."
  },
  {
    name: "code_formatter", ru: "Автоматическое форматирование кода", en: "Formats code automatically",
    args: "{code, language?, style?}", exec: true,
    pat: /(отформатир|форматирован|выровняй|причеши код|format code|prettify|beautify)/i,
    guide: "Отформатируй код целиком по принятому стилю языка: отступы, пробелы, переносы, кавычки, порядок импортов и завершающие запятые, не меняя логику. Сохрани комментарии; для JSON выводи валидный отформатированный документ."
  },
  {
    name: "code_translator", ru: "Перевод кода с одного языка на другой", en: "Translates code between languages",
    args: "{code, from?, to}", exec: false,
    pat: /(переведи код|перепиши на|портируй|транспил|convert (this |the )?code|translate (this |the )?code|port to)/i,
    guide: "Переноси логику, а не дословный синтаксис: учти идиомы, типы и стандартную библиотеку целевого языка, сохрани поведение и граничные контракты. Отдельно предупреди о различиях в обработке ошибок, асинхронности и памяти, дай полный результат."
  },
  {
    name: "regex_builder", ru: "Создание регулярных выражений", en: "Builds regular expressions",
    args: "{pattern?, flags?, text?, description?}", exec: true,
    pat: /(регулярн|regex|regexp|matched by|найди по шаблону)/i,
    guide: "Дай готовое регулярное выражение с пояснением каждого блока и флагами, проверь его на 2–3 примерах (включая негативный) и отметь подводные камни: жадность, якоря, экранирование и производительность на длинных строках."
  },
  {
    name: "api_tester", ru: "Проверка работы API-запросов", en: "Tests API requests",
    args: "{url, method?, headers?, body?}", exec: true,
    pat: /(проверь api|протестируй api|api[- ]?запрос|отправь запрос на|test (the )?api|curl |endpoint)/i,
    guide: "Сформируй точный запрос (метод, адрес, заголовки, тело), укажи ожидаемый статус и формат ответа, после проверки сообщи фактический статус, задержку, ключевые поля ответа и вероятную причину расхождения."
  },
  {
    name: "api_generator", ru: "Создание шаблонов API и документации", en: "Creates API templates and documentation",
    args: "{spec?, style?}", exec: false,
    pat: /(шаблон api|документац.*api|openapi|swagger|спроектируй api|создай api|api spec|api documentation)/i,
    guide: "Дай согласованный комплект: маршруты и методы, параметры, формат запроса и ответа, коды ошибок, пример curl и короткую документацию (OpenAPI или README по просьбе). Следи за единообразием имён, статусов и пагинации."
  },
  {
    name: "json_validator", ru: "Проверка JSON на корректность", en: "Validates JSON syntax",
    args: "{text, fix?}", exec: true,
    pat: /(провер.*json|валид.*json|json.*(коррект|ошибк|синтаксис)|validate json|is .*json valid)/i,
    guide: "Сообщи, корректен ли JSON, при ошибке назови точное место и причину, предложи исправленный вариант; при успехе кратко опиши структуру (тип, ключи, количество элементов)."
  },
  {
    name: "sql_generator", ru: "Создание SQL-запросов", en: "Generates SQL queries",
    args: "{task, dialect?, schema?}", exec: false,
    pat: /(напиши sql|sql[- ]?запрос|запрос к баз|select .* from|create table|generate sql)/i,
    guide: "Учитывай диалект СУБД, параметризацию значений и экранирование идентификаторов; перечисляй нужные поля явно вместо SELECT *, дай запрос и короткое пояснение связей, условий и ожидаемых индексов."
  },
  {
    name: "sql_optimizer", ru: "Оптимизация SQL-запросов", en: "Optimizes SQL queries",
    args: "{query, dialect?, indexes?}", exec: false,
    pat: /(оптимиз.*sql|ускор.*запрос|sql.*(медленн|оптимиз|индекс|plan)|slow query|query optimization)/i,
    guide: "Разбери план выполнения: фильтры, порядок соединений, подзапросы, сортировка, пагинация и индексы. Предложи переписанный запрос и конкретные индексы, оцени выигрыш и проверь, что семантика результата не меняется."
  },
  {
    name: "html_css_builder", ru: "Создание HTML и CSS разметки", en: "Builds HTML and CSS markup",
    args: "{task, framework?, responsive?}", exec: false,
    pat: /(html|css|вёрстк|разметк|адаптивн|responsive layout|build a page)/i,
    guide: "Дай семантичную доступную разметку и самодостаточный адаптивный CSS с мобильного экрана: переменные для цветов и отступов, гибкие сетки, состояния фокуса и нажатия, поддержка тёмной темы; без внешних зависимостей, если не попросили."
  },
  {
    name: "js_runner", ru: "Выполнение JavaScript-кода в изолированной среде", en: "Runs JavaScript in an isolated sandbox",
    args: "{code}", exec: true, runner: "javascript",
    pat: /(запусти|выполни|прогони|исполни).{0,25}(javascript|js\b|node)|run (js|javascript|node)/i,
    guide: "Если нужно подтвердить поведение, выполни код в песочнице и опирайся на фактический вывод, а не на предположение."
  },
  {
    name: "python_runner", ru: "Выполнение Python-кода в изолированной среде", en: "Runs Python in an isolated sandbox",
    args: "{code}", exec: true, runner: "python",
    pat: /(запусти|выполни|прогони|исполни).{0,25}python|run python/i,
    guide: "Если нужно подтвердить поведение, выполни код в песочнице и опирайся на фактический вывод, а не на предположение."
  },
  {
    name: "git_assistant", ru: "Помощь с Git-командами и репозиториями", en: "Helps with Git commands and repositories",
    args: "{task, state?}", exec: false,
    pat: /\bgit\b|коммит|ветк|rebase|merge|pull request|gitflow|откатить изменения/i,
    guide: "Дай точные команды в правильном порядке с пояснением эффекта каждой. Для разрушительных операций (reset --hard, force push, clean, checkout --) отдельно укажи риск потери данных и безопасную альтернативу; учитывай текущую ветку и незакоммиченные изменения."
  },
  {
    name: "dependency_checker", ru: "Проверка зависимостей проекта", en: "Checks project dependencies",
    args: "{manifest?, ecosystem?}", exec: false,
    pat: /(зависимост|package\.json|requirements\.txt|pyproject|dependencies|peer dep|устаревши.*пакет|npm audit|pip check)/i,
    guide: "Проверь несовместимые версии, дубли, конфликты peer-зависимостей, устаревшие и неиспользуемые пакеты. Выдай таблицу «пакет · версия · проблема · действие» и точные команды для проверки и безопасного обновления."
  },
  {
    name: "project_analyzer", ru: "Анализ структуры и содержимого проекта", en: "Analyzes project structure and contents",
    args: "{description?, files?, goal?}", exec: false,
    pat: /(структур.*проект|анализ проект|разбери проект|архитектур.*проект|project structure|analyze (the )?project|codebase)/i,
    guide: "Опиши проект по слоям: точки входа, модули и их связи, конфигурация сборки и деплоя, хранение данных, сильные стороны и узкие места. Привязывай выводы к конкретным файлам и не выдумывай несуществующие компоненты."
  },
];

export const CODE_SKILLS_BY_NAME = Object.fromEntries(CODE_SKILLS.map(function (s) { return [s.name, s]; }));
export const CODE_SKILL_NAMES = CODE_SKILLS.map(function (s) { return s.name; });

// Планировщику показываем только исполняемые умения: остальные подключаются автоматически
// по смыслу запроса и не требуют отдельного раунда вызовов.
export const CODE_SKILLS_DOC = CODE_SKILLS.filter(function (s) { return s.exec; })
  .map(function (s) { return "- " + s.name + " " + s.args + " — " + s.ru + "."; }).join("\n");

const CODE_SIGNAL = /```|\b(def|function|class|import|const|let|var|async|await|return|print|select|from|where|create table)\b|код|скрипт|программ|функц|алгоритм|компил|переменн|класс|python|javascript|\bjs\b|typescript|\bts\b|sql|json|html|css|regex|регулярн|git|api|зависимост|вёрстк|разметк|коммит|ветк|баг|рефактор/i;

export const CODE_SKILLS_ALL_DOC = CODE_SKILLS.map(function (s) { return "- " + s.name + " — " + s.ru + "."; }).join("\n");

// Проверка списка кодовых умений, выбранного планировщиком по смыслу запроса.
export function parseCodeSkills(text) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) return [];
  let obj = null;
  try { obj = JSON.parse(m[0]); } catch (e) { return []; }
  if (!obj || !Array.isArray(obj.skills)) return [];
  const out = [];
  for (const n of obj.skills) {
    const key = String(n || "").replace(/^\//, "").trim();
    if (CODE_SKILLS_BY_NAME[key] && out.indexOf(key) < 0 && out.length < 3) out.push(key);
  }
  return out;
}

// Собирает инструкции для уже выбранных имён умений (семантический выбор или запасные паттерны).
export function codeGuide(names) {
  const picked = (Array.isArray(names) ? names : []).filter(function (n) { return CODE_SKILLS_BY_NAME[n]; }).slice(0, 3);
  if (!picked.length) return null;
  return {
    names: picked,
    prompt: "Активные кодовые умения (применяй их к ответу, не называя вслух):\n" +
      picked.map(function (n) { return "- " + n + ": " + CODE_SKILLS_BY_NAME[n].guide; }).join("\n"),
  };
}

export function codeSkillsFor(text) {
  const s = String(text || "");
  if (!s.trim()) return null;
  const low = s.toLowerCase();
  const explicit = [], byIntent = [];
  for (const sk of CODE_SKILLS) {
    const nameRe = new RegExp("(^|[^a-z0-9_])/?\\b" + sk.name + "\\b", "i");
    if (nameRe.test(low)) explicit.push(sk.name);
    else if (sk.pat && sk.pat.test(s)) byIntent.push(sk.name);
  }
  const names = explicit.concat(byIntent).slice(0, 3);
  if (!names.length || !CODE_SIGNAL.test(s)) return null;
  return codeGuide(names);
}

/* ---------- детерминированные исполнители ---------- */

function exJsonValidator(a) {
  const raw = String(a.text ?? a.json ?? a.content ?? "");
  if (!raw.trim()) throw new Error("пустой JSON");
  try {
    const v = JSON.parse(raw);
    const kind = Array.isArray(v) ? "массив из " + v.length + " элементов"
      : (v && typeof v === "object" ? "объект с " + Object.keys(v).length + " полями" : typeof v);
    const pretty = JSON.stringify(v, null, 2).slice(0, 2500);
    return {
      context: "JSON корректен: " + kind + (a.fix || a.pretty ? "\nОтформатированный вид:\n" + pretty : ""),
      output: pretty,
      detail: ["JSON корректен", kind],
    };
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    const pos = msg.match(/position (\d+)/i);
    let near = "";
    if (pos) {
      const p = Number(pos[1]);
      near = raw.slice(Math.max(0, p - 30), p + 30).replace(/\s+/g, " ");
    }
    return { context: "JSON некорректен: " + msg + (near ? " · рядом: «" + near + "»" : ""), output: msg, detail: ["JSON некорректен", msg] };
  }
}

function exRegexBuilder(a) {
  const pattern = String(a.pattern ?? a.regex ?? "");
  if (!pattern) {
    return { context: "[Правила умения regex_builder] " + CODE_SKILLS_BY_NAME.regex_builder.guide, detail: ["/regex_builder"] };
  }
  const flags = String(a.flags ?? "g").replace(/[^gimsuy]/g, "").slice(0, 8);
  const text = String(a.text ?? a.sample ?? "").slice(0, 8000);
  let re;
  try { re = new RegExp(pattern, flags); }
  catch (e) { return { context: "Регулярное выражение не собрано: " + (e && e.message ? e.message : e), output: String(e && e.message || e) }; }
  const matches = [];
  if (text) {
    if (!re.global) {
      const m = re.exec(text);
      if (m) matches.push(m);
    } else {
      let m;
      while ((m = re.exec(text)) && matches.length < 40) {
        matches.push(m);
        if (m[0] === "") re.lastIndex++;
      }
    }
  }
  const report = matches.length
    ? matches.map(function (m, i) {
        return "#" + (i + 1) + " «" + m[0] + "» @" + m.index +
          (m.length > 1 ? " · группы: " + m.slice(1).map(function (x) { return x === undefined ? "-" : x; }).join(" | ") : "");
      }).join("\n")
    : "Совпадений нет";
  return {
    context: "Regex /" + pattern + "/" + flags + " проверен: " + matches.length + " совпадений.\n" + report.slice(0, 1800),
    output: report.slice(0, 1500),
    detail: ["/" + pattern + "/" + flags, matches.length + " совпадений"],
  };
}

async function exApiTester(a) {
  const url = String(a.url || "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("нужен полный адрес http:// или https://");
  const method = String(a.method || "GET").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 10) || "GET";
  const headers = {};
  if (a.headers && typeof a.headers === "object") {
    for (const [k, v] of Object.entries(a.headers).slice(0, 12)) {
      const key = String(k).replace(/[^\w-]/g, "").slice(0, 60);
      if (key) headers[key] = String(v).slice(0, 500);
    }
  }
  let body;
  if (a.body !== undefined && a.body !== null && method !== "GET" && method !== "HEAD") {
    body = typeof a.body === "string" ? a.body.slice(0, 8000) : JSON.stringify(a.body).slice(0, 8000);
    if (!headers["Content-Type"] && !headers["content-type"]) headers["Content-Type"] = "application/json";
  }
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, 10000);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { method: method, headers: headers, body: body, redirect: "follow", signal: ctl.signal });
    const text = (await r.text()).slice(0, 3000);
    const ms = Date.now() - t0;
    return {
      context: "API " + method + " " + url + " → " + r.status + " " + r.statusText + " (" + ms + " мс, " + (r.headers.get("content-type") || "без типа") + ")\nОтвет:\n" + text,
      output: text,
      detail: [method + " " + url, r.status + " · " + ms + " мс"],
    };
  } finally { clearTimeout(timer); }
}

function exCodeFormatter(a) {
  const raw = String(a.code ?? a.text ?? "");
  const lang = String(a.language || "").toLowerCase();
  if (!raw.trim()) throw new Error("пустой код");
  if (lang === "json" || (!lang && /^[\s]*[\[{]/.test(raw))) {
    try {
      const pretty = JSON.stringify(JSON.parse(raw), null, 2);
      return { context: "Отформатированный JSON:\n" + pretty.slice(0, 3500), output: pretty.slice(0, 1500), detail: ["JSON отформатирован"] };
    } catch (e) {
      return exJsonValidator({ text: raw });
    }
  }
  return {
    context: "[Правила умения code_formatter] " + CODE_SKILLS_BY_NAME.code_formatter.guide,
    detail: ["/code_formatter"],
  };
}

export async function runCodeSkill(env, name, args) {
  const a = args || {};
  switch (name) {
    case "json_validator": return exJsonValidator(a);
    case "regex_builder": return exRegexBuilder(a);
    case "api_tester": return await exApiTester(a);
    case "code_formatter": return exCodeFormatter(a);
  }
  const sk = CODE_SKILLS_BY_NAME[name];
  if (!sk) return null;
  return { context: "[Правила умения " + name + "] " + sk.guide, detail: ["/" + name] };
}
