const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const instructions = require("./instructions.cjs");
const { skillsSignature, buildSkillsCatalog } = require("./contextSkills.cjs");
const {
  assembleCoreBlocks,
  isComposeVcRepo,
} = require("./prompts/assembler.cjs");

const ignoredNames = new Set(["node_modules", ".git", "dist", "build", ".next", ".vite", "coverage"]);

/**
 * Hard caps for volatile prompt blocks. `git status --short` is unbounded on
 * disk — a large dirty repository can list thousands of paths — and an
 * uncapped block would inflate the system prompt of every single request.
 */
const GIT_STATUS_MAX_LINES = 120;
const PROMPT_BLOCK_MAX_CHARS = 12000;

/** Truncate one prompt block, leaving an explicit note behind. */
function truncatePromptBlock(text, maxChars, label) {
  const value = typeof text === "string" ? text : "";
  if (!value || value.length <= maxChars) return value;
  const note = `…[${label || "block"} truncated: ${value.length - maxChars} of ${value.length} chars omitted]`;
  const keep = Math.max(0, maxChars - note.length - 1);
  return `${value.slice(0, keep)}\n${note}`;
}

function execGit(args, cwd) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 4000 }, (error, stdout) => {
      resolve(error ? "" : stdout.trim());
    });
  });
}

async function getGitStatus(rootPath) {
  if (!rootPath) return null;

  const isGitDir = await execGit(["rev-parse", "--is-inside-work-tree"], rootPath);
  if (isGitDir !== "true") return null;

  const [branch, status, log] = await Promise.all([
    execGit(["branch", "--show-current"], rootPath),
    execGit(["status", "--short"], rootPath),
    execGit(["log", "--oneline", "-n", "5"], rootPath),
  ]);

  // Bound the changed-path list: an unbounded status (thousands of dirty files)
  // used to be injected into the system prompt verbatim.
  const statusLines = String(status || "")
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
  const shown = statusLines.slice(0, GIT_STATUS_MAX_LINES);
  if (statusLines.length > GIT_STATUS_MAX_LINES) {
    shown.push(`…(${statusLines.length - GIT_STATUS_MAX_LINES} more changed entries not shown)`);
  }

  return [
    `Current branch: ${branch || "(detached)"}`,
    `Status:\n${shown.length ? shown.join("\n") : "(clean)"}`,
    `Recent commits:\n${log || "(no commits)"}`,
  ].join("\n\n");
}

async function buildTreeSummary(rootPath, currentPath, depth, lines) {
  if (depth > 3 || lines.length > 200) return;

  let dirents;
  try {
    dirents = await fs.promises.readdir(currentPath, { withFileTypes: true });
  } catch {
    return;
  }

  const entries = dirents
    .filter((entry) => !ignoredNames.has(entry.name) && !entry.name.startsWith("."))
    .sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, 40);

  for (const entry of entries) {
    const indent = "  ".repeat(depth);
    const entryPath = path.join(currentPath, entry.name);
    lines.push(`${indent}${entry.isDirectory() ? entry.name + "/" : entry.name}`);
    if (entry.isDirectory()) {
      await buildTreeSummary(rootPath, entryPath, depth + 1, lines);
    }
  }
}

async function getProjectTree(rootPath) {
  if (!rootPath) return null;
  const lines = [];
  await buildTreeSummary(rootPath, rootPath, 0, lines);
  // Same truncation guard as git status: path names can be long enough to
  // overflow the prompt budget even with the line cap above.
  return truncatePromptBlock(lines.join("\n"), PROMPT_BLOCK_MAX_CHARS, "project tree");
}

const cache = new Map();

/* ---------------------------------------------------------------------------
 * Skill scout (background "find matching skills before the turn" agent).
 *
 * Settings live in one small userData JSON file so the scout can be tuned
 * without code changes. A missing/corrupt file always falls back to the safe
 * defaults below; every consumer reads the resolved values through
 * `getSkillScoutConfig()` instead of hard-coding its own literals.
 * ------------------------------------------------------------------------- */

const SKILL_SCOUT_SETTINGS_FILE = "skill-scout.json";
const SKILL_SCOUT_DEFAULTS = Object.freeze({
  enabled: true,
  chunkSize: 25,
  maxSkills: 20,
  maxCharsPerSkill: 1200,
});
const SKILL_SCOUT_LIMITS = Object.freeze({
  chunkSize: { min: 1, max: 200 },
  maxSkills: { min: 1, max: 100 },
  maxCharsPerSkill: { min: 200, max: 8000 },
});

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function normalizeSkillScoutConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const defaults = SKILL_SCOUT_DEFAULTS;
  return {
    enabled: src.enabled === undefined || src.enabled === null ? defaults.enabled : src.enabled !== false,
    chunkSize: clampInt(src.chunkSize, SKILL_SCOUT_LIMITS.chunkSize.min, SKILL_SCOUT_LIMITS.chunkSize.max, defaults.chunkSize),
    maxSkills: clampInt(src.maxSkills, SKILL_SCOUT_LIMITS.maxSkills.min, SKILL_SCOUT_LIMITS.maxSkills.max, defaults.maxSkills),
    maxCharsPerSkill: clampInt(
      src.maxCharsPerSkill,
      SKILL_SCOUT_LIMITS.maxCharsPerSkill.min,
      SKILL_SCOUT_LIMITS.maxCharsPerSkill.max,
      defaults.maxCharsPerSkill
    ),
  };
}

/**
 * Resolved skill scout config: defaults overlaid with `<userData>/skill-scout.json`.
 * Synchronous on purpose — it is called inside request paths. Best-effort: a
 * missing or broken settings file yields the defaults, never a throw.
 */
// Hand-edited file read on every request: a few seconds of reuse spares the
// sync disk read without making edits feel stale.
const SKILL_SCOUT_CONFIG_TTL_MS = 3000;
const skillScoutConfigCache = new Map();

function getSkillScoutConfig(userDataPath) {
  const base = typeof userDataPath === "string" ? userDataPath.trim() : "";
  if (!base) return { ...SKILL_SCOUT_DEFAULTS };
  const cached = skillScoutConfigCache.get(base);
  if (cached && Date.now() - cached.at < SKILL_SCOUT_CONFIG_TTL_MS) return { ...cached.value };
  let value;
  try {
    const raw = fs.readFileSync(path.join(base, SKILL_SCOUT_SETTINGS_FILE), "utf8");
    value = normalizeSkillScoutConfig(JSON.parse(raw));
  } catch {
    value = { ...SKILL_SCOUT_DEFAULTS };
  }
  skillScoutConfigCache.set(base, { at: Date.now(), value });
  return { ...value };
}

function normalizeRootKey(rootPath) {
  if (typeof rootPath !== "string") return "";
  return rootPath.trim().replace(/[\\/]+$/, "");
}

async function buildSystemPrompt({
  rootPath,
  projectName,
  userDataPath,
  panelId,
  excludeToolNames,
}) {
  const excludeKey = Array.isArray(excludeToolNames) && excludeToolNames.length
    ? [...excludeToolNames].sort().join(",")
    : "-";
  const cacheBase = `${normalizeRootKey(rootPath) || "no-project"}::${userDataPath || "no-user-data"}`;
  const panelKey = panelId ? `::panel:${panelId}` : "::panel:-";
  const cacheKey = `${cacheBase}${panelKey}::ex:${excludeKey}::skills:${skillsSignature(userDataPath)}`;
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  const [gitStatus, tree, rawInstr] = await Promise.all([
    getGitStatus(rootPath),
    Promise.resolve(getProjectTree(rootPath)),
    instructions.readAllInstructions(userDataPath, rootPath, panelId),
  ]);

  const instr = rawInstr && typeof rawInstr === "object" ? rawInstr : {};
  const globalInstructions = typeof instr.global === "string" ? instr.global.trim() : "";
  const projectInstructions = typeof instr.project === "string" ? instr.project.trim() : "";
  const isIsolated = instr.isolated === true;

  const sections = assembleCoreBlocks({
    role: "main",
    hasProject: Boolean(rootPath),
    isComposeVc: isComposeVcRepo(rootPath, projectName),
    excludeTools: excludeToolNames,
    rootPath,
  });

  if (rootPath) {
    const label =
      typeof projectName === "string" && projectName.trim()
        ? projectName.trim()
        : path.basename(rootPath);
    sections.push(
      `Open project: ${label} (${rootPath})`
    );
  } else {
    sections.push(
      "No project folder is currently open."
    );
  }

  if (globalInstructions) {
    sections.push(
      `Global custom instructions (applied to all projects):\n${globalInstructions}`
    );
  }

  if (projectInstructions) {
    const scope = isIsolated
      ? "Project custom instructions isolated to this chat panel (.lopster/panel-instructions; the shared project instructions do NOT apply here):"
      : "Project custom instructions (specific to this project, .lopster/instructions.md):";
    sections.push(`${scope}\n${projectInstructions}`);
  } else if (isIsolated) {
    sections.push(
      "Project instructions are isolated to this chat panel and are currently empty — the shared project instructions do not apply in this panel."
    );
  }

  if (tree) {
    sections.push(
      `Project file tree (partial):\n${tree}`
    );
  }

  if (gitStatus) {
    sections.push(
      `Git status:\n${gitStatus}`
    );
  }

  const prompt = sections.join("\n\n");
  const cachePrefix = `${cacheBase}::panel:`;
  for (const key of cache.keys()) {
    if (key !== cacheKey && key.startsWith(cachePrefix)) cache.delete(key);
  }
  cache.set(cacheKey, prompt);
  return prompt;
}

/**
 * @param {{ rootPath?: string, projectName?: string, userDataPath?: string, query?: string, panelId?: string, excludeToolNames?: string[] }} opts
 */
async function buildSystemPromptWithCatalogs({
  rootPath,
  projectName,
  userDataPath,
  query,
  panelId,
  excludeToolNames,
}) {
  const base = await buildSystemPrompt({
    rootPath,
    projectName,
    userDataPath,
    panelId,
    excludeToolNames,
  });
  const queryForCatalog =
    typeof query === "string" && query.trim() ? query : "";
  let mcpCatalog = "";
  try {
    const mcp = require("../mcp/mcpManager.cjs");
    const binding = await mcp.listProjectServers(userDataPath, rootPath || null);
    const allowed = new Set(binding.serverIds || []);
    const servers = (await mcp.listServers(userDataPath)).filter((server) => server.enabled !== false && allowed.has(server.id));
    if (servers.length) {
      const lines = servers.map((server) => {
        // Never interpolate a missing field: an unnamed/untyped/unqueried server
        // used to inject the literal text "undefined" into the prompt.
        const name =
          typeof server.name === "string" && server.name.trim()
            ? server.name.trim()
            : typeof server.id === "string" && server.id.trim()
              ? server.id.trim()
              : "(unnamed server)";
        const type = typeof server.type === "string" && server.type.trim() ? server.type.trim() : "unknown";
        const status = typeof server.status === "string" && server.status.trim() ? server.status.trim() : "unknown";
        const toolCount = Array.isArray(server.tools) ? server.tools.length : 0;
        return `- ${name} [${type}] ${status}; ${toolCount} tools`;
      });
      mcpCatalog =
        "MCP servers enabled for this project:\n" + lines.join("\n") +
        "\nOnly these MCP servers are available. Do not call mcp__ tools from servers that are not in this list.";
    }
  } catch {
    mcpCatalog = "";
  }
  // Skills: compact index only; the model loads full SKILL.md through the `skill` tool.
  let skillCatalog = "";
  try {
    skillCatalog = await buildSkillsCatalog(userDataPath, queryForCatalog);
  } catch {
    skillCatalog = "";
  }
  return [base, mcpCatalog, skillCatalog].filter(Boolean).join("\n\n");
}

function invalidateContextCache(rootPath) {
  const root = normalizeRootKey(rootPath);
  if (root) {
    const prefix = `${root}::`;
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  } else {
    cache.clear();
  }
}

module.exports = {
  buildSystemPrompt,
  buildSystemPromptWithCatalogs,
  buildSkillsCatalog,
  // Prompt-cache key for the skills state (A5/M4). Exported so the signature can
  // be unit-tested directly instead of through the whole prompt builder; it is
  // an internal helper of `buildSystemPrompt` and is not used anywhere else.
  skillsSignature,
  // Skill scout runtime config (defaults + userData/skill-scout.json override).
  getSkillScoutConfig,
  normalizeSkillScoutConfig,
  SKILL_SCOUT_DEFAULTS,
  SKILL_SCOUT_LIMITS,
  SKILL_SCOUT_SETTINGS_FILE,
  invalidateContextCache,
};
