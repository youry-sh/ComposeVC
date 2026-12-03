const readFile = require("./readFile.cjs");
const readImage = require("./readImage.cjs");
const editFile = require("./editFile.cjs");
const createFile = require("./createFile.cjs");
const listDir = require("./listDir.cjs");
const grepTool = require("./grepTool.cjs");
const bash = require("./bash.cjs");
const bashRead = require("./bashRead.cjs");
const wsl = require("./wsl.cjs");
const compactHistory = require("./compactHistory.cjs");
const workTimer = require("./workTimer.cjs");
const think = require("./think.cjs");
const memoryWrite = require("./memoryWrite.cjs");
const memorySearch = require("./memorySearch.cjs");
const webSearch = require("./webSearch.cjs");
const webFetch = require("./webFetch.cjs");
const askUser = require("./askUser.cjs");
const demoDesign = require("./demoDesign.cjs");
const askOtp = require("./askOtp.cjs");
const spawnSubagent = require("./spawnSubagent.cjs");
const spawnSubagentBatch = require("./spawnSubagentBatch.cjs");
const waitSubagents = require("./waitSubagents.cjs");
const httpTool = require("./httpTool.cjs");
const proxyManager = require("./proxyManager.cjs");
const shodanTool = require("./shodanTool.cjs");
const shapiTool = require("./shapiTool.cjs");
const urlscanTool = require("./urlscanTool.cjs");
const freeserpTool = require("./freeserpTool.cjs");
const torTool = require("./torTool.cjs");
const archiveTool = require("./archiveTool.cjs");
const mcpManagerTool = require("./mcpManagerTool.cjs");
const gitTool = require("./gitTool.cjs");
const runnerTool = require("./runnerTool.cjs");
const skillTool = require("./skillTool.cjs");
const skillInstallTool = require("./skillInstallTool.cjs");
const verifyTool = require("./verifyCode.cjs");
const restoreBackup = require("./restoreBackup.cjs");

const TOOLS = [
  readFile,
  readImage,
  editFile,
  createFile,
  listDir,
  grepTool,
  bash,
  bashRead,
  wsl,
  compactHistory,
  workTimer,
  think,
  memoryWrite,
  memorySearch,
  webSearch,
  webFetch,
  freeserpTool,
  httpTool,
  askUser,
  demoDesign,
  askOtp,
  spawnSubagent,
  spawnSubagentBatch,
  waitSubagents,
  proxyManager,
  shodanTool,
  shapiTool,
  urlscanTool,
  torTool,
  archiveTool,
  mcpManagerTool,
  gitTool,
  runnerTool,
  skillTool,
  skillInstallTool,
  verifyTool,
  restoreBackup,
];

/** Common aliases the model may emit */
const TOOL_ALIASES = {
  // Background shell log reader (bash background=true -> bash_read)
  "bash-read": "bash_read",
  "read-image": "read_image",
  readImage: "read_image",
  vision: "read_image",
  bashread: "bash_read",
  bash_log: "bash_read",
  bashlog: "bash_read",
  read_bash: "bash_read",
  bg_read: "bash_read",
  bg_log: "bash_read",
  task_log: "bash_read",
  background_log: "bash_read",
  background_list: "bash_read",
  timer: "work_timer",
  worktimer: "work_timer",
  minimum_work_timer: "work_timer",
  glob: "grep",
  search: "grep",
  find: "grep",
  shodan_search: "shodan",
  shodan_search_api: "shodan",
  passive_shodan: "shodan",
  shodan_api: "shapi",
  shodan_api_search: "shapi",
  shodan_host: "shapi",
  sh_api: "shapi",
  shapi_search: "shapi",
  urlscan_search: "urlscan",
  freeserp_search: "freeserp",
  free_serp: "freeserp",
  freeserp_ai: "freeserp",
  memory: "memory_search",
  search_memory: "memory_search",
  memory_grep: "memory_search",
  memory_read: "memory_search",
  global_memory: "memory_search",
  remember: "memory_write",
  write_memory: "memory_write",
  memory_note: "memory_write",
  save_memory: "memory_write",
  urlscan_io: "urlscan",
  url_scan: "urlscan",
  urlscanio: "urlscan",
  // Deep research transports (Omniscout + any chat that needs primary sources)
  onion: "tor",
  on: "tor",
  tor_fetch: "tor",
  tor_search: "tor",
  onion_search: "tor",
  deepweb: "tor",
  darkweb: "tor",
  wayback_machine: "archive",
  wayback: "archive",
  common_crawl: "archive",
  web_archive: "archive",
  archive_org: "archive",
  // OTP / verification code pause
  ask_code: "ask_otp",
  ask_code_otp: "ask_otp",
  request_otp: "ask_otp",
  otp: "ask_otp",
  verification_code: "ask_otp",
  enter_otp: "ask_otp",
  wait_otp: "ask_otp",
  generate_identity: "ask_otp",
  generate_dob: "ask_otp",
  generate_address: "ask_otp",
  fake_email: "ask_otp",
  fake_phone: "ask_otp",
  fake_name: "ask_otp",
  fake_identity: "ask_otp",
  // Local project file history ("History" tab)
  history_changes: "cvc_changes",
  file_history: "cvc_changes",
  what_changed: "cvc_changes",
  history_revert: "cvc_revert",
  revert_file: "cvc_revert",
  rollback_file: "cvc_revert",
  // batch / wave subagents
  spawn_batch: "spawn_subagent_batch",  subagent_batch: "spawn_subagent_batch",
  batch_subagents: "spawn_subagent_batch",
  batch_spawn: "spawn_subagent_batch",
  mass_spawn: "spawn_subagent_batch",
  wave_subagents: "spawn_subagent_batch",
  parallel_batch: "spawn_subagent_batch",
  wait_subagents: "wait_subagents",
  wait_background_subagents: "wait_subagents",
  await_subagents: "wait_subagents",
  // HTTP API client (JSON/raw; prefer over web_fetch for APIs)
  http_request: "http",
  http_client: "http",
  fetch_json: "http",
  api_request: "http",
  request: "http",
  curl: "http",
  // proxy management (providers, accounts, custom providers, routing)
  proxy_management: "proxy_manager",
  manage_proxy: "proxy_manager",
  proxy_tool: "proxy_manager",
  proxymanager: "proxy_manager",
  proxy_manager: "proxy_manager",
  // Runner tab (background autonomous jobs)
  runners: "runner",
  runner_tool: "runner",
  manage_runner: "runner",
  manage_runners: "runner",
  runner_manager: "runner",
  background_runner: "runner",
  create_runner: "runner",
  // Skills (installed SKILL.md knowledge packs, loaded on demand)
  skills: "skill",
  load_skill: "skill",
  read_skill: "skill",
  skill_tool: "skill",
  skill_store: "skill",
  install_skill: "skill_install",
  skills_install: "skill_install",
  add_skill: "skill_install",
  verify_code: "verify",
  code_verify: "verify",
  verify_machine: "verify",
  machine_verify: "verify",
  code_verification: "verify",
  critical_code_verification: "verify",
  verify_financial_code: "verify",
  proof: "verify",
};
// Longest-name-first, built once — used by fuzzy tool-name recovery.
const TOOLS_BY_NAME_LENGTH = TOOLS.slice().sort((a, b) => b.name.length - a.name.length);

function normalizeToolName(name) {
  if (!name || typeof name !== "string") return name;
  const trimmed = name.trim();
  if (trimmed.startsWith("mcp__")) return trimmed;
  const exact = TOOLS.find((tool) => tool.name === trimmed);
  if (exact) return trimmed;
  const lower = trimmed.toLowerCase();
  if (TOOL_ALIASES[lower]) return TOOL_ALIASES[lower];
  const compact = trimmed.replace(/[^a-zA-Z0-9_]/g, "");
  const compactLower = compact.toLowerCase();
  if (TOOL_ALIASES[compactLower]) return TOOL_ALIASES[compactLower];
  const repeated = TOOLS_BY_NAME_LENGTH.find(
    (tool) => compact.length > tool.name.length && compact.replaceAll(tool.name, "") === ""
  );
  if (repeated) return repeated.name;
  const embedded = TOOLS_BY_NAME_LENGTH.find((tool) => compact.includes(tool.name));
  if (embedded) return embedded.name;
  return trimmed;
}

function getTool(name) {
  const normalized = normalizeToolName(name);
  return TOOLS.find((tool) => tool.name === normalized);
}

/**
 * A tool that cannot run in this environment (no credentials configured) must
 * not be offered to the model: the call can only fail.
 */
function isToolAvailable(tool, context) {
  if (typeof tool.isAvailable !== "function") return true;
  try {
    return tool.isAvailable(context) !== false;
  } catch {
    return true;
  }
}

const { getToolDescription } = require("../agent/prompts/toolSpecs.cjs");

function withStatusLabelSchema(schema) {
  if (!schema || typeof schema !== "object") return schema;
  const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  if (props.status_label) return schema;
  return {
    ...schema,
    properties: {
      ...props,
      status_label: {
        type: "string",
        description:
          "Optional short 2-6 word human-readable phrase in the user's language describing what this tool step is doing right now (e.g. 'Reading ChatPanel markup', 'Running the project build').",
      },
    },
  };
}

function getToolSchemas({ excludeNames, toolContext } = {}) {
  const excluded = new Set(excludeNames || []);
  return TOOLS.filter((tool) => !excluded.has(tool.name) && isToolAvailable(tool, toolContext)).map((tool) => ({
    name: tool.name,
    description: getToolDescription(tool.name, tool.description),
    inputSchema: withStatusLabelSchema(tool.inputSchema),
    isReadOnly: tool.isReadOnly,
  }));
}

async function getToolSchemasAsync({ excludeNames, userDataPath, rootPath = null } = {}) {
  const base = getToolSchemas({ excludeNames, toolContext: { userDataPath } });
  if (!userDataPath) return base;
  try {
    const mcp = require("../mcp/mcpManager.cjs");
    const excluded = new Set(excludeNames || []);
    const seen = new Set(base.map((t) => t.name));
    const remote = await mcp.getEnabledToolSchemas(userDataPath, { rootPath });
    for (const tool of remote) {
      if (!tool?.name || excluded.has(tool.name) || seen.has(tool.name)) continue;
      seen.add(tool.name);
      base.push({
        ...tool,
        inputSchema: withStatusLabelSchema(tool.inputSchema),
      });
    }
  } catch {
    /* MCP servers are optional and isolated per server */
  }
  return base;
}

async function resolveTool(name, context = {}) {
  const normalized = normalizeToolName(name);
  const builtin = getTool(normalized);
  if (builtin) return { tool: builtin, name: normalized };
  const userDataPath = context?.userDataPath || null;
  if (!userDataPath) return { tool: null, name: normalized };
  if (String(normalized || "").startsWith("mcp__")) {
    try {
      const mcp = require("../mcp/mcpManager.cjs");
      const resolved = await mcp.resolvePublicTool(userDataPath, normalized, { rootPath: context?.rootPath || null });
      if (resolved) {
        return {
          name: normalized,
          mcp: true,
          tool: {
            name: normalized,
            description: resolved.tool.description,
            inputSchema: resolved.tool.inputSchema,
            isReadOnly: false,
            execute(input, ctx) {
              return mcp.callPublicTool(userDataPath, normalized, input || {}, ctx || {});
            },
          },
        };
      }
    } catch {
      /* return normal unknown-tool result below */
    }
  }
  return { tool: null, name: normalized };
}

async function dispatch(name, input, context) {
  const rawToolName = typeof name === "string" ? name : "";
  const normalizedName = normalizeToolName(name);
  const resolved = await resolveTool(normalizedName, context || {});
  const tool = resolved.tool;
  if (!tool) {
    return { ok: false, error: `Unknown tool: ${normalizedName}` };
  }
  const execName = resolved.name || normalizedName;

  const ctx = { ...(context || {}), rawToolName, originalToolName: rawToolName };
  if (ctx.signal?.aborted) {
    return { ok: false, error: "Stopped by user", aborted: true };
  }

  const normalizedInput = normalizeToolInput(execName, input || {}, ctx);
  const execInput =
    normalizedInput && typeof normalizedInput === "object" && "status_label" in normalizedInput
      ? (() => {
          const { status_label: _ignoredStatusLabel, ...rest } = normalizedInput;
          return rest;
        })()
      : normalizedInput;
  try {
    assertAllowedRoot(execName, execInput, ctx);
    const data = await tool.execute(execInput, ctx);
    if (ctx.signal?.aborted) {
      usage()?.recordToolCall(execName);
      return { ok: false, error: "Stopped by user", aborted: true };
    }
    usage()?.recordToolCall(execName);
    recordFileMutation(execName, normalizedInput, data);
    return { ok: true, data };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const aborted =
      error?.name === "AbortError" ||
      ctx.signal?.aborted ||
      /Stopped by user/i.test(msg);
    usage()?.recordToolCall(execName, { error: !aborted });
    return { ok: false, error: msg, aborted };
  }
}

let usageStoreRef;
function usage() {
  if (usageStoreRef === undefined) {
    try {
      usageStoreRef = require("../storage/usageStore.cjs");
    } catch {
      usageStoreRef = null;
    }
  }
  return usageStoreRef;
}

/** Count files created / lines changed by the file-mutation tools (success only). */
function recordFileMutation(name, input, data) {
  if (!usageStoreRef) return;
  const countLines = (text) => {
    const s = String(text == null ? "" : text);
    return s === "" ? 0 : s.split("\n").length;
  };
  if (name === "create_file" && data && data.created) {
    usageStoreRef.recordFileCreate(countLines(input && input.content));
    return;
  }
  if (name === "edit_file" && data && typeof data.replacements === "number") {
    const hunks = Array.isArray(input && input.edits) && input.edits.length ? input.edits : [input || {}];
    let removed = 0;
    let added = 0;
    for (const hunk of hunks) {
      removed += countLines(hunk && hunk.old_string);
      added += countLines(hunk && hunk.new_string);
    }
    usageStoreRef.recordLineChange(added, removed);
  }
}

/** Dispose side effects from registered tools when a run is stopped. */
function disposeAllToolRuntime() {
  const report = {};
  for (const tool of TOOLS) {
    if (typeof tool.disposeAll !== "function") continue;
    try {
      report[tool.name] = tool.disposeAll() || { ok: true };
    } catch (e) {
      report[tool.name] = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return report;
}

function isAbsolutePathLike(p) {
  return typeof p === "string" && (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\\\"));
}

function resolveAgainstRoot(p, rootPath) {
  if (typeof p !== "string" || !p || !rootPath) return p;
  if (isAbsolutePathLike(p)) return p;
  // ".", "./", empty-ish relative → project root
  if (p === "." || p === "./" || p === ".\\") return rootPath;
  return require("path").join(rootPath, p);
}

function assertAllowedRoot(name, input, context) {
  if (!context?.allowedRoot || !["grep", "read_file", "list_dir"].includes(name)) return;
  const path = require("path");
  const allowed = path.resolve(String(context.allowedRoot));
  const target = path.resolve(String(input?.path || allowed));
  const relative = path.relative(allowed, target);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) return;
  throw new Error(`${name} path is outside the allowed root`);
}

function normalizeToolInput(name, input, context) {
  const next = { ...(input || {}) };
  // Provider-side arg parsing drops broken fields but keeps the raw text: tools
  // that can rebuild their payload (demo_design) read it from here.
  if (input && typeof input === "object" && typeof input.__raw === "string") {
    Object.defineProperty(next, "__raw", { value: input.__raw, enumerable: false, configurable: true, writable: true });
  }
  const rootPath = context?.rootPath || null;

  // grep: query/search aliases are normalized into the regex pattern.
  if (name === "grep") {
    if (next.pattern == null || next.pattern === "") {
      next.pattern = next.query ?? next.q ?? next.regex ?? next.regexp ?? next.search ?? next.text ?? next.needle;
    }
    next.path =
      next.path || next.filePath || next.file_path || next.filepath || next.absolutePath || next.absolute_path ||
      next.directory || next.dir || next.cwd || next.root || next.target_directory;
    if ((!next.path || typeof next.path !== "string") && rootPath) next.path = rootPath;
    if (typeof next.path === "string" && next.path && rootPath) next.path = resolveAgainstRoot(next.path, rootPath);
    if (!next.include && next.file_pattern) next.include = next.file_pattern;
  } else if (["read_file", "edit_file", "create_file", "list_dir"].includes(name)) {
    next.path =
      next.path ||
      next.filePath ||
      next.file_path ||
      next.filepath ||
      next.absolutePath ||
      next.absolute_path ||
      next.filename ||
      next.file ||
      next.query ||
      next.directory ||
      next.dir ||
      next.cwd ||
      next.root ||
      next.target_directory;
    // list_dir: if model omitted path entirely, default to open project root
    if (name === "list_dir" && (!next.path || typeof next.path !== "string") && rootPath) {
      next.path = rootPath;
    }
    if (typeof next.path === "string" && next.path && rootPath) {
      next.path = resolveAgainstRoot(next.path, rootPath);
    }
  }

  // Fast models sometimes emit camelCase / alternate keys for edit payloads.
  if (name === "edit_file") {
    if (typeof next.edits === "string") {
      try {
        next.edits = JSON.parse(next.edits);
      } catch {
        /* the tool reports the bad shape */
      }
    }
    if (Array.isArray(next.edits)) {
      next.edits = next.edits.map((edit) =>
        edit && typeof edit === "object"
          ? {
              ...edit,
              old_string: edit.old_string ?? edit.oldString ?? edit.old ?? edit.old_text ?? edit.oldText ?? edit.before ?? edit.search,
              new_string:
                edit.new_string ?? edit.newString ?? edit.new ?? edit.new_text ?? edit.newText ?? edit.after ?? edit.replace ?? edit.replacement,
            }
          : edit
      );
    }
    if (next.old_string == null) {
      next.old_string =
        next.oldString ?? next.old ?? next.old_text ?? next.oldText ?? next.before ?? next.search ?? next.target;
    }
    if (next.new_string == null) {
      next.new_string =
        next.newString ?? next.new ?? next.new_text ?? next.newText ?? next.after ?? next.replace ?? next.replacement;
    }
    if (next.replace_all == null && (next.replaceAll === true || next.replaceAll === false)) {
      next.replace_all = next.replaceAll;
    }
  }

  return next;
}

module.exports = {
  TOOLS,
  getTool,
  getToolSchemas,
  getToolSchemasAsync,
  resolveTool,
  dispatch,
  normalizeToolName,
  disposeAllToolRuntime,
};
