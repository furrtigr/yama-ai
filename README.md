# Yama Ai v1.9.30 Beta

Мобильное PWA «Yama Ai — личный агент»: чат с автовыбором модели, потоковые ответы, агентный живой цикл с планом и 131 умением, включая кодовые специализации, веб-поиск с видимой плашкой и списком источников, картинки и фото, серверный голос (Whisper + TTS), серверная память чатов в D1 и синхронизация по коду между устройствами.

- Основной сайт: https://yama-ai.pages.dev
- Зеркало: https://furrtigr.github.io/yama-ai/
- Запасной адрес API: https://yama-api.yamatayga.workers.dev (тот же Worker-код и база; зеркало переключается на него само, если основной адрес недоступен из сети)

## Устройство

- Интерфейс — один файл `index.html` + `css/markdown.css`, `js/api.js`, `js/markdown.js` и PWA-обвязка (`sw.js`, `manifest.webmanifest`).
- Сервер — Cloudflare Pages Functions в `functions/api/*` на общей логике `server/*`, база D1 (`yama-ai`) и Workers AI для эмбеддингов. Тот же код на запасном адресе — Worker в `worker/` (деплоится отдельно, `worker/wrangler.toml`).
- Соединение с API прогревается на старте (`/health` + preconnect в `<head>`), зеркало на GitHub Pages автопереключается между адресами API (`js/api.js`).
- Обновления: проверка `version.json` каждые 30 секунд; при залипании — жёсткое обновление со сбросом SW и кэшей. Диалог «Что нового» показывает все пропущенные версии сразу.
- Деплой: push в `main` → GitHub Actions (тесты-гейт → штамп сборки → Cloudflare Pages). Ручной деплой Pages: `wrangler pages deploy . --project-name yama-ai --branch main`; Worker: `wrangler deploy --config worker/wrangler.toml`.

Устройство проекта и правила выпуска — в `PLAN.md`, история версий — в `REVIEW.md`, идеи развития — в `IDEAS.md`.
