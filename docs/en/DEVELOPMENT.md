# Development

**English** · [Русский](../ru/DEVELOPMENT.md) · [← README](../../README.md)

## Setup

```bash
git clone https://github.com/youry-sh/ComposeVC.git
cd ComposeVC
npm ci
npm run app
```

Node.js 22+ (CI uses 24). On Windows install the Visual Studio Build Tools ("Desktop development with C++") for native modules such as `node-pty`.

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm run app` | build the renderer and start Electron |
| `npm run dev:app` | Vite dev server with hot reload + Electron |
| `npm start` | desktop launcher script (proxy health check, logs in `~/.local/state/composevc`) |
| `npm run typecheck` | `tsc --noEmit -p .` |
| `npm test` | every `tests/**/*.test.{cjs,mjs}` in its own process; `npm test -- updater` filters by path |
| `npm run check` | typecheck + tests |
| `npm run dist` / `npm run dist:linux` | local installer / AppImage into `release/` |

## Layout

| Path | What |
| --- | --- |
| `src/` | React renderer: app shell, Hub, workspaces (`features/*`), styles |
| `electron/` | main process: agent loop, tools, proxy, MCP, runners, updater, IPC |
| `electron/preload.cjs` | the `window.lopster` bridge |
| `tests/` | Node tests (no browser needed) |
| `scripts/` | packaging, release version, test runner |
| `mcp-agent/` | optional local coding agent (Python) |
| `.github/workflows/` | `ci.yml` (checks) and `release.yml` (manual release) |
| `docs/` | this documentation, artwork, screenshots |

Detailed map: [docs/STRUCTURE.md](../STRUCTURE.md).

## Keeping the repo clean

The repository is **public**. `.gitignore` already excludes:

- `node_modules/`, `dist/`, `release/`, `release-assets/`, caches, coverage;
- `.env*` (except `.env.example`), keys and certificates, token files, `updater.json`;
- everything the IDE writes into a project while you work: `.lopster/`, `.composevc/`, `.agent-memory/`, `.backup/`, SQLite/JSONL stores;
- `mcp-agent` runtime (`.env`, `.venv`, `audit.log`, pid/url files);
- logs, editor folders, OS junk.

Before a big commit, `git status` is the last check: if a file looks personal, add it to `.gitignore` instead of committing.

## Tests for the updater

- `tests/updater/updater.test.cjs` — main-process state machine with a fake electron-updater (check, download, install, cache recovery, AppImage/manual, throttling).
- `tests/updater/update-ui.test.cjs` — view model, store, rendered Hub pill / panel.
- `tests/updater/release-pipeline.test.cjs` — version resolution and workflow/builder config.
