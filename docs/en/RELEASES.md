# Releases & auto-updates

**English** · [Русский](../ru/RELEASES.md) · [← README](../../README.md)

## Ship a new version

1. Commit and push your changes to `main`:
   ```bash
   git add -A && git commit -m "what changed" && git push
   ```
2. GitHub → **Actions** → **Release** → **Run workflow**.
3. Fill in:

   | Field | Value |
   | --- | --- |
   | **Version** | `1.2.0` (or `v1.2.0`). Empty or `patch` → `1.0.0 → 1.0.1`; `minor` → `1.1.0`; `major` → `2.0.0` |
   | **Notes** | one line for the release page (optional) |
   | **Pre-release** | only for the beta channel |

4. **Run workflow**. In about 10–20 minutes release `v1.2.0` appears with:
   - `ComposeVC-Setup-1.2.0-x64.exe` + `latest.yml` (Windows)
   - `ComposeVC-1.2.0-x86_64.AppImage` + `latest-linux.yml` (Linux)
5. Done. Installed copies pick it up within minutes.

### What the workflow does

| Job | Runner | What |
| --- | --- | --- |
| **Version + tests** | Ubuntu | validates the version (format, not taken, newer than the last tag), `npm ci`, `tsc`, all tests |
| **Build Windows** | Windows | sets the version in `package.json`, `node scripts/package-dist.mjs` → NSIS installer |
| **Build Linux** | Ubuntu | same with `--linux` → AppImage |
| **Publish release** | Ubuntu | collects the files, checks both `latest*.yml` feeds exist, creates GitHub Release `v<version>` |

If any job fails, no release is created and users get nothing.

### Workflow security

- **Manual only** (`workflow_dispatch`): no push, pull request or fork triggers.
- **Owner only**: `github.actor == github.repository_owner`; anyone else's run is skipped.
- **Read-only token** by default; write access exists only in the final publish job.
- **No custom secrets**: the built-in `GITHUB_TOKEN` is enough.
- The version is passed through an environment variable and validated with a strict regex, so it cannot inject commands.

> The repository is public, so Actions logs are public too. That can't be turned off for a public repo, which is why nothing secret ever goes into them.

## How the app updates

```
launch ─▶ check ─▶ every 5 min + on window focus (at most every 2 min)
             │
             ▼
   newer version? ── no ──▶ "Latest version"
             │ yes
             ▼
   "Update available" toast + pill next to COMPOSEVC in the Hub
             │ click "Update"
             ▼
   download (progress, MB, speed) ─▶ install ─▶ restart
```

- **Where:** the pill right of the **COMPOSEVC** wordmark in the Hub. Hover it for a translucent panel with the current and new version, release notes, progress and actions; click to pin.
- **Toast:** shows in every workspace. "Later" hides it for that version; a newer version shows it again. During download and install it stays visible.
- **Windows:** silent NSIS install, the app reopens by itself.
- **Linux AppImage:** the file is replaced in place and relaunched.
- **Linux not from an AppImage** (e.g. an unpacked folder): the update is announced, the button opens the release page.
- **Dev mode** (`npm run app`): checks are off, the pill shows "dev".

### Robustness

| Situation | Behaviour |
| --- | --- |
| Offline during a background check | silent, no error; an announced update stays |
| Offline during a manual check | short reason: "No connection to GitHub" |
| Broken download cache (checksum) | `composevc-updater/pending` is wiped and the download retried once |
| Double click on "Update" | one download, one install |
| Poll during a download | skipped, progress is kept |
| GitHub rate limit | "GitHub is limiting requests — will retry later" |
| Release without `latest-linux.yml` | "No published release for this system yet" |

Code: `electron/system/updater.cjs` (logic), `src/features/updates/` (Hub pill, panel, toast). Tests: `tests/updater/`.

### Settings

`<user data>/updater.json`:

```json
{ "channel": "latest", "autoCheck": true }
```

`channel: "beta"` also accepts pre-releases. No tokens needed: the repository is public.

## Local builds (no release)

```bash
npm run dist         # Windows → release/ComposeVC-Setup-<v>-x64.exe
npm run dist:linux   # Linux   → release/ComposeVC-<v>-x86_64.AppImage
```

Local builds never publish (`--publish never`).
