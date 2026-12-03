"use strict";

const fs = require("fs");
const path = require("path");

const TELEMETRY_FILE = "app-telemetry.json";
const MAX_DAYS = 730;

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function defaultState() {
  return {
    version: 1,
    firstSeenAt: Date.now(),
    updatedAt: Date.now(),
    bio: "ComposeVC Engineer",
    appStarts: 0,
    proxyStarts: 0,
    cliFastOpens: 0,
    cliFastTerminalsCreated: 0,
    codingOpens: 0,
    chatRuns: 0,
    hourlyActivity: new Array(24).fill(0),
    cliAgentLaunches: {},
    cliCommands: {},
    daily: {},
  };
}

class AppTelemetryStore {
  constructor() {
    this.userDataPath = null;
    this.filePath = null;
    this.state = null;
    this.saveTimer = null;
    this.saving = false;
  }

  init(userDataPath) {
    if (!userDataPath || this.userDataPath === userDataPath) return;
    this.userDataPath = userDataPath;
    this.filePath = path.join(userDataPath, TELEMETRY_FILE);
    this._load();
  }

  _load() {
    if (!this.filePath) {
      this.state = defaultState();
      return;
    }
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        const base = defaultState();
        this.state = {
          ...base,
          ...(raw && typeof raw === "object" ? raw : {}),
          hourlyActivity: Array.isArray(raw?.hourlyActivity) && raw.hourlyActivity.length === 24
            ? raw.hourlyActivity.map((n) => Math.max(0, Number(n) || 0))
            : base.hourlyActivity,
          cliAgentLaunches: raw?.cliAgentLaunches && typeof raw.cliAgentLaunches === "object" ? raw.cliAgentLaunches : {},
          cliCommands: raw?.cliCommands && typeof raw.cliCommands === "object" ? raw.cliCommands : {},
          daily: raw?.daily && typeof raw.daily === "object" ? raw.daily : {},
        };
        return;
      }
    } catch {
      /* ignore corrupt telemetry */
    }
    this.state = defaultState();
  }

  _ensureState() {
    if (!this.state) this._load();
    return this.state;
  }

  _bumpHourAndDay(field, delta = 1) {
    const s = this._ensureState();
    const hour = new Date().getHours();
    s.hourlyActivity[hour] = (s.hourlyActivity[hour] || 0) + delta;

    const key = todayKey();
    if (!s.daily[key]) {
      s.daily[key] = { proxyStarts: 0, cliCommands: 0, cliAgents: 0, chatRuns: 0, opens: 0 };
    }
    s.daily[key][field] = (s.daily[key][field] || 0) + delta;
    s.updatedAt = Date.now();

    // Keep daily map bounded
    const keys = Object.keys(s.daily).sort();
    if (keys.length > MAX_DAYS) {
      for (const oldKey of keys.slice(0, keys.length - MAX_DAYS)) {
        delete s.daily[oldKey];
      }
    }
    this._scheduleSave();
  }

  _scheduleSave() {
    if (!this.filePath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this._saveAsync();
    }, 1000);
  }

  async _saveAsync() {
    if (!this.filePath || !this.state || this.saving) return;
    this.saving = true;
    try {
      await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(this.state, null, 2), "utf8");
      await fs.promises.rename(tmp, this.filePath);
    } catch {
      /* ignore */
    } finally {
      this.saving = false;
    }
  }

  flushSync() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.filePath || !this.state) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      /* ignore */
    }
  }

  recordAppStart() {
    const s = this._ensureState();
    s.appStarts += 1;
    this._bumpHourAndDay("opens", 1);
  }

  recordProxyStart() {
    const s = this._ensureState();
    s.proxyStarts += 1;
    this._bumpHourAndDay("proxyStarts", 1);
  }

  recordModeOpen(modeId) {
    const s = this._ensureState();
    if (modeId === "cli-fast") s.cliFastOpens += 1;
    else if (modeId === "coding") s.codingOpens += 1;
    this._bumpHourAndDay("opens", 1);
  }

  recordCliTerminalCreated() {
    const s = this._ensureState();
    s.cliFastTerminalsCreated += 1;
    s.updatedAt = Date.now();
    this._scheduleSave();
  }

  recordCliAgentLaunch(agentId, agentName, agentAccent) {
    if (!agentId) return;
    const s = this._ensureState();
    const prev = s.cliAgentLaunches[agentId] || { id: agentId, name: agentName || agentId, accent: agentAccent || "#ffffff", count: 0, lastAt: 0 };
    s.cliAgentLaunches[agentId] = {
      id: agentId,
      name: agentName || prev.name,
      accent: agentAccent || prev.accent,
      count: prev.count + 1,
      lastAt: Date.now(),
    };
    this._bumpHourAndDay("cliAgents", 1);
  }

  recordCliCommand(rawLine) {
    const clean = String(rawLine || "").trim();
    if (!clean) return;
    // Extract primary command (skip leading ENV=val)
    const tokens = clean.split(/\s+/);
    let cmd = "";
    for (const tok of tokens) {
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) continue;
      cmd = tok.replace(/^.*[\\/]/, "").toLowerCase();
      break;
    }
    if (!cmd || cmd.length > 40) return;

    const s = this._ensureState();
    const prev = s.cliCommands[cmd] || { command: cmd, count: 0, lastAt: 0 };
    s.cliCommands[cmd] = {
      command: cmd,
      count: prev.count + 1,
      lastAt: Date.now(),
    };

    this._bumpHourAndDay("cliCommands", 1);
  }

  recordChatRun() {
    const s = this._ensureState();
    s.chatRuns += 1;
    this._bumpHourAndDay("chatRuns", 1);
  }

  setBio(bio) {
    const s = this._ensureState();
    s.bio = String(bio || "").trim().slice(0, 120);
    s.updatedAt = Date.now();
    this._scheduleSave();
    return s.bio;
  }

  reset() {
    const prevBio = this._ensureState().bio;
    this.state = {
      ...defaultState(),
      bio: prevBio || "ComposeVC Engineer",
    };
    this.flushSync();
    return this.getSnapshot();
  }

  getSnapshot() {
    const s = this._ensureState();
    const topAgents = Object.values(s.cliAgentLaunches)
      .sort((a, b) => (b.count || 0) - (a.count || 0));
    const topCommands = Object.values(s.cliCommands)
      .sort((a, b) => (b.count || 0) - (a.count || 0));
    return {
      ...s,
      topAgents,
      topCommands,
    };
  }
}

const appTelemetry = new AppTelemetryStore();

module.exports = {
  appTelemetry,
};
