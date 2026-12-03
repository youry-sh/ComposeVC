/**
 * Per-chat tool levers. A chat panel can switch any tool off for its own runs:
 * the schema is dropped (agentLoop excludeToolNames), calls by name/alias are
 * refused, and the system-prompt sections that only teach those tools are cut
 * so they stop costing context. Tools added later (registry, MCP) show up in
 * the catalog automatically — their usage text lives in their own description,
 * which disappears together with the schema.
 */
const registry = require("../tools/registry.cjs");

/**
 * System-prompt sections bound to tools. A section is removed only when EVERY
 * tool it lists is disabled (e.g. GLOBAL MEMORY stays while memory_search is on).
 * Matched against the start of each "\n\n" paragraph of the prompt.
 */
const SECTION_TOOLS = [
  [/^(?:MEMORY INSTRUCTIONS|ИНСТРУКЦИИ ПО ПАМЯТИ)/, ["memory_write", "memory_search"]],
  [/^(?:CODING INSTRUCTIONS|ИНСТРУКЦИИ ПО РАЗРАБОТКЕ)/, ["read_file", "edit_file", "create_file"]],
  [/^(?:MULTI-AGENT INSTRUCTIONS|ИНСТРУКЦИИ ПО МУЛЬТИ-АГЕНТНОСТИ)/, ["spawn_subagent", "spawn_subagent_batch", "wait_subagents"]],
  [/^## Skills \(load on demand\)/, ["skill", "skill_install"]],
];

/** Builtin groups for the levers UI; unknown (future) tools land in "Прочее". */
const GROUPS = [
  ["Файлы", ["read_file", "edit_file", "create_file", "list_dir", "grep", "archive"]],
  ["Терминал", ["bash", "bash_read", "wsl", "git"]],
  ["Сеть", ["web_search", "web_fetch", "freeserp", "http", "proxy_manager", "tor"]],
  ["Разведка", ["shodan", "shapi", "urlscan"]],
  ["Память и мышление", ["memory_write", "memory_search", "think", "compact_history", "work_timer"]],
  ["Агенты", ["spawn_subagent", "spawn_subagent_batch", "wait_subagents"]],
  ["Человек", ["ask_user", "demo_design", "ask_otp"]],
  ["IDE", ["mcp_manager", "skill", "skill_install", "runner", "tasks"]],
];

function normalizeExcluded(names) {
  const set = new Set();
  for (const name of Array.isArray(names) ? names : []) {
    const value = String(name || "").trim();
    if (value) set.add(value);
  }
  return set;
}

/** Remove the prompt sections that only concern disabled tools, then name what is off. */
function stripDisabledToolInstructions(prompt, excludeNames) {
  const excluded = normalizeExcluded(excludeNames);
  if (!excluded.size || typeof prompt !== "string") return prompt;
  const kept = [];
  for (const part of prompt.split("\n\n")) {
    const head = part.trimStart();
    const rule = SECTION_TOOLS.find(([pattern]) => pattern.test(head));
    if (rule && rule[1].every((tool) => excluded.has(tool))) continue;
    kept.push(part);
  }
  const list = [...excluded].sort();
  kept.push(
    "TOOLS DISABLED IN THIS CHAT (by the user, via the chat's levers): " +
      list.map((name) => `\`${name}\``).join(", ") +
      ". They are not available: do not call them (or their aliases) and ignore any instruction above that relies on them. " +
      "Reach the goal with the tools you do have; if that is impossible, say which lever the user would need to turn back on."
  );
  return kept.join("\n\n");
}

/** True when a model-emitted call targets a disabled tool, directly or via an alias. */
function isExcludedCall(name, excluded) {
  if (!excluded || !excluded.size || !name) return false;
  if (excluded.has(name)) return true;
  const resolved = registry.normalizeToolName(name);
  return Boolean(resolved && excluded.has(resolved));
}

function shortDescription(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  const sentence = clean.split(/(?<=[.!?])\s/)[0] || clean;
  return sentence.length > 140 ? `${sentence.slice(0, 137)}…` : sentence;
}

const withTimeout = (promise, ms, fallback) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);

/**
 * Every tool the agent could get in a chat: builtin registry and the MCP tools
 * of the project. Grouped for the levers modal.
 */
async function buildToolCatalog(userDataPath, rootPath = null) {
  const groupOf = new Map();
  for (const [group, names] of GROUPS) for (const name of names) groupOf.set(name, group);
  const items = registry.TOOLS.map((tool) => ({
    name: tool.name,
    description: shortDescription(tool.description),
    group: groupOf.get(tool.name) || "Прочее",
    source: "builtin",
  }));
  const seen = new Set(items.map((item) => item.name));
  if (userDataPath) {
    try {
      const mcp = require("../mcp/mcpManager.cjs");
      const remote = await withTimeout(mcp.getEnabledToolSchemas(userDataPath, { rootPath }), 4000, []);
      for (const tool of remote || []) {
        if (!tool?.name || seen.has(tool.name)) continue;
        seen.add(tool.name);
        items.push({
          name: tool.name,
          description: shortDescription(String(tool.description || "").replace(/^\[MCP: [^\]]*\]\s*/, "")),
          group: `MCP · ${tool.mcpServer || "server"}`,
          source: "mcp",
        });
      }
    } catch {
      /* MCP servers are optional */
    }
  }
  return items;
}

module.exports = { stripDisabledToolInstructions, isExcludedCall, buildToolCatalog, SECTION_TOOLS };
