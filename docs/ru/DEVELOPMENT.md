# Разработка

[English](../en/DEVELOPMENT.md) · **Русский** · [← README](../../README.ru.md)

## Подготовка

```bash
git clone https://github.com/youry-sh/ComposeVC.git
cd ComposeVC
npm ci
npm run app
```

Node.js 22+ (в CI — 24). На Windows для нативных модулей вроде `node-pty` нужны Visual Studio Build Tools («Desktop development with C++»).

## Команды на каждый день

| Команда | Что делает |
| --- | --- |
| `npm run app` | собрать интерфейс и запустить Electron |
| `npm run dev:app` | Vite dev-сервер с горячей перезагрузкой + Electron |
| `npm start` | скрипт запуска десктопа (проверка прокси, логи в `~/.local/state/composevc`) |
| `npm run typecheck` | `tsc --noEmit -p .` |
| `npm test` | все `tests/**/*.test.{cjs,mjs}`, каждый в своём процессе; `npm test -- updater` — фильтр по пути |
| `npm run check` | типы + тесты |
| `npm run dist` / `npm run dist:linux` | локальный установщик / AppImage в `release/` |

## Структура

| Путь | Что там |
| --- | --- |
| `src/` | интерфейс на React: оболочка, Хаб, пространства (`features/*`), стили |
| `electron/` | main-процесс: цикл агента, инструменты, прокси, MCP, ранеры, обновления, IPC |
| `electron/preload.cjs` | мост `window.lopster` |
| `tests/` | тесты на Node (браузер не нужен) |
| `scripts/` | сборка, версия релиза, запуск тестов |
| `mcp-agent/` | необязательный локальный агент (Python) |
| `.github/workflows/` | `ci.yml` (проверки) и `release.yml` (ручной релиз) |
| `docs/` | эта документация, графика, скриншоты |

Подробная карта: [docs/STRUCTURE.md](../STRUCTURE.md).

## Чтобы ничего не утекло

Репозиторий **публичный**. `.gitignore` уже исключает:

- `node_modules/`, `dist/`, `release/`, `release-assets/`, кэши, coverage;
- `.env*` (кроме `.env.example`), ключи и сертификаты, файлы с токенами, `updater.json`;
- всё, что IDE пишет в проект во время работы: `.lopster/`, `.composevc/`, `.agent-memory/`, `.backup/`, базы SQLite/JSONL;
- рантайм `mcp-agent` (`.env`, `.venv`, `audit.log`, pid/url-файлы);
- логи, папки редакторов, мусор ОС.

Перед большим коммитом последняя проверка — `git status`: если файл выглядит личным, добавьте его в `.gitignore`, а не в коммит.

## Тесты обновлений

- `tests/updater/updater.test.cjs` — логика main-процесса с поддельным electron-updater (проверка, загрузка, установка, восстановление кэша, AppImage/ручной режим, троттлинг).
- `tests/updater/update-ui.test.cjs` — модель отображения, store, отрисовка кнопки Хаба и панели.
- `tests/updater/release-pipeline.test.cjs` — расчёт версии и конфиги workflow/сборщика.
