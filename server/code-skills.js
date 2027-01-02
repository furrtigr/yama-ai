// Кодовые умения Yama (59 специализаций: код, файлы и документы, интеллект и анализ).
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
  {
    name: "file_reader", ru: "Чтение содержимого файлов различных форматов", en: "Reads file contents in various formats",
    args: "{file, format?}", exec: false,
    pat: /(прочитай|открой|покажи содержимое|что в файл|read (the )?file|open.*file|file contents)/i,
    guide: "Определи формат (текст, код, разметка, таблица, JSON), аккуратно прочитай содержимое и воспроизведи только то, что относится к вопросу: для кода — с сохранением отступов, для таблиц — сводкой по колонкам, для длинных текстов — по разделам. Не выдумывай отсутствующее содержимое: если файла или раздела нет — скажи прямо."
  },
  {
    name: "file_writer", ru: "Создание и запись новых файлов", en: "Creates and writes new files",
    args: "{path, content, format?}", exec: false,
    pat: /(создай файл|запиши в файл|сохрани в файл|новый файл|create (a )?file|write (to )?file|save as)/i,
    guide: "Предложи понятное имя и формат файла, дай полное содержимое одним готовым блоком (код — в блоке с языком, данные — валидным JSON/CSV), поясни кратко, что где подставить. Не оставляй заглушек; если данных не хватает — задай один уточняющий вопрос перед созданием."
  },
  {
    name: "file_editor", ru: "Редактирование содержимого файлов", en: "Edits existing file contents",
    args: "{file, changes, mode?}", exec: false,
    pat: /(отредактируй|измени файл|замени в файле|правки в файл|edit (the )?file|modify file|change in file)/i,
    guide: "Покажи правки минимальными точными фрагментами: было → стало, с сохранением стиля и форматирования остального файла. Перечисли все затронутые места списком и проверь, что правки не ломают остальное содержимое; если правка неоднозначна — предложи варианты."
  },
  {
    name: "file_converter", ru: "Преобразование файлов между форматами", en: "Converts files between formats",
    args: "{file, from, to}", exec: false,
    pat: /(конвертируй|преобразуй|переведи в формат|сконвертир|convert.*to|change format|from.*to (json|csv|md|txt|html|xml))/i,
    guide: "Сохрани все данные без потерь при переходе формата: типы значений, кодировку, даты и структуру. Дай результат одним готовым блоком и отдельно перечисли, что пришлось упростить или отбросить. Если часть данных не выражается в целевом формате — не теряй её молча."
  },
  {
    name: "file_search", ru: "Поиск файлов по названию и содержимому", en: "Searches files by name and content",
    args: "{query, where?, mode?}", exec: false,
    pat: /(найди файл|поиск файла|поиск по файлам|где файл|find (the )?file|search.*files|grep)/i,
    guide: "Ищи и по именам, и по содержимому; результаты подавай списком с путями и короткой строкой-совпадением. Различай точное совпадение и частичное, учитывай регистр и расширения. Если совпадений нет — скажи прямо и предложи, как сузить или расширить запрос."
  },
  {
    name: "file_compressor", ru: "Сжатие файлов для уменьшения размера", en: "Compresses files to reduce size",
    args: "{file, level?, target?}", exec: false,
    pat: /(сожми|уменьши размер|сжатие|оптимизируй файл|compress|reduce size|minify)/i,
    guide: "Сначала назови, чем определяется размер (текст, повторы, метаданные, картинки), затем предложи способ сжатия без потери нужных данных: минификация кода, удаление лишних пробелов и метаданных, перекодирование. Оцени выигрыш и риски для читаемости; данные, влияющие на работу, не трогай."
  },
  {
    name: "file_archiver", ru: "Создание ZIP-архивов и распаковка архивов", en: "Creates ZIP archives and unpacks them",
    args: "{files?, archive?, action}", exec: false,
    pat: /(архив|зип|zip|распакуй|упакуй|unzip|archive)/i,
    guide: "Для упаковки перечисли состав архива и предложи структуру папок внутри; для распаковки перечисли содержимое, размеры и типы файлов. Отмечай потенциально опасные пути (..) и очень большие файлы до распаковки; команды давай готовыми блоками для целевой платформы."
  },
  {
    name: "file_metadata", ru: "Получение информации о файле и его свойствах", en: "Inspects file info and properties",
    args: "{file}", exec: false,
    pat: /(информация о файле|свойства файла|метаданные|размер файла|file info|file metadata|properties of)/i,
    guide: "Сведи свойства в компактный список: имя и расширение, размер, даты, тип содержимого, кодировку, для изображений — размеры и цвет, для кода — строки и язык. Отделяй метаданные от содержимого; если свойства недоступны, скажи, что можно узнать из самого содержимого."
  },
  {
    name: "file_duplicate_finder", ru: "Поиск дублирующихся файлов", en: "Finds duplicate files",
    args: "{where?, criteria?}", exec: false,
    pat: /(дубли|дубликат|повторяющиеся файлы|одинаковые файлы|duplicate|duplicates)/i,
    guide: "Ищи дубли по надёжным признакам: размер + хеш содержимого прежде имени; различай полные дубликаты и похожие файлы (одинаковое имя, разное содержимое). Подавай группы списком с размерами и предложи, какой экземпляр оставить, не удаляя ничего сам."
  },
  {
    name: "file_organizer", ru: "Организация файлов по папкам и категориям", en: "Organizes files into folders and categories",
    args: "{files, scheme?}", exec: false,
    pat: /(разложи|организуй файл|раскидай по папкам|структура папок|категории файлов|organize files|sort files into)/i,
    guide: "Предложи понятную схему папок по типу, назначению или дате, дай готовый список перемещений (откуда → куда) и команды одним блоком. Сохраняй относительные пути, не переименовывай без нужды и показывай итоговое дерево после раскладки."
  },
  {
    name: "pdf_reader", ru: "Чтение и извлечение текста из PDF", en: "Reads and extracts text from PDF",
    args: "{file, pages?}", exec: false,
    pat: /(из pdf|прочитай pdf|вытащи текст|извлеки текст|extract.*pdf|read pdf|pdf text|\bpdf\b|пдф)/i,
    guide: "Извлекай текст постранично с сохранением порядка разделов; таблицы из PDF передавай таблицей Markdown, формулы — текстом. Отмечай страницы, где текст оказался картинкой и не извлёкся; не додумывай содержимое по заголовкам."
  },
  {
    name: "pdf_editor", ru: "Редактирование PDF-документов", en: "Edits PDF documents",
    args: "{file, changes}", exec: false,
    pat: /(отредактируй pdf|измени pdf|правки в pdf|правки в pdf|edit pdf|pdf edit)/i,
    guide: "PDF редактируется послойно: предложи инструмент под задачу (текст, аннотации, формы, метаданные) и готовые команды или шаги в редакторе. Честно предупреждай, где прямое изменение текста невозможно без пересборки документа, и предлагай обходной путь."
  },
  {
    name: "pdf_merger", ru: "Объединение нескольких PDF в один документ", en: "Merges multiple PDFs into one",
    args: "{files, order?}", exec: false,
    pat: /(объедини pdf|склей pdf|объединение pdf|объедин[а-яё]*\s*[а-яёa-z0-9\s]{0,20}pdf|merge pdf|combine pdf|join pdf|объедин.*pdf)/i,
    guide: "Зафиксируй порядок частей до сборки (по списку или по именам), сохрани закладки и ориентацию страниц, дай готовую команду одним блоком. После сборки перечисли итоговое оглавление с номерами страниц каждой части."
  },
  {
    name: "pdf_splitter", ru: "Разделение PDF на отдельные документы", en: "Splits a PDF into separate documents",
    args: "{file, ranges?}", exec: false,
    pat: /(раздели pdf|разбей pdf|разделение pdf|раздели.*pdf|split pdf|pdf into pages|extract pages)/i,
    guide: "Уточни принцип деления: по страницам, диапазонам или логическим разделам; предложи имена файлов с номерами диапазонов. Дай команды одним блоком и перечисли, какие страницы попали в какой файл."
  },
  {
    name: "pdf_to_word", ru: "Преобразование PDF в DOCX", en: "Converts PDF to DOCX",
    args: "{file}", exec: false,
    pat: /(pdf в (docx|word)|из pdf в word|конвертируй pdf|pdf to (docx|word))/i,
    guide: "Учти, что PDF и DOCX хранят форматирование по-разному: сохрани заголовки, списки и таблицы как структуры Word, а не как набор строк. Перечисли, что восстановилось хорошо, а что потребует ручной правки (колонтитулы, многоколоночная вёрстка, сложные таблицы)."
  },
  {
    name: "word_generator", ru: "Создание документов DOCX", en: "Creates DOCX documents",
    args: "{content, style?}", exec: false,
    pat: /(создай (документ|docx|ворд)|напиши документ|word document|make (a )?docx|generate docx)/i,
    guide: "Собери документ по структуре: титул или заголовок, разделы, списки, таблицы; дай готовый способ создания (команду со скриптом или полный текст для вставки). Стили задавай средствами Word (заголовки уровней), а не ручным выделением; содержание держи по делу."
  },
  {
    name: "excel_processor", ru: "Чтение и обработка таблиц Excel", en: "Reads and processes Excel sheets",
    args: "{file, sheet?, task?}", exec: false,
    pat: /(excel|эксель|таблиц[ау].*xlsx|лист.*xlsx|xlsx|xlsx file|spreadsheet)/i,
    guide: "Работай с книгой по листам: сначала опиши структуру (листы, заголовки, диапазоны), затем выполняй задачу — фильтры, сводные, формулы или пересчёт. Формулы давай в нотации Excel с пояснением, а изменения данных показывай до → после; пустые и объединённые ячейки обрабатывай явно."
  },
  {
    name: "csv_processor", ru: "Обработка и преобразование CSV-файлов", en: "Processes and transforms CSV files",
    args: "{file, task?, delimiter?}", exec: false,
    pat: /(csv|цсв|tsv|разделител|delimiter|csv file|parse csv)/i,
    guide: "Сначала определи разделитель, кавычки, кодировку и наличие заголовка; только потом парси и преобразуй. Сохраняй типы данных (числа, даты) и экранирование, дай результат готовым CSV-блоком и перечисли, сколько строк и колонок вошло; некорректные строки не выбрасывай молча."
  },
  {
    name: "document_summarizer", ru: "Создание краткого содержания документов", en: "Summarizes long documents",
    args: "{file, detail?}", exec: false,
    pat: /(краткое содержание|резюме документа|сократи документ|о чём документ|summarize|tl;?dr|summary of)/i,
    guide: "Сводка по структуре документа: суть в 2–3 предложениях, затем ключевые пункты по разделам с цифрами и датами, в конце — выводы и открытые вопросы. Сохраняй пропорции оригинала и не добавляй интерпретаций, которых нет в тексте; отмечай, что осталось за кадром."
  },
  {
    name: "document_translator", ru: "Перевод документов на другие языки", en: "Translates documents between languages",
    args: "{file, target, tone?}", exec: false,
    pat: /(переведи документ|перевод документа|переведи на|translate (the )?document|translate.*into)/i,
    guide: "Переводить нужно смысл, а не слова: сохрани структуру и разметку документа, терминологию и стиль; термины отрасли переводь единообразно и при первом упоминании дай оригинал в скобках. Имена собственные и числа не переводи, формат дат и валют подстрой под целевой язык."
  },
  {
    name: "data_visualizer", ru: "Создание графиков и визуализаций данных", en: "Creates charts and data visualizations",
    args: "{data, kind?, tool?}", exec: false,
    pat: /(график|диаграмм|визуализ|построй.*(граф|диагр)|chart|plot|visualiz|graph)/i,
    guide: "Выбери тип графика под данные и вопрос: линии — тренды, столбцы — сравнение, круг — доли. Предпочитай нативный блок ```chart с JSON {\"type\":\"bar|line|pie\",\"title\":\"…\",\"labels\":[\"…\"],\"series\":[{\"name\":\"…\",\"data\":[числа]}]} — он отрисуется графиком прямо в ответе; блок кода (matplotlib, Chart.js, ECharts) давай только если пользователь просит именно код. Подписи и единицы обязательны; не обрезай оси и не искажай пропорции, числа бери только из данных."
  },
  {
    name: "forecast_analyzer", ru: "Построение прогнозов на основе данных", en: "Builds forecasts from provided data",
    args: "{data, horizon?, method?}", exec: false,
    pat: /(прогноз|предскаж|спрогнозир|что будет.{0,25}через|forecast|predict)/i,
    guide: "Сначала опиши ряд и его горизонт, назови метод (тренд, скользящее среднее, экспоненциальное сглаживание, регрессия) и почему он подходит; дай прогноз с диапазоном неопределённости и явно отдели факты от экстраполяции. Предупреди о сезонности, выбросах и ненадёжности коротких рядов."
  },
  {
    name: "comparison_analyzer", ru: "Сравнение объектов, данных и характеристик", en: "Compares objects, data and characteristics",
    args: "{items, criteria?}", exec: false,
    pat: /(сравни|сопостав|чем отличается|разница между|различия|vs|versus|compar|pros and cons|за и против|плюсы и минусы)/i,
    guide: "Сравнивай по явным критериям в таблице: строки — объекты, столбцы — характеристики; отмечай одинаковые и различающиеся свойства, сильные стороны и компромиссы каждого варианта. Не смешивай факты с мнениями; если данных по критерию нет — пометь «нет данных», а не догадывайся."
  },
  {
    name: "language_detector", ru: "Определение языка текста", en: "Detects the language of a text",
    args: "{text}", exec: false,
    pat: /(какой язык|определи язык|на каком языке.{0,20}(написан|текст)|detect language|language detection|identif.{0,15}language)/i,
    guide: "Определи язык по устойчивым признакам — алфавит, диакритика, частотные слова, морфология — и укажи уверенность; для смешанных текстов перечисли все языки с примерными долями и фрагментами-примерами. Не путай похожие языки и письменности; вариант (диалект) отмечай, если он важен."
  },
  {
    name: "reasoning_engine", ru: "Многоэтапный анализ и логические выводы", en: "Multi-step reasoning and inference",
    args: "{task, premises?}", exec: false,
    pat: /(рассужд|логический вывод|цепочк.{0,15}рассужд|объясни.{0,15}(почему|логик)|chain of thought|reason.{0,15}(step|through))/i,
    guide: "Разложи задачу на шаги: что дано, что требуется, какие промежуточные выводы; веди рассуждение явно, с посылками и проверкой каждого перехода. Допущения помечай отдельно от фактов; в конце сверь вывод с исходным вопросом — если вывод не следует, скажи прямо."
  },
  {
    name: "pattern_detector", ru: "Обнаружение повторяющихся закономерностей", en: "Detects recurring patterns",
    args: "{data, scope?}", exec: false,
    pat: /(закономерн|паттерн|повторяемост|повторяющ|аномали|выброс|pattern|anomal|outlier|recurr)/i,
    guide: "Ищи закономерности систематически: повторяемость, периодичность, корреляции, аномалии и выбросы; для каждой назови признак, охват (сколько случаев) и контрпримеры. Отделяй настоящую закономерность от совпадения на малой выборке и формулируй проверяемые утверждения, а не общие слова."
  },
  {
    name: "decision_maker", ru: "Сравнение вариантов и помощь в решениях", en: "Weighs options and supports decisions",
    args: "{options, criteria?, priorities?}", exec: false,
    pat: /(что выбрать|какой.{0,15}(лучше|выбрать)|принять решение|помоги.{0,15}выбор|каков.{0,15}вариант|decision|which.{0,20}(choose|pick))/i,
    guide: "Преврати выбор в явную конструкцию: критерии, веса, варианты; сведи в сравнительную таблицу с плюсами и рисками каждого пути, назови развилки и что советуешь при каких приоритетах. Рекомендацию формулируй уверенно, но с условием — при каких данных она меняется."
  },
  {
    name: "problem_solver", ru: "Анализ проблем и поиск решений", en: "Analyzes problems and finds solutions",
    args: "{problem, constraints?, goal?}", exec: false,
    pat: /(проблема.{0,30}(реш|как)|не знаю как.{0,15}(быть|решить)|найди решение|возможные решения|поиск решений|solve the problem|solutions? to)/i,
    guide: "Начни с точной постановки: проблема, ограничения, критерий успеха; предложи 2–3 подхода с оценкой затрат и рисков, выбери лучший и дай пошаговый план с проверкой результата. Не прыгай к первому решению и укажи, как понять, что план не сработал."
  },
  {
    name: "research_assistant", ru: "Проведение исследований по заданной теме", en: "Conducts research on a topic",
    args: "{topic, depth?, questions?}", exec: false,
    pat: /(исслед|изучи тему|сделай обзор|подготовь обзор|research|in-depth (overview|review)|survey on)/i,
    guide: "Строй исследование: ключевые вопросы, что уже известно, где пробелы; данные подавай с источниками и датами, различай установленные факты, оценки и спорные моменты. Структура: обзор → детали по подтемам → выводы и открытые вопросы; источников не выдумывай."
  },
  {
    name: "knowledge_extractor", ru: "Извлечение ключевой информации из материалов", en: "Extracts key information from materials",
    args: "{material, fields?}", exec: false,
    pat: /(извлеки|вытащи.{0,20}(данные|факты|ключев|информацию)|ключевые (моменты|факты|данные)|key (points|facts|information|takeaways)|extract.{0,20}(information|entities|facts))/i,
    guide: "Извлекай сущности и связи: имена, даты, числа, места, термины и их отношения; подавай структурированно — список или JSON — с указанием, откуда взято. Своего знания не добавляй: если нужного в материале нет, пометь пробел, а не додумывай."
  },
  {
    name: "data_analyzer", ru: "Анализ данных и выявление закономерностей", en: "Analyzes data and surfaces insights",
    args: "{data, focus?}", exec: false,
    pat: /(анализ данных|проанализируй данны|данные.{0,20}(показывают|говорят)|что в данных|data analysis|analyze (the )?data|insights from)/i,
    guide: "Сначала опиши данные: объём, поля, типы, пропуски и выбросы; затем ключевые закономерности и отклонения с цифрами — средние, разброс, различия групп. Каждый вывод подкрепляй числом из данных; чего не хватает для строгого вывода, говори прямо."
  },
  {
    name: "text_analyzer", ru: "Анализ текста, структуры и содержания", en: "Analyzes text structure and content",
    args: "{text, focus?}", exec: false,
    pat: /(проанализируй текст|анализ текста|структура текста|разбери текст|analyze (the )?text|text analysis)/i,
    guide: "Разбирай текст по слоям: тема и основная мысль, структура и логика, стиль и тон, целевая аудитория; отметь сильные места и слабые — повторы, противоречия, неясности. Ключевые утверждения перечисли отдельно и цитируй дословно там, где разбираешь формулировки."
  },
  {
    name: "sentiment_analyzer", ru: "Определение эмоциональной окраски", en: "Detects sentiment and emotional tone",
    args: "{text, granularity?}", exec: false,
    pat: /(тонал|сентимент|эмоциональ|негатив|позитив.{0,20}текст|враждебн|sentiment|mood of the text|tone of (the|this))/i,
    guide: "Определи тональность по шкале (позитив/нейтрально/негативно) с уверенностью и по элементам: объект оценки, эмоции, ирония и сарказм; если мнения смешаны — дай разбор по фрагментам. Учитывай контекст и домен: резкость формулировки не всегда негатив к продукту целиком."
  },
  {
    name: "act_checker", ru: "Проверка достоверности утверждений", en: "Verifies claims for accuracy",
    args: "{claims, sources?}", exec: false,
    pat: /(правда ли|достоверн|проверь.{0,20}(факт|утвержд|правду|информацию)|фактчек|это правда|fact.?check|is it true|verify (the )?claim)/i,
    guide: "Проверяй утверждение по частям: что именно утверждается, какие есть подтверждения и опровержения, насколько надёжен источник; выдавай вердикт с уверенностью — подтверждено, спорно, опровергнуто, нет данных — и перечисли, что именно нашлось. Проверку не подменяй мнением."
  },
  {
    name: "logic_solver", ru: "Решение логических задач", en: "Solves logic puzzles",
    args: "{puzzle, format?}", exec: false,
    pat: /(логическ(ая|ую|ие) (задач|загадк|головоломк)|загадк|головоломк|геническ|logic puzzle|riddle|brain teaser)/i,
    guide: "Формализуй задачу: посылки, цели, ограничения — алгебра логики, таблицы истинности, силлогизмы, табличный метод; решай пошагово с проверкой каждого шага и перечисли все случаи, если их несколько. Ответ проверь подстановкой; если решений нет — покажи, где противоречие."
  },
  {
    name: "math_solver", ru: "Решение математических задач и уравнений", en: "Solves math problems and equations",
    args: "{problem, method?}", exec: false,
    pat: /(реши.{0,25}(уравнение|систему|неравенств|задачу)|уравнение|уравнения|неравенство|математическ|производн|интеграл|предел|solve.{0,25}(equation|system|inequality)|equation|math)/i,
    guide: "Запиши условие формально, назови метод решения и решай пошагово с промежуточными выкладками; проверь ответ обратной подстановкой или оценкой порядка. Числа и единицы держи точными; для длинных вычислений предложи проверку кодом, а не округляй молча."
  },
  {
    name: "calculator", ru: "Выполнение математических вычислений", en: "Performs precise calculations",
    args: "{expression, precision?}", exec: false,
    pat: /(посчитай|вычисли|сколько будет|сложи|умнож|раздели|процент от|calculate|compute)/i,
    guide: "Считай аккуратно: сохраняй порядок операций, единицы измерения и нужную точность; промежуточные шаги показывай коротко, итог — явно с единицами. Для длинных выражений дублируй вычисление кодом или калькулятором и не теряй знаки и скобки."
  },
  {
    name: "statistics_analyzer", ru: "Статистический анализ данных", en: "Statistical analysis of data",
    args: "{data, test?}", exec: false,
    pat: /(статистик|среднее|медиан|мода|дисперс|стандартное отклонен|корреляц|доверительн|statistic|correlation|std ?dev|variance)/i,
    guide: "Назови шкалы данных и подбери статистику под них: описательные меры, сравнение групп, корреляция — с проверкой на выбросы и размер выборки; значимость оценивай осторожно и не путай корреляцию с причинностью. Допущения и интервалы указывай явно."
  },
  {
    name: "trend_analyzer", ru: "Выявление тенденций и изменений в данных", en: "Identifies trends and changes in data",
    args: "{data, window?}", exec: false,
    pat: /(тренд|тенденц|динамика|как меняется|рост.{0,15}падение|за последний|от года к году|trend|over time|year over year)/i,
    guide: "Отдели тренд от шума: сглаживание, скользящие окна, сезонность и точки перелома; направление и силу изменения показывай в цифрах — проценты, темпы роста, а не на глаз. Предупреждай, когда данных мало для вывода о тренде, и не экстраполируй далеко за горизонт наблюдений."
  },
];

export const CODE_SKILLS_BY_NAME = Object.fromEntries(CODE_SKILLS.map(function (s) { return [s.name, s]; }));
export const CODE_SKILL_NAMES = CODE_SKILLS.map(function (s) { return s.name; });

// Планировщику показываем только исполняемые умения: остальные подключаются автоматически
// по смыслу запроса и не требуют отдельного раунда вызовов.
export const CODE_SKILLS_DOC = CODE_SKILLS.filter(function (s) { return s.exec; })
  .map(function (s) { return "- " + s.name + " " + s.args + " — " + s.ru + "."; }).join("\n");

const CODE_SIGNAL = /```|\b(def|function|class|import|const|let|var|async|await|return|print|select|from|where|create table)\b|код|скрипт|программ|функц|алгоритм|компил|переменн|класс|python|javascript|\bjs\b|typescript|\bts\b|sql|json|html|css|regex|регулярн|git|api|зависимост|вёрстк|разметк|коммит|ветк|баг|рефактор|pdf|docx|xlsx|csv|tsv|zip|excel|эксел|эксель|ворд|документ|документа|файл|файлов|таблиц|архив|дубликат|конвертир|переведи документ|краткое содержание|резюме документаb|прогноз|тренд|тенденц|динамика|статистик|корреляц|закономерн|аномали|выброс|паттерн|сентимент|тонал|эмоциональ|фактчек|достоверн|правда ли|логическ|загадк|головоломк|уравнение|неравенство|математ|производн|интеграл|вычисли|посчитай|сколько будет|график|диаграмм|визуализ|анализ данных|проанализируй|сравни|чем отличается|плюсы и минусы|за и против|исслед|изучи тему|извлеки|ключевые моменты|analyze|forecast|trend|pattern|sentiment|fact.?check|logic puzzle|equation|calculate|statistics|visualization/i;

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
