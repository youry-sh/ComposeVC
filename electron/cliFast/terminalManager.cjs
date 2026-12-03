"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { BrowserWindow } = require("electron");
const { ensureLinuxBrowserHelper } = require("./linuxBrowser.cjs");
const { CLI_AGENTS_CATALOG } = require("./agentsCatalog.cjs");
const { appTelemetry } = require("../system/appTelemetry.cjs");
const { guardConsoleListFork } = require("./ptyKill.cjs");

let pty = null;
try {
  pty = require("node-pty");
} catch (err) {
  console.warn("[cli-fast] node-pty unavailable, will use spawn fallback:", err?.message || err);
}

const DEFAULT_TERMINAL_COUNT = 9;
const MAX_SCROLLBACK_CHARS = 80_000;
const STATE_FILE_NAME = "cli-fast-state.json";

function buildEnhancedPath(baseEnv) {
  const isWin = process.platform === "win32";
  const sep = isWin ? ";" : ":";
  const home = os.homedir();
  const current = String(baseEnv.PATH || baseEnv.Path || "");
  const extra = isWin
    ? [
        path.join(home, ".local", "bin"),
        path.join(home, ".cargo", "bin"),
        path.join(home, "AppData", "Roaming", "npm"),
        path.join(home, "AppData", "Local", "Programs", "Python", "Python312", "Scripts"),
        path.join(home, "AppData", "Local", "Programs", "Python", "Python312"),
        path.join(home, "AppData", "Local", "Microsoft", "WinGet", "Links"),
        path.join(home, "go", "bin"),
      ]
    : [
        path.join(home, ".local", "bin"),
        path.join(home, ".npm-global", "bin"),
        path.join(home, ".cargo", "bin"),
        path.join(home, ".opencode", "bin"),
        path.join(home, ".cursor", "bin"),
        path.join(home, "go", "bin"),
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
      ];

  const existingParts = current.split(sep).filter(Boolean);
  const seen = new Set(existingParts.map((p) => (isWin ? p.toLowerCase() : p)));
  const merged = [...existingParts];
  for (const dir of extra) {
    const key = isWin ? dir.toLowerCase() : dir;
    if (!seen.has(key) && fs.existsSync(dir)) {
      seen.add(key);
      merged.push(dir);
    }
  }
  return merged.join(sep);
}

function resolveShell() {
  if (process.platform === "win32") {
    const candidates = [
      path.join(process.env.ProgramFiles || "C:\\Program Files", "PowerShell", "7", "pwsh.exe"),
      path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      process.env.COMSPEC || "cmd.exe",
    ];
    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) {
        const lower = candidate.toLowerCase();
        if (lower.endsWith("pwsh.exe") || lower.endsWith("powershell.exe")) {
          return { file: candidate, args: ["-NoLogo"] };
        }
        return { file: candidate, args: [] };
      }
    }
    return { file: "cmd.exe", args: [] };
  }

  const candidates = [process.env.SHELL, "/bin/zsh", "/bin/bash", "/bin/sh"].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { file: candidate, args: ["-i"] };
    }
  }
  return { file: "/bin/sh", args: [] };
}

function safeCwd(dir) {
  if (dir && typeof dir === "string") {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
    } catch {
      /* ignore */
    }
  }
  return os.homedir();
}

function readLiveProcessCwd(pid) {
  if (!pid || process.platform !== "linux") return null;
  try {
    const target = fs.readlinkSync(`/proc/${pid}/cwd`);
    if (target && fs.existsSync(target)) return target;
  } catch {
    /* ignore */
  }
  return null;
}

function stripAnsi(str) {
  return String(str || "")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

function matchAgentToken(token) {
  if (!token) return null;
  const clean = String(token).trim().toLowerCase().replace(/^["']|["']$/g, "");
  if (!clean || clean.startsWith("-")) return null;
  const base = clean.replace(/^.*[\\/]/, "").replace(/\.(exe|cmd|bat|ps1|js|mjs|cjs)$/i, "");
  for (const agent of CLI_AGENTS_CATALOG) {
    if (
      agent.binaries.some((b) => b.toLowerCase() === base) ||
      agent.runCmd.toLowerCase() === base
    ) {
      return agent;
    }
    // Check full path / npm package name in cmdline (e.g. @anthropic-ai/claude-code, @openai/codex)
    if (clean.includes(`/${agent.id}`) || clean.includes(`\\${agent.id}`)) {
      return agent;
    }
  }
  if (clean.includes("claude-code")) return CLI_AGENTS_CATALOG.find((a) => a.id === "claude-code") || null;
  if (clean.includes("openai/codex") || clean.includes("@openai/codex")) return CLI_AGENTS_CATALOG.find((a) => a.id === "codex-cli") || null;
  if (clean.includes("gemini-cli")) return CLI_AGENTS_CATALOG.find((a) => a.id === "gemini-cli") || null;
  if (clean.includes("opencode")) return CLI_AGENTS_CATALOG.find((a) => a.id === "opencode") || null;
  if (clean.includes("aider")) return CLI_AGENTS_CATALOG.find((a) => a.id === "aider") || null;
  if (clean.includes("qwen-code")) return CLI_AGENTS_CATALOG.find((a) => a.id === "qwen-code") || null;
  if (clean.includes("github/copilot")) return CLI_AGENTS_CATALOG.find((a) => a.id === "github-copilot-cli") || null;
  if (clean.includes("roocode")) return CLI_AGENTS_CATALOG.find((a) => a.id === "roo-code") || null;
  if (clean.includes("pi-coding-agent")) return CLI_AGENTS_CATALOG.find((a) => a.id === "pi-coding-agent") || null;
  if (clean.includes("charmland/crush")) return CLI_AGENTS_CATALOG.find((a) => a.id === "crush") || null;
  if (clean.includes("sourcegraph/amp")) return CLI_AGENTS_CATALOG.find((a) => a.id === "amp") || null;
  if (clean.includes("augmentcode")) return CLI_AGENTS_CATALOG.find((a) => a.id === "augment-cli") || null;
  if (clean.includes("jetbrains/junie")) return CLI_AGENTS_CATALOG.find((a) => a.id === "junie-cli") || null;
  if (clean.includes("replit/cli")) return CLI_AGENTS_CATALOG.find((a) => a.id === "replit-agent") || null;
  if (clean.includes("continuedev/cli")) return CLI_AGENTS_CATALOG.find((a) => a.id === "continue-cli") || null;
  if (clean.includes("open-interpreter")) return CLI_AGENTS_CATALOG.find((a) => a.id === "open-interpreter") || null;
  if (clean.includes("mistral-vibe")) return CLI_AGENTS_CATALOG.find((a) => a.id === "mistral-vibe") || null;
  if (clean.includes("openhands")) return CLI_AGENTS_CATALOG.find((a) => a.id === "openhands") || null;
  if (clean.includes("hermes-agent")) return CLI_AGENTS_CATALOG.find((a) => a.id === "hermes-agent") || null;
  if (clean.includes("trae-agent")) return CLI_AGENTS_CATALOG.find((a) => a.id === "trae-agent") || null;
  if (clean.includes("tabby-agent")) return CLI_AGENTS_CATALOG.find((a) => a.id === "tabby-cli") || null;
  return null;
}

function detectAgentByCommandLine(line) {
  const parts = String(line || "").trim().split(/\s+/);
  for (const part of parts) {
    if (!part) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(part)) continue; // skip ENV=val
    const clean = part.toLowerCase();
    if (["sudo", "env", "npx", "bunx", "pnpx", "uvx", "node", "python", "python3", "exec"].includes(clean)) {
      continue;
    }
    const found = matchAgentToken(part);
    if (found) return found;
    break;
  }
  return null;
}

function readLinuxDescendantPids(rootPid, maxDepth = 4) {
  const result = [];
  const visited = new Set([rootPid]);
  const queue = [{ pid: rootPid, depth: 0 }];
  while (queue.length > 0) {
    const { pid, depth } = queue.shift();
    if (depth >= maxDepth) continue;
    try {
      const taskDir = `/proc/${pid}/task`;
      if (!fs.existsSync(taskDir)) continue;
      for (const tid of fs.readdirSync(taskDir)) {
        const childrenFile = `${taskDir}/${tid}/children`;
        if (!fs.existsSync(childrenFile)) continue;
        const raw = fs.readFileSync(childrenFile, "utf8").trim();
        if (!raw) continue;
        for (const numStr of raw.split(/\s+/)) {
          const childPid = Number(numStr);
          if (!childPid || visited.has(childPid)) continue;
          visited.add(childPid);
          result.push(childPid);
          queue.push({ pid: childPid, depth: depth + 1 });
        }
      }
    } catch {
      /* process may exit mid-scan */
    }
  }
  return result;
}

function detectLinuxRunningAgent(rootPid) {
  if (!rootPid || process.platform !== "linux") return { supported: false, agent: null };
  const pids = readLinuxDescendantPids(rootPid, 4);
  for (const childPid of pids) {
    try {
      const comm = fs.readFileSync(`/proc/${childPid}/comm`, "utf8").trim();
      const byComm = matchAgentToken(comm);
      if (byComm) return { supported: true, agent: byComm };

      const cmdRaw = fs.readFileSync(`/proc/${childPid}/cmdline`, "utf8");
      if (cmdRaw) {
        const args = cmdRaw.split("\0").filter(Boolean);
        for (const arg of args) {
          const byArg = matchAgentToken(arg);
          if (byArg) return { supported: true, agent: byArg };
        }
      }
    } catch {
      /* ignore exited child */
    }
  }
  return { supported: true, agent: null };
}

function detectAgentByOutput(cleanText) {
  if (!cleanText) return null;
  const rules = [
    ["claude-code", /\bClaude Code\b/i],
    ["codex-cli", /\bOpenAI Codex\b|\bcodex-cli\b/i],
    ["gemini-cli", /\bGemini CLI\b|\bGoogle Gemini\b/i],
    ["opencode", /\bOpenCode\b/i],
    ["github-copilot-cli", /\bGitHub Copilot\b/i],
    ["cursor-cli", /\bCursor Agent\b/i],
    ["kimi-code", /\bKimi Code\b|\bKimi CLI\b/i],
    ["qwen-code", /\bQwen Code\b/i],
    ["aider", /\bAider v?\d/i],
    ["cline-cli", /\bCline\b.*CLI/i],
    ["roo-code", /\bRoo Code\b/i],
    ["goose", /\bGoose\b.*agent/i],
    ["openhands", /\bOpenHands\b/i],
    ["aider", /^aider>\s*$/m],
  ];
  for (const [id, rx] of rules) {
    if (rx.test(cleanText)) {
      return CLI_AGENTS_CATALOG.find((a) => a.id === id) || null;
    }
  }
  return null;
}

function detectBlockedPattern(cleanText) {
  return (
    /(?:allow|approve|confirm|proceed|continue|overwrite|permission|authorize)\s*\??\s*(?:\[(?:y\/n|Y\/n|y\/N)\]|\(y\/n\))/i.test(cleanText) ||
    /\b(?:Do you want to|Would you like to|Waiting for authentication|Press Enter to|Enter to confirm|Select an option|Allow this action|Approve tool)\b/i.test(cleanText)
  );
}

function detectErrorPattern(cleanText) {
  return /\b(?:Error:|ERR_|FATAL|Traceback \(most recent call last\)|UnhandledPromiseRejection|Failed to start)\b/i.test(cleanText);
}

function extractLastMeaningfulLine(cleanText) {
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && !/^[─━═\-╭╰│┌└]+$/.test(l));
  if (lines.length === 0) return "";
  return lines[lines.length - 1].slice(0, 120);
}

function makeTerminalRecord(title, cwd) {
  return {
    id: `term-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
    title: title || "Terminal",
    cwd: safeCwd(cwd),
    scrollback: "",
  };
}

function makeDefaultTerminals(count = DEFAULT_TERMINAL_COUNT) {
  const home = os.homedir();
  const list = [];
  for (let i = 1; i <= count; i += 1) {
    list.push({
      id: `term-${Date.now().toString(36)}-${i}-${crypto.randomBytes(2).toString("hex")}`,
      title: `Terminal ${i}`,
      cwd: home,
      scrollback: "",
    });
  }
  return list;
}

class CliFastTerminalManager {
  constructor() {
    this.app = null;
    this.statePath = null;
    this.loaded = false;
    this.saveTimer = null;
    /** @type {Array<{ id: string, name: string, iconSeed: number, terminals: Array<{ id: string, title: string, cwd: string, scrollback: string }> }>} */
    this.workspaces = [];
    this.activeWorkspaceId = "ws-1";
    /** Active runtime sessions across ALL workspaces: terminalId -> { proc, isPty, pid, cols, rows } */
    this.sessions = new Map();
    /** Live status & detected agent per terminalId */
    this.telemetry = new Map();
    this.processPollTimer = null;
  }

  _startProcessPoll() {
    if (this.processPollTimer) return;
    this.processPollTimer = setInterval(() => {
      if (this.sessions.size === 0) {
        clearInterval(this.processPollTimer);
        this.processPollTimer = null;
        return;
      }
      for (const id of this.sessions.keys()) {
        this._syncProcessAgent(id);
      }
    }, 650);
  }

  _syncProcessAgent(id) {
    const sess = this.sessions.get(id);
    if (!sess?.pid) return;
    const probe = detectLinuxRunningAgent(sess.pid);
    if (!probe.supported) return;

    const t = this._getTelemetry(id);
    const nextAgentId = probe.agent ? probe.agent.id : null;
    if (t.agentId !== nextAgentId) {
      if (nextAgentId && !t.agentId) {
        appTelemetry.recordCliAgentLaunch(nextAgentId, probe.agent.name, probe.agent.accent);
      }
      t.agentId = nextAgentId;
      t.agentName = probe.agent ? probe.agent.name : null;
      t.agentAccent = probe.agent ? probe.agent.accent : null;
      if (!nextAgentId && (t.status === "in_progress" || t.status === "blocked")) {
        t.status = "done";
      }
      t.lastActivityAt = Date.now();
      this._emitStatus(id, true);
    }
  }

  _getTelemetry(id) {
    let t = this.telemetry.get(id);
    if (!t) {
      t = {
        agentId: null,
        agentName: null,
        agentAccent: null,
        status: "idle",
        statusDetail: "",
        lastActivityAt: 0,
        inputBuffer: "",
        idleTimer: null,
        lastEmitAt: 0,
      };
      this.telemetry.set(id, t);
    }
    return t;
  }

  _emitStatus(id, force = false) {
    const t = this._getTelemetry(id);
    const now = Date.now();
    if (!force && now - t.lastEmitAt < 180) return;
    t.lastEmitAt = now;
    this._broadcast("clifast:status", {
      id,
      agentId: t.agentId,
      agentName: t.agentName,
      agentAccent: t.agentAccent,
      status: t.status,
      statusDetail: t.statusDetail,
      lastActivityAt: t.lastActivityAt,
    });
  }

  _trackInput(id, data) {
    const t = this._getTelemetry(id);
    if (data.includes("\x03") || data.includes("\x04")) {
      // Ctrl+C / Ctrl+D -> check if child CLI exited immediately
      t.inputBuffer = "";
      if (t.idleTimer) {
        clearTimeout(t.idleTimer);
        t.idleTimer = null;
      }
      if (t.status === "in_progress" || t.status === "blocked") {
        t.status = "cancelled";
        t.statusDetail = "Прервано (Ctrl+C)";
        t.lastActivityAt = Date.now();
        this._emitStatus(id, true);
      }
      setTimeout(() => this._syncProcessAgent(id), 80);
      setTimeout(() => this._syncProcessAgent(id), 260);
      return;
    }

    for (const ch of data) {
      if (ch === "\r" || ch === "\n") {
        const line = t.inputBuffer.trim();
        t.inputBuffer = "";
        if (line) {
          appTelemetry.recordCliCommand(line);
          const detected = detectAgentByCommandLine(line);
          if (detected) {
            if (t.agentId !== detected.id) {
              appTelemetry.recordCliAgentLaunch(detected.id, detected.name, detected.accent);
            }
            t.agentId = detected.id;
            t.agentName = detected.name;
            t.agentAccent = detected.accent;
          }
          t.status = "in_progress";
          t.statusDetail = line.slice(0, 100);
          t.lastActivityAt = Date.now();
          this._emitStatus(id, true);
        } else if (t.status === "blocked") {
          t.status = "in_progress";
          t.lastActivityAt = Date.now();
          this._emitStatus(id, true);
        }
        // Immediately check child processes after Enter (covers ↑ history, Tab completion, aliases)
        setTimeout(() => this._syncProcessAgent(id), 60);
        setTimeout(() => this._syncProcessAgent(id), 250);
      } else if (ch === "\x7f" || ch === "\b") {
        t.inputBuffer = t.inputBuffer.slice(0, -1);
      } else if (ch >= " ") {
        t.inputBuffer = (t.inputBuffer + ch).slice(-120);
      }
    }
  }

  _trackOutput(id, rawChunk) {
    const clean = stripAnsi(rawChunk);
    if (!clean.trim()) return;
    const t = this._getTelemetry(id);
    const prevStatus = t.status;
    const prevAgent = t.agentId;

    const detected = detectAgentByOutput(clean);
    if (detected) {
      t.agentId = detected.id;
      t.agentName = detected.name;
      t.agentAccent = detected.accent;
    }

    const lastLine = extractLastMeaningfulLine(clean);
    if (lastLine) t.statusDetail = lastLine;
    t.lastActivityAt = Date.now();

    if (detectBlockedPattern(clean)) {
      t.status = "blocked";
      if (t.idleTimer) {
        clearTimeout(t.idleTimer);
        t.idleTimer = null;
      }
    } else if (detectErrorPattern(clean)) {
      t.status = "errored";
      if (t.idleTimer) {
        clearTimeout(t.idleTimer);
        t.idleTimer = null;
      }
    } else {
      t.status = "in_progress";
      if (t.idleTimer) clearTimeout(t.idleTimer);
      t.idleTimer = setTimeout(() => {
        t.idleTimer = null;
        if (t.status === "in_progress") {
          t.status = "done";
          this._emitStatus(id, true);
        }
      }, 3200);
    }

    const force = prevStatus !== t.status || prevAgent !== t.agentId;
    this._emitStatus(id, force);
  }

  _trackExit(id, exitCode) {
    const t = this._getTelemetry(id);
    if (t.idleTimer) {
      clearTimeout(t.idleTimer);
      t.idleTimer = null;
    }
    t.status = exitCode === 0 ? "done" : "errored";
    t.statusDetail = exitCode === 0 ? "Сессия завершена" : `Код выхода: ${exitCode}`;
    t.lastActivityAt = Date.now();
    this._emitStatus(id, true);
  }

  init(app) {
    this.app = app;
    const userData = app.getPath("userData");
    this.statePath = path.join(userData, STATE_FILE_NAME);
    ensureLinuxBrowserHelper(userData);
    this._loadState();
    app.on("will-quit", () => {
      this.flushSync();
    });
  }

  _defaultWorkspaces() {
    return [
      {
        id: "ws-1",
        name: "Workspace 1",
        iconSeed: 1,
        terminals: makeDefaultTerminals(DEFAULT_TERMINAL_COUNT),
      },
    ];
  }

  _normalizeTerminals(arr) {
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((t) => t && typeof t.id === "string" && t.id.trim())
      .map((t, idx) => ({
        id: String(t.id),
        title: typeof t.title === "string" && t.title.trim() ? t.title.trim() : `Terminal ${idx + 1}`,
        cwd: safeCwd(t.cwd),
        scrollback: typeof t.scrollback === "string" ? t.scrollback.slice(-MAX_SCROLLBACK_CHARS) : "",
      }));
  }

  _loadState() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (this.statePath && fs.existsSync(this.statePath)) {
        const raw = fs.readFileSync(this.statePath, "utf8");
        const parsed = JSON.parse(raw);

        // v2: multi-workspace format
        if (Array.isArray(parsed?.workspaces) && parsed.workspaces.length > 0) {
          this.workspaces = parsed.workspaces
            .filter((w) => w && typeof w.id === "string" && w.id.trim())
            .map((w, idx) => {
              const terms = this._normalizeTerminals(w.terminals);
              return {
                id: String(w.id),
                name: typeof w.name === "string" && w.name.trim() ? w.name.trim() : `Workspace ${idx + 1}`,
                iconSeed: typeof w.iconSeed === "number" ? w.iconSeed : idx + 1,
                terminals: terms.length > 0 ? terms : makeDefaultTerminals(DEFAULT_TERMINAL_COUNT),
              };
            });
          if (this.workspaces.length > 0) {
            const active = parsed.activeWorkspaceId;
            this.activeWorkspaceId = this.workspaces.some((w) => w.id === active)
              ? active
              : this.workspaces[0].id;
            return;
          }
        }

        // v1 migration: flat terminals -> Workspace 1
        if (Array.isArray(parsed?.terminals) && parsed.terminals.length > 0) {
          const terms = this._normalizeTerminals(parsed.terminals);
          if (terms.length > 0) {
            this.workspaces = [
              {
                id: "ws-1",
                name: "Workspace 1",
                iconSeed: 1,
                terminals: terms,
              },
            ];
            this.activeWorkspaceId = "ws-1";
            this._scheduleSave();
            return;
          }
        }
      }
    } catch (err) {
      console.warn("[cli-fast] failed to read state, seeding defaults:", err?.message || err);
    }

    this.workspaces = this._defaultWorkspaces();
    this.activeWorkspaceId = this.workspaces[0].id;
    this._scheduleSave();
  }

  _snapshotLiveCwds() {
    for (const ws of this.workspaces) {
      for (const rec of ws.terminals) {
        const sess = this.sessions.get(rec.id);
        if (sess?.pid) {
          const liveCwd = readLiveProcessCwd(sess.pid);
          if (liveCwd) rec.cwd = liveCwd;
        }
      }
    }
  }

  _scheduleSave() {
    if (!this.statePath) return;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this._saveAsync();
    }, 1200);
  }

  _buildStateJson() {
    this._snapshotLiveCwds();
    return JSON.stringify({
      version: 2,
      updatedAt: Date.now(),
      activeWorkspaceId: this.activeWorkspaceId,
      workspaces: this.workspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        iconSeed: ws.iconSeed,
        terminals: ws.terminals.map((r) => ({
          id: r.id,
          title: r.title,
          cwd: r.cwd,
          scrollback: (r.scrollback || "").slice(-MAX_SCROLLBACK_CHARS),
        })),
      })),
    });
  }

  async _saveAsync() {
    if (!this.statePath || this._savingAsync) return;
    this._savingAsync = true;
    try {
      const data = this._buildStateJson();
      await fs.promises.mkdir(path.dirname(this.statePath), { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      await fs.promises.writeFile(tmp, data, "utf8");
      await fs.promises.rename(tmp, this.statePath);
    } catch (err) {
      console.warn("[cli-fast] failed to persist state:", err?.message || err);
    } finally {
      this._savingAsync = false;
    }
  }

  flushSync() {
    if (!this.statePath) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      const data = this._buildStateJson();
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      fs.writeFileSync(tmp, data, "utf8");
      fs.renameSync(tmp, this.statePath);
    } catch (err) {
      console.warn("[cli-fast] failed to persist state:", err?.message || err);
    }
  }

  _broadcast(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        if (!win.isDestroyed()) win.webContents.send(channel, payload);
      } catch {
        /* ignore */
      }
    }
  }

  _extractOscCwd(rec, chunk) {
    const osc7 = /\x1b\]7;file:\/\/[^/]*([^\x07\x1b]+)(?:\x07|\x1b\\)/g;
    let m;
    while ((m = osc7.exec(chunk)) !== null) {
      try {
        let p = decodeURIComponent(m[1]);
        if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
        if (fs.existsSync(p) && fs.statSync(p).isDirectory()) rec.cwd = p;
      } catch {
        /* ignore */
      }
    }
    const osc9 = /\x1b\]9;9;([^\x07\x1b]+)(?:\x07|\x1b\\)/g;
    while ((m = osc9.exec(chunk)) !== null) {
      try {
        const p = m[1].trim();
        if (p && fs.existsSync(p) && fs.statSync(p).isDirectory()) rec.cwd = p;
      } catch {
        /* ignore */
      }
    }
  }

  _appendScrollback(rec, chunk) {
    if (!chunk) return;
    this._extractOscCwd(rec, chunk);
    rec.scrollback = (rec.scrollback || "") + chunk;
    if (rec.scrollback.length > MAX_SCROLLBACK_CHARS) {
      const sliced = rec.scrollback.slice(-MAX_SCROLLBACK_CHARS);
      const nl = sliced.indexOf("\n");
      rec.scrollback = nl !== -1 && nl < 4096 ? sliced.slice(nl + 1) : sliced;
    }
    this._scheduleSave();
  }

  _findWorkspace(wsId) {
    this._loadState();
    const target = wsId || this.activeWorkspaceId;
    return this.workspaces.find((w) => w.id === target) || this.workspaces[0] || null;
  }

  _findRecord(termId) {
    this._loadState();
    for (const ws of this.workspaces) {
      const rec = ws.terminals.find((r) => r.id === termId);
      if (rec) return { rec, ws };
    }
    return { rec: null, ws: null };
  }

  _serializeWorkspace(ws) {
    return {
      id: ws.id,
      name: ws.name,
      iconSeed: ws.iconSeed,
      terminals: ws.terminals.map((rec) => {
        const sess = this.sessions.get(rec.id);
        const tel = this.telemetry.get(rec.id);
        return {
          id: rec.id,
          title: rec.title,
          cwd: rec.cwd,
          alive: Boolean(sess),
          pid: sess?.pid || 0,
          scrollback: "",
          agentId: tel?.agentId || null,
          agentName: tel?.agentName || null,
          agentAccent: tel?.agentAccent || null,
          status: tel?.status || "idle",
          statusDetail: tel?.statusDetail || "",
          lastActivityAt: tel?.lastActivityAt || 0,
        };
      }),
    };
  }

  getState() {
    this._loadState();
    this._snapshotLiveCwds();
    return {
      ok: true,
      platform: process.platform,
      activeWorkspaceId: this.activeWorkspaceId,
      workspaces: this.workspaces.map((ws) => this._serializeWorkspace(ws)),
    };
  }

  setActiveWorkspace(wsId) {
    const ws = this._findWorkspace(wsId);
    if (!ws) return { ok: false, error: "workspace not found" };
    this.activeWorkspaceId = ws.id;
    this._scheduleSave();
    return { ok: true, activeWorkspaceId: ws.id };
  }

  createWorkspace(name) {
    this._loadState();
    const nextNum = this.workspaces.length + 1;
    const maxSeed = this.workspaces.reduce((m, w) => Math.max(m, w.iconSeed || 0), 0);
    const id = `ws-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
    const ws = {
      id,
      name: typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : `Workspace ${nextNum}`,
      iconSeed: maxSeed + 1,
      terminals: makeDefaultTerminals(3),
    };
    this.workspaces.push(ws);
    this.activeWorkspaceId = ws.id;
    this._scheduleSave();
    return {
      ok: true,
      activeWorkspaceId: ws.id,
      workspace: this._serializeWorkspace(ws),
    };
  }

  removeWorkspace(wsId) {
    this._loadState();
    if (this.workspaces.length <= 1) {
      return { ok: false, error: "Нельзя удалить последний воркспейс" };
    }
    const idx = this.workspaces.findIndex((w) => w.id === wsId);
    if (idx === -1) return { ok: false, error: "workspace not found" };
    const [removed] = this.workspaces.splice(idx, 1);
    for (const rec of removed.terminals) {
      this._killSession(rec.id);
    }
    if (this.activeWorkspaceId === wsId) {
      const nextWs = this.workspaces[Math.max(0, idx - 1)] || this.workspaces[0];
      this.activeWorkspaceId = nextWs.id;
    }
    this._scheduleSave();
    return { ok: true, id: wsId, activeWorkspaceId: this.activeWorkspaceId };
  }

  renameWorkspace(wsId, name) {
    const ws = this._findWorkspace(wsId);
    if (!ws) return { ok: false, error: "workspace not found" };
    const clean = String(name || "").trim().slice(0, 40);
    if (clean) ws.name = clean;
    this._scheduleSave();
    return { ok: true, id: ws.id, name: ws.name };
  }

  ensure(id, cols = 80, rows = 24) {
    const { rec } = this._findRecord(id);
    if (!rec) return { ok: false, error: "terminal not found" };

    const existing = this.sessions.get(id);
    if (existing) {
      return {
        ok: true,
        id: rec.id,
        pid: existing.pid,
        cwd: readLiveProcessCwd(existing.pid) || rec.cwd,
        scrollback: rec.scrollback || "",
        reused: true,
      };
    }

    const cwd = safeCwd(rec.cwd);
    rec.cwd = cwd;
    const shell = resolveShell();
    const env = {
      ...process.env,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      FORCE_COLOR: "1",
      COMPOSEVC_CLI_FAST: "1",
    };
    const enhancedPath = buildEnhancedPath(env);
    if (process.platform === "win32") env.Path = enhancedPath;
    env.PATH = enhancedPath;

    if (process.platform === "linux") {
      // Remove Electron-inherited vars that break xdg-open / browsers / GTK tools
      delete env.LD_LIBRARY_PATH;
      delete env.LD_PRELOAD;
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      delete env.GDK_PIXBUF_MODULE_FILE;
      delete env.GTK_PATH;
      const helper = ensureLinuxBrowserHelper(this.app?.getPath?.("userData"));
      if (helper) {
        env.PATH = `${helper.binDir}:${env.PATH}`;
        env.BROWSER = helper.helperPath;
      }
    }

    const hadPreviousHistory = Boolean(rec.scrollback && rec.scrollback.trim().length > 0);
    if (hadPreviousHistory) {
      const marker = `\x1b[?1049l\x1b[0m\r\n\x1b[90m── session restored (${path.basename(cwd) || cwd}) ──\x1b[0m\r\n`;
      this._appendScrollback(rec, marker);
    }

    const safeCols = Math.max(20, Math.min(400, Number(cols) || 80));
    const safeRows = Math.max(5, Math.min(200, Number(rows) || 24));

    if (pty) {
      try {
        const proc = pty.spawn(shell.file, shell.args, {
          name: "xterm-256color",
          cols: safeCols,
          rows: safeRows,
          cwd,
          env,
          useConpty: process.platform === "win32",
        });
        guardConsoleListFork(proc);

        const session = { proc, isPty: true, pid: proc.pid || 0, cols: safeCols, rows: safeRows };
        this.sessions.set(id, session);
        appTelemetry.recordCliTerminalCreated();
        this._startProcessPoll();

        proc.onData((data) => {
          this._appendScrollback(rec, data);
          this._trackOutput(id, data);
          this._broadcast("clifast:data", { id, data });
        });

        proc.onExit(({ exitCode }) => {
          if (this.sessions.get(id) === session) {
            this.sessions.delete(id);
          }
          this._trackExit(id, exitCode ?? 0);
          this._broadcast("clifast:exit", { id, exitCode: exitCode ?? 0 });
        });

        return {
          ok: true,
          id: rec.id,
          pid: session.pid,
          cwd,
          scrollback: rec.scrollback || "",
          reused: false,
        };
      } catch (err) {
        console.warn(`[cli-fast] pty.spawn failed for ${id}, falling back to spawn:`, err?.message || err);
      }
    }

    const fallbackArgs = process.platform === "win32" ? [] : ["-i"];
    const child = spawn(shell.file, fallbackArgs, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const session = { proc: child, isPty: false, pid: child.pid || 0, cols: safeCols, rows: safeRows };
    this.sessions.set(id, session);

    const onChunk = (buf) => {
      const text = buf.toString("utf8").replace(/\r?\n/g, "\r\n");
      this._appendScrollback(rec, text);
      this._trackOutput(id, text);
      this._broadcast("clifast:data", { id, data: text });
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.on("exit", (code) => {
      if (this.sessions.get(id) === session) {
        this.sessions.delete(id);
      }
      this._trackExit(id, code ?? 0);
      this._broadcast("clifast:exit", { id, exitCode: code ?? 0 });
    });

    return {
      ok: true,
      id: rec.id,
      pid: session.pid,
      cwd,
      scrollback: rec.scrollback || "",
      reused: false,
    };
  }

  write(id, data) {
    const sess = this.sessions.get(id);
    if (!sess) return;
    this._trackInput(id, data);
    try {
      if (sess.isPty) {
        sess.proc.write(data);
      } else {
        sess.proc.stdin?.write(data);
      }
    } catch {
      /* ignore */
    }
  }

  resize(id, cols, rows) {
    const sess = this.sessions.get(id);
    if (!sess || !sess.isPty) return;
    const safeCols = Math.max(20, Math.min(400, Number(cols) || 80));
    const safeRows = Math.max(5, Math.min(200, Number(rows) || 24));
    if (sess.cols === safeCols && sess.rows === safeRows) return;
    sess.cols = safeCols;
    sess.rows = safeRows;
    try {
      sess.proc.resize(safeCols, safeRows);
    } catch {
      /* ignore */
    }
  }

  create(options = {}) {
    const ws = this._findWorkspace(options.workspaceId);
    if (!ws) return { ok: false, error: "workspace not found" };
    const nextNum = ws.terminals.length + 1;
    const rec = makeTerminalRecord(
      typeof options.title === "string" && options.title.trim() ? options.title.trim() : `Terminal ${nextNum}`,
      options.cwd
    );
    ws.terminals.push(rec);
    this._scheduleSave();
    return { ok: true, workspaceId: ws.id, terminal: { ...rec, alive: false, pid: 0 } };
  }

  remove(id) {
    const { rec, ws } = this._findRecord(id);
    if (!rec || !ws) return { ok: false, error: "not found" };
    if (ws.terminals.length <= 1) return { ok: false, error: "cannot remove last terminal" };
    const idx = ws.terminals.findIndex((r) => r.id === id);
    this._killSession(id);
    ws.terminals.splice(idx, 1);
    this._scheduleSave();
    return { ok: true, id, workspaceId: ws.id };
  }

  reorder(ids, workspaceId) {
    const ws = this._findWorkspace(workspaceId);
    if (!ws || !Array.isArray(ids)) return { ok: false, error: "invalid" };
    const byId = new Map(ws.terminals.map((r) => [r.id, r]));
    const next = [];
    for (const id of ids) {
      const rec = byId.get(id);
      if (rec) {
        next.push(rec);
        byId.delete(id);
      }
    }
    for (const rec of byId.values()) next.push(rec);
    ws.terminals = next;
    this._scheduleSave();
    return { ok: true };
  }

  rename(id, title) {
    const { rec } = this._findRecord(id);
    if (!rec) return { ok: false, error: "not found" };
    const clean = String(title || "").trim().slice(0, 48);
    if (clean) rec.title = clean;
    this._scheduleSave();
    return { ok: true, id, title: rec.title };
  }

  setCwd(id, newCwd) {
    const { rec } = this._findRecord(id);
    if (!rec) return { ok: false, error: "not found" };
    const valid = safeCwd(newCwd);
    rec.cwd = valid;
    const sess = this.sessions.get(id);
    if (sess) {
      const quoted = process.platform === "win32" ? `"${valid.replace(/"/g, '""')}"` : `'${valid.replace(/'/g, "'\\''")}'`;
      this.write(id, `cd ${quoted}\r`);
    }
    this._scheduleSave();
    return { ok: true, id, cwd: valid };
  }

  clear(id) {
    const { rec } = this._findRecord(id);
    if (!rec) return { ok: false, error: "not found" };
    rec.scrollback = "";
    this._scheduleSave();
    return { ok: true, id };
  }

  restart(id) {
    const { rec } = this._findRecord(id);
    if (!rec) return { ok: false, error: "not found" };
    const sess = this.sessions.get(id);
    if (sess?.pid) {
      const liveCwd = readLiveProcessCwd(sess.pid);
      if (liveCwd) rec.cwd = liveCwd;
    }
    this._killSession(id);
    return this.ensure(id, sess?.cols || 80, sess?.rows || 24);
  }

  resetGrid(count = DEFAULT_TERMINAL_COUNT, workspaceId) {
    const ws = this._findWorkspace(workspaceId);
    if (!ws) return { ok: false, error: "workspace not found" };
    const target = Math.max(1, Math.min(16, Number(count) || DEFAULT_TERMINAL_COUNT));
    while (ws.terminals.length < target) {
      this.create({ workspaceId: ws.id });
    }
    this._scheduleSave();
    return this.getState();
  }

  _killSession(id) {
    const sess = this.sessions.get(id);
    if (!sess) return;
    this.sessions.delete(id);
    try {
      sess.proc.kill();
    } catch {
      /* ignore */
    }
  }

  dispose() {
    if (this.processPollTimer) {
      clearInterval(this.processPollTimer);
      this.processPollTimer = null;
    }
    this.flushSync();
    for (const id of Array.from(this.sessions.keys())) {
      this._killSession(id);
    }
  }
}

module.exports = {
  CliFastTerminalManager,
  buildEnhancedPath,
};
