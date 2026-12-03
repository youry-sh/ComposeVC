<div align="center">

<img src="docs/assets/banner.svg" alt="ComposeVC — AI IDE" width="100%"/>

<h3>An AI IDE built around one calm Hub and five focused workspaces.</h3>

<p>
  <a href="https://github.com/youry-sh/ComposeVC/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/youry-sh/ComposeVC?style=for-the-badge&label=release&color=ffb27a&labelColor=0d0c16"></a>
  <a href="https://github.com/youry-sh/ComposeVC/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/youry-sh/ComposeVC/ci.yml?branch=main&style=for-the-badge&label=ci&labelColor=0d0c16"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/windows%20%C2%B7%20linux-b49cff?style=for-the-badge&labelColor=0d0c16&label=platforms">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/youry-sh/ComposeVC?style=for-the-badge&color=6d6890&labelColor=0d0c16"></a>
</p>

<p>
  <b>English</b> · <a href="README.ru.md">Русский</a>
  &nbsp;|&nbsp;
  <a href="#-download">Download</a> ·
  <a href="#-workspaces">Workspaces</a> ·
  <a href="#-the-indicator">Indicator</a> ·
  <a href="#-auto-updates">Auto-updates</a> ·
  <a href="#-build-from-source">Build</a> ·
  <a href="docs/en/RELEASES.md">Releases guide</a>
</p>

</div>

<img src="docs/assets/divider.svg" width="100%" alt=""/>

<p align="center">
  <img src="docs/assets/screenshots/hub.png" alt="ComposeVC Hub" width="92%"/>
  <br/><sub><b>The Hub.</b> Every workspace hangs on the constellation; the ones that are running glow.</sub>
</p>

## ✦ Why ComposeVC

- **One Hub, no tab soup.** Coding, terminal, studio, proxy and profile live as stars on one screen. Open what you need, the rest stays dark.
- **Agents that actually work in parallel.** Every write-capable sub-agent gets its own private copy of the project (a git worktree), and the result is merged back file by file. Clashes are saved as a patch instead of silently overwriting your code.
- **Memory you control.** Shared memory across chats, a ring-shaped memory graph, per-chat levers for memory time, skills and auto-compilation right in the input box.
- **Your models, your keys.** A built-in local proxy routes any provider (OpenAI-compatible, OAuth logins, custom endpoints) and exposes MCP connectors with retries and headers.
- **Ships itself.** Windows installer + Linux AppImage built by GitHub Actions, and the app updates itself from GitHub Releases.

## ⬇ Download

| System | File | How |
| --- | --- | --- |
| **Windows 10/11 x64** | `ComposeVC-Setup-<version>-x64.exe` | Run the installer. |
| **Linux x64** | `ComposeVC-<version>-x86_64.AppImage` | `chmod +x ComposeVC-*.AppImage && ./ComposeVC-*.AppImage` |

👉 **[Latest release](https://github.com/youry-sh/ComposeVC/releases/latest)** — both builds update themselves after that.

> The installer is not code-signed yet, so Windows SmartScreen may ask "Run anyway" on the first install.

## ◈ Workspaces

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/coding.png" alt="Coding"/><br/><b>Coding</b> — multi-chat AI coding: agents with tools, parallel sub-agents in isolated worktrees, shared memory, skills, runners on a schedule, git panel and memory graph.</td>
    <td width="50%"><img src="docs/assets/screenshots/cli-fast.png" alt="Cli-fast"/><br/><b>Cli-fast</b> — a fast terminal workspace with real PTYs and an agent next to the shell.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/studio.png" alt="Studio"/><br/><b>Studio</b> — projects, design and media tasks with their own chat and task queue.</td>
    <td width="50%"><img src="docs/assets/screenshots/proxy.png" alt="Proxy"/><br/><b>Proxy</b> — one local endpoint for every model: providers, keys, OAuth, custom models, MCP local agents.</td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/assets/screenshots/profile.png" alt="Profile" width="70%"/><br/><b>Profile</b> — usage, runtime, history and stats in one place.</td>
  </tr>
</table>

## ✺ The indicator

<p align="center"><img src="docs/assets/indicator.svg" alt="ComposeVC thinking indicator" width="600"/></p>

While an agent works you do not get a spinner — you get a **binary star**. Eight arms of `0 1 1 0 * ·` grow out of a glowing core:

| Signal | Meaning |
| --- | --- |
| **Brightness wave** running from the core outwards | tokens are streaming right now |
| **Glints** drifting away from the core | tool calls in flight (rare, slow, small — never noisy) |
| **Threads** of pixel squares in the Hub | which workspaces are alive |
| Calm, dim star | the agent is waiting, nothing is wrong |

The same visual language runs through the Hub: tabs are stars, live tabs are connected by pixel chains with the same brightness wave.

## ⟳ Auto-updates

<p align="center"><img src="docs/assets/update-flow.svg" alt="Release and auto-update flow" width="100%"/></p>

1. A new release is published on GitHub (see [the releases guide](docs/en/RELEASES.md)).
2. Every installed copy checks the feed on launch, every 5 minutes, and when the window gets focus.
3. A toast slides in: **"Update available"**, and the pill next to the **COMPOSEVC** wordmark in the Hub lights up.
4. Hover the pill: a translucent panel shows the version jump, release notes and progress.
5. Click **Update** → the download runs with a progress bar → ComposeVC restarts on the new version.

Nothing is downloaded or installed without that click. A broken download cache is wiped and retried automatically, network hiccups never leave the app in an error state, and the AppImage replaces itself in place. Details: [docs/en/RELEASES.md](docs/en/RELEASES.md#how-the-app-updates).

## 🛠 Build from source

Requirements: **Node.js 22+**, git. On Windows the native modules need the "Desktop development with C++" build tools.

```bash
git clone https://github.com/youry-sh/ComposeVC.git
cd ComposeVC
npm ci
npm run app          # build the UI and start Electron
```

| Command | What it does |
| --- | --- |
| `npm run dev:app` | Vite dev server + Electron |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | every `tests/**/*.test.{cjs,mjs}` in its own process |
| `npm run check` | typecheck + tests |
| `npm run dist` | Windows installer → `release/` |
| `npm run dist:linux` | Linux AppImage → `release/` |

More: [docs/en/DEVELOPMENT.md](docs/en/DEVELOPMENT.md) · project map: [docs/STRUCTURE.md](docs/STRUCTURE.md).

## 🚀 Releasing (maintainer)

**Actions → Release → Run workflow**, type a version (`1.2.0`, or leave empty for the next patch) and press **Run**. The workflow tests the code, builds both platforms and publishes the release; users get the update within minutes. Full guide: [docs/en/RELEASES.md](docs/en/RELEASES.md).

## 🔒 Security & privacy

- API keys, tokens and project data stay on your machine (in the app's user-data folder); nothing secret ships in the app or the repo.
- The release workflow runs only manually and only for the repository owner, with a read-only token everywhere except the final publish step.
- Updates come only from this repository's GitHub Releases over HTTPS, checked with SHA-512 by electron-updater.

## 📄 License

[MIT](LICENSE)

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>
<p align="center"><sub>COMPOSE<b>VC</b> · made with a lot of late nights</sub></p>
