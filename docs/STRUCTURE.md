# ComposeVC — project structure

## Commands
- `npm start` — launch the desktop app (scripts/start-desktop.sh: proxy health check, logs in ~/.local/state/composevc)
- `npm run app` — build the renderer and start Electron
- `npm run dev` / `npm run dev:app` — Vite dev server / dev app
- `npm run typecheck` — `tsc --noEmit`
- `npm test` — every `tests/**/*.test.{cjs,mjs}` in its own process (`npm test -- skills` filters by path)
- `npm run check` — typecheck + tests
- `npm run dist` — package a release

## Renderer (`src/`)
| Folder | What lives there |
| --- | --- |
| `app/` | App shell: `App.tsx`, `AppShell.tsx` (mode switching), `AppRoot.tsx`, `i18n.ts`, `titlebar/` |
| `modes/` | Mode registry and lazy entries (Coding, Studio, Proxy, Profile) |
| `features/chat/` | `panel/` chat panel, `slot/` one chat slot (sessions, runs, queue, `use-panel-levers.ts`), `ui/` composer widgets |
| `features/coding/` | Coding workspace (`workspace/`), side dock, git, status bar, aside widgets |
| `features/hub/` | Hub screen, back button, backgrounds |
| `features/proxy/`, `features/runner/`, `features/studio/`, `features/clifast/` | One folder per mode/tool; `workspace/` holds the big screen, `lib/` pure helpers |
| `features/settings/`, `features/prompts/`, `features/mcp/`, `features/skills/` | Modals and panels for those areas |
| `features/{kernel,devinspector,memory-graph,mini-agents,profile,web-engine}/` | Remaining features |
| `shared/` | Reusable UI (markdown renderer, tooltip) |
| `styles/` | `index.css` entry, `base/` global layers, themes |
| `types/` | Shared types (`index.ts`), `global.d.ts` + `global/` (the `window.lopster` bridge types) |
| `core/`, `modules/` | Module/kernel system loaded via `import.meta.glob` |
| `utils/` | Small pure helpers |

## Main process (`electron/`)
| Folder | What lives there |
| --- | --- |
| `main.cjs`, `main/` | Entry point and its IPC/window setup, loaded in order by `main.cjs` |
| `preload.cjs` | The `window.lopster` bridge |
| `agent/` | Agent loop (`loop/`), system prompt (`context.cjs`, `prompts/`), subagents, compaction, memory, chat run registry |
| `tools/` | Agent tools and their registry |
| `proxy/` | Local model proxy: `ipc/` handlers, `pipeline/`, providers, OAuth |
| `skills/` | Skills service (`service/`), install, store |
| `storage/` | Small JSON stores (ui state, settings, usage, prompts, ...) |
| `profile/`, `system/`, `mcp/`, `code-impact/` | Profile data; telemetry/updater/git/backups; MCP; code-impact engine |
| `runners/`, `cliFast/`, `studio/`, `verify/`, `globalMemory/`, `tor/`, ... | One folder per subsystem |
| `runtimeMain.cjs`, `runtimeApp.cjs`, `workerPool*.cjs`, `localAgentMcp.cjs` | Stay at the root: resolved by path from scripts/builder |

## Tests (`tests/`)
- `architecture/imports.test.cjs` — every relative import in src/electron/tests/scripts resolves
- `architecture/electron-load.test.cjs` — every main-process module loads with a stubbed `electron`
- `agent/`, `prompts/`, `tools/`, `skills/`, `proxy/`, `runner/`, ... — behaviour tests per area

## Rules
- A `workspace/` screen owns async orchestration, subscriptions, state and IPC; child views get data and callbacks via props and never import the workspace back.
- New code goes into the feature/domain folder it belongs to; no new `*-parts/part-NN-*` files.
- Moving a file: update imports, then `npm run check` (the import and load tests catch broken paths).
- Remove dead code with the change that makes it dead.
