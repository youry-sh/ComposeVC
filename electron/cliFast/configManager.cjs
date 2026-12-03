"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { CLI_AGENTS_CATALOG } = require("./agentsCatalog.cjs");
const { scanAgents } = require("./installer.cjs");

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXTS = new Set([".json", ".jsonc", ".toml", ".yaml", ".yml", ".env", ".ini", ".conf"]);

function getConfigHome() {
  if (process.platform === "win32") {
    return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  }
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
}

function getLocalShareHome() {
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  }
  return process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
}

function getCandidateSpecs(agentId) {
  const home = os.homedir();
  const cfg = getConfigHome();
  const data = getLocalShareHome();

  const map = {
    "claude-code": {
      files: [
        path.join(home, ".claude", "settings.json"),
        path.join(home, ".claude.json"),
        path.join(home, ".claude", "settings.local.json"),
      ],
      dirs: [path.join(home, ".claude")],
      defaultTemplate: '{\n  "permissions": {\n    "allow": [],\n    "deny": []\n  }\n}\n',
    },
    "codex-cli": {
      files: [
        path.join(home, ".codex", "config.toml"),
        path.join(home, ".codex", "config.json"),
        path.join(home, ".codex", "auth.json"),
      ],
      dirs: [path.join(home, ".codex")],
      defaultTemplate: '# OpenAI Codex CLI configuration\nmodel = "o4-mini"\n',
    },
    opencode: {
      files: [
        path.join(cfg, "opencode", "opencode.json"),
        path.join(cfg, "opencode", "config.json"),
        path.join(home, ".opencode.json"),
      ],
      dirs: [path.join(cfg, "opencode")],
      defaultTemplate: '{\n  "$schema": "https://opencode.ai/config.json"\n}\n',
    },
    "gemini-cli": {
      files: [
        path.join(home, ".gemini", "settings.json"),
        path.join(home, ".gemini", ".env"),
      ],
      dirs: [path.join(home, ".gemini")],
      defaultTemplate: '{\n  "theme": "Default"\n}\n',
    },
    "github-copilot-cli": {
      files: [
        path.join(home, ".copilot", "config.json"),
        path.join(cfg, "github-copilot", "hosts.json"),
        path.join(cfg, "github-copilot", "apps.json"),
      ],
      dirs: [path.join(home, ".copilot"), path.join(cfg, "github-copilot")],
      defaultTemplate: "{}\n",
    },
    "cursor-cli": {
      files: [
        path.join(home, ".cursor", "cli-config.json"),
        path.join(cfg, "Cursor", "User", "settings.json"),
      ],
      dirs: [path.join(home, ".cursor")],
      defaultTemplate: "{}\n",
    },
    "kimi-code": {
      files: [
        path.join(home, ".kimi", "config.toml"),
        path.join(home, ".kimi", "config.json"),
        path.join(cfg, "kimi", "config.json"),
      ],
      dirs: [path.join(home, ".kimi")],
      defaultTemplate: "{}\n",
    },
    "qwen-code": {
      files: [
        path.join(home, ".qwen", "settings.json"),
        path.join(home, ".qwen", ".env"),
      ],
      dirs: [path.join(home, ".qwen")],
      defaultTemplate: "{}\n",
    },
    aider: {
      files: [
        path.join(home, ".aider.conf.yml"),
        path.join(home, ".aider.model.settings.yml"),
        path.join(home, ".aider.env"),
      ],
      dirs: [],
      defaultTemplate: "# Aider configuration\nauto-commits: false\n",
    },
    "cline-cli": {
      files: [
        path.join(home, ".cline", "config.json"),
        path.join(home, ".cline", "data", "globalState.json"),
      ],
      dirs: [path.join(home, ".cline")],
      defaultTemplate: "{}\n",
    },
    "roo-code": {
      files: [
        path.join(home, ".roo", "config.json"),
        path.join(cfg, "roo", "settings.json"),
      ],
      dirs: [path.join(home, ".roo")],
      defaultTemplate: "{}\n",
    },
    "pi-coding-agent": {
      files: [
        path.join(home, ".pi", "agent", "settings.json"),
        path.join(home, ".pi", "agent", "models.json"),
      ],
      dirs: [path.join(home, ".pi", "agent")],
      defaultTemplate: "{}\n",
    },
    goose: {
      files: [
        path.join(cfg, "goose", "config.yaml"),
        path.join(cfg, "goose", "profiles.yaml"),
      ],
      dirs: [path.join(cfg, "goose")],
      defaultTemplate: "# Goose configuration\n",
    },
    "hermes-agent": {
      files: [
        path.join(home, ".hermes", "config.yaml"),
        path.join(home, ".hermes", ".env"),
      ],
      dirs: [path.join(home, ".hermes")],
      defaultTemplate: "# Hermes Agent configuration\n",
    },
    openhands: {
      files: [
        path.join(home, ".openhands", "config.toml"),
        path.join(home, ".openhands", "settings.json"),
      ],
      dirs: [path.join(home, ".openhands")],
      defaultTemplate: "# OpenHands configuration\n",
    },
    crush: {
      files: [
        path.join(cfg, "crush", "crush.json"),
        path.join(data, "crush", "crush.json"),
      ],
      dirs: [path.join(cfg, "crush")],
      defaultTemplate: "{}\n",
    },
    "kiro-cli": {
      files: [
        path.join(home, ".kiro", "settings", "cli.json"),
        path.join(cfg, "kiro", "settings.json"),
      ],
      dirs: [path.join(home, ".kiro", "settings")],
      defaultTemplate: "{}\n",
    },
    amp: {
      files: [
        path.join(cfg, "amp", "settings.json"),
        path.join(home, ".amp", "settings.json"),
      ],
      dirs: [path.join(cfg, "amp")],
      defaultTemplate: "{}\n",
    },
    "sourcegraph-amp": {
      files: [
        path.join(cfg, "amp", "settings.json"),
        path.join(home, ".amp", "settings.json"),
      ],
      dirs: [path.join(cfg, "amp")],
      defaultTemplate: "{}\n",
    },
    "amazon-q-cli": {
      files: [
        path.join(home, ".aws", "amazonq", "settings.json"),
        path.join(data, "amazon-q", "settings.json"),
      ],
      dirs: [path.join(home, ".aws", "amazonq")],
      defaultTemplate: "{}\n",
    },
    warp: {
      files: [
        path.join(cfg, "warp-terminal", "user_preferences.json"),
        path.join(data, "warp-terminal", "settings.json"),
      ],
      dirs: [path.join(cfg, "warp-terminal")],
      defaultTemplate: "{}\n",
    },
    "open-interpreter": {
      files: [
        path.join(cfg, "open-interpreter", "profiles", "default.yaml"),
        path.join(home, ".open-interpreter", "config.yaml"),
      ],
      dirs: [path.join(cfg, "open-interpreter", "profiles")],
      defaultTemplate: "# Open Interpreter profile\n",
    },
    "mistral-vibe": {
      files: [
        path.join(home, ".vibe", "config.toml"),
        path.join(cfg, "vibe", "config.toml"),
      ],
      dirs: [path.join(home, ".vibe")],
      defaultTemplate: "# Mistral Vibe configuration\n",
    },
    "continue-cli": {
      files: [
        path.join(home, ".continue", "config.yaml"),
        path.join(home, ".continue", "config.json"),
      ],
      dirs: [path.join(home, ".continue")],
      defaultTemplate: "# Continue configuration\n",
    },
    plandex: {
      files: [
        path.join(home, ".plandex-home", "config.json"),
        path.join(home, ".plandex", "config.json"),
      ],
      dirs: [path.join(home, ".plandex-home")],
      defaultTemplate: "{}\n",
    },
    mentat: {
      files: [
        path.join(home, ".mentat", ".mentat_config.yaml"),
        path.join(home, ".mentat", "config.yaml"),
      ],
      dirs: [path.join(home, ".mentat")],
      defaultTemplate: "# Mentat configuration\n",
    },
    "swe-agent": {
      files: [
        path.join(cfg, "swe-agent", "config.yaml"),
        path.join(home, ".swe-agent", "config.yaml"),
      ],
      dirs: [path.join(cfg, "swe-agent")],
      defaultTemplate: "# SWE-agent configuration\n",
    },
    "gpt-pilot": {
      files: [path.join(home, ".gpt-pilot", "config.json")],
      dirs: [path.join(home, ".gpt-pilot")],
      defaultTemplate: "{}\n",
    },
    devon: {
      files: [path.join(home, ".devon", "config.json")],
      dirs: [path.join(home, ".devon")],
      defaultTemplate: "{}\n",
    },
    "tabby-cli": {
      files: [
        path.join(home, ".tabby-client", "agent", "config.toml"),
        path.join(home, ".tabby", "config.toml"),
      ],
      dirs: [path.join(home, ".tabby-client", "agent")],
      defaultTemplate: "# Tabby agent configuration\n",
    },
    "augment-cli": {
      files: [
        path.join(home, ".augment", "settings.json"),
        path.join(cfg, "augment", "settings.json"),
      ],
      dirs: [path.join(home, ".augment")],
      defaultTemplate: "{}\n",
    },
    "zed-cli": {
      files: [path.join(cfg, "zed", "settings.json")],
      dirs: [path.join(cfg, "zed")],
      defaultTemplate: "{\n}\n",
    },
    "trae-agent": {
      files: [
        path.join(home, ".trae", "trae_config.json"),
        path.join(home, ".trae", "config.yaml"),
      ],
      dirs: [path.join(home, ".trae")],
      defaultTemplate: "{}\n",
    },
    "junie-cli": {
      files: [
        path.join(home, ".junie", "config.json"),
        path.join(cfg, "junie", "settings.json"),
      ],
      dirs: [path.join(home, ".junie")],
      defaultTemplate: "{}\n",
    },
    "vibe-cli": {
      files: [
        path.join(home, ".vibe-cli", "config.json"),
        path.join(cfg, "vibe-cli", "config.json"),
      ],
      dirs: [path.join(home, ".vibe-cli")],
      defaultTemplate: "{}\n",
    },
    "replit-agent": {
      files: [
        path.join(cfg, "replit", "config.json"),
        path.join(home, ".replit", "config.json"),
      ],
      dirs: [path.join(cfg, "replit")],
      defaultTemplate: "{}\n",
    },
  };

  return (
    map[agentId] || {
      files: [path.join(cfg, agentId, "config.json")],
      dirs: [path.join(cfg, agentId)],
      defaultTemplate: "{}\n",
    }
  );
}

function detectFormat(filePath) {
  const base = path.basename(filePath).toLowerCase();
  if (base === ".env" || base.endsWith(".env")) return "env";
  const ext = path.extname(base);
  if (ext === ".json" || ext === ".jsonc") return "json";
  if (ext === ".toml") return "toml";
  if (ext === ".yaml" || ext === ".yml") return "yaml";
  return "text";
}

function collectAgentConfigFiles(agentId) {
  const spec = getCandidateSpecs(agentId);
  const seen = new Set();
  const files = [];

  const addFile = (filePath, isPrimary) => {
    const resolved = path.resolve(filePath);
    if (seen.has(resolved)) return;
    seen.add(resolved);

    let exists = false;
    let size = 0;
    let mtimeMs = 0;
    try {
      if (fs.existsSync(resolved)) {
        const st = fs.statSync(resolved);
        if (st.isFile()) {
          exists = true;
          size = st.size;
          mtimeMs = st.mtimeMs;
        } else {
          return;
        }
      }
    } catch {
      return;
    }

    // Only keep known candidate paths or existing files
    if (!exists && !isPrimary) return;

    files.push({
      path: resolved,
      name: path.basename(resolved),
      exists,
      size,
      mtimeMs,
      format: detectFormat(resolved),
      defaultTemplate: spec.defaultTemplate,
    });
  };

  for (const p of spec.files) {
    addFile(p, true);
  }

  for (const dir of spec.dirs) {
    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const lower = entry.name.toLowerCase();
        const ext = path.extname(lower);
        if (ALLOWED_EXTS.has(ext) || lower === ".env") {
          addFile(path.join(dir, entry.name), false);
        }
      }
    } catch {
      /* ignore */
    }
  }

  // Sort existing files first, keeping primary order
  files.sort((a, b) => Number(b.exists) - Number(a.exists));

  return {
    ok: true,
    agentId,
    files,
  };
}

function scanAllConfigs() {
  const scan = scanAgents();
  const items = CLI_AGENTS_CATALOG.map((agent) => {
    const foundAgent = scan.agents.find((a) => a.id === agent.id);
    const { files } = collectAgentConfigFiles(agent.id);
    return {
      id: agent.id,
      name: agent.name,
      accent: agent.accent,
      runCmd: agent.runCmd,
      installed: Boolean(foundAgent?.installed),
      hasExistingConfig: files.some((f) => f.exists),
      files,
    };
  });
  return { ok: true, items };
}

function isSafeUserPath(targetPath) {
  if (typeof targetPath !== "string" || !targetPath.trim()) return false;
  const resolved = path.resolve(targetPath);
  const home = path.resolve(os.homedir());
  return resolved === home || resolved.startsWith(home + path.sep);
}

function readConfigFile(filePath) {
  if (!isSafeUserPath(filePath)) {
    return { ok: false, error: "Доступ разрешён только к конфигам в домашней директории" };
  }
  const resolved = path.resolve(filePath);
  try {
    if (!fs.existsSync(resolved)) {
      return {
        ok: true,
        exists: false,
        path: resolved,
        content: "",
        format: detectFormat(resolved),
      };
    }
    const st = fs.statSync(resolved);
    if (!st.isFile()) return { ok: false, error: "Указанный путь не является файлом" };
    if (st.size > MAX_CONFIG_BYTES) {
      return { ok: false, error: "Файл слишком большой для редактора (> 2 MB)" };
    }
    const content = fs.readFileSync(resolved, "utf8");
    return {
      ok: true,
      exists: true,
      path: resolved,
      content,
      format: detectFormat(resolved),
      mtimeMs: st.mtimeMs,
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function writeConfigFile(filePath, content) {
  if (!isSafeUserPath(filePath)) {
    return { ok: false, error: "Доступ разрешён только к конфигам в домашней директории" };
  }
  const resolved = path.resolve(filePath);
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const tmp = `${resolved}.composevc.tmp`;
    fs.writeFileSync(tmp, String(content ?? ""), "utf8");
    fs.renameSync(tmp, resolved);
    const st = fs.statSync(resolved);
    return {
      ok: true,
      path: resolved,
      size: st.size,
      mtimeMs: st.mtimeMs,
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

module.exports = {
  collectAgentConfigFiles,
  scanAllConfigs,
  readConfigFile,
  writeConfigFile,
};
