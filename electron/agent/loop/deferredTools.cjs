"use strict";

/**
 * On-demand tools. Every model step resends the whole tool list, so rarely used
 * builtins cost context on every request of every turn. Only the core set is
 * sent with full schemas; the rest are listed by name in `load_tools` and join
 * the list once loaded (or once the model calls one directly by name).
 * MCP tools are not deferred: the user enables them per project on purpose.
 */

const LOAD_TOOLS = "load_tools";

const CORE_TOOLS = new Set([
  "read_file",
  "edit_file",
  "create_file",
  "list_dir",
  "grep",
  "bash",
  "bash_read",
  "git",
  "ask_user",
  "web_search",
  "web_fetch",
  "skill",
  "memory_search",
  "memory_write",
  "spawn_subagent",
  "wait_subagents",
  "compact_history",
]);

const SUMMARY_CHARS = 110;

function isDeferrable(tool, { thinkingMax = false } = {}) {
  const name = tool?.name;
  if (!name || CORE_TOOLS.has(name) || name === LOAD_TOOLS) return false;
  if (name.startsWith("mcp__")) return false;
  // Thinking-max requires the think tool on the very first step.
  if (name === "think" && thinkingMax) return false;
  return true;
}

/** First sentence of a description, one line, capped. */
function summarize(description) {
  const firstLine = String(description || "").split("\n").find((line) => line.trim()) || "";
  const sentence = firstLine.trim().replace(/\s+/g, " ").split(/(?<=\.)\s/)[0];
  return sentence.length > SUMMARY_CHARS ? `${sentence.slice(0, SUMMARY_CHARS - 1).trimEnd()}…` : sentence;
}

function buildLoadToolsSchema(deferred) {
  const lines = deferred.map((tool) => `- ${tool.name}: ${summarize(tool.description)}`);
  return {
    name: LOAD_TOOLS,
    description:
      "More tools exist but are not loaded, to keep context small. Load the ones the task needs " +
      "(they become callable from the next step); never load tools just in case.\n" +
      lines.join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        names: { type: "array", items: { type: "string" }, description: "Tool names from the list above" },
      },
      required: ["names"],
    },
    isReadOnly: true,
  };
}

/**
 * Tracks which deferred tools are loaded for one agent run.
 * `all` is the full schema list from the registry (refreshable).
 */
function createDeferredTools({ thinkingMax = false, history = [] } = {}) {
  const loaded = new Set();
  let all = [];

  const deferrableNames = () => new Set(all.filter((t) => isDeferrable(t, { thinkingMax })).map((t) => t.name));

  const api = {
    setAll(tools) {
      all = Array.isArray(tools) ? tools : [];
    },
    /** Schemas actually sent to the model this step. */
    visible() {
      const deferrable = deferrableNames();
      const out = all.filter((t) => !deferrable.has(t.name) || loaded.has(t.name));
      const pending = all.filter((t) => deferrable.has(t.name) && !loaded.has(t.name));
      if (pending.length) out.push(buildLoadToolsSchema(pending));
      return out;
    },
    isDeferred(name) {
      return deferrableNames().has(name) && !loaded.has(name);
    },
    /** Mark tools loaded; returns { loaded, unknown, already }. */
    load(names) {
      const deferrable = deferrableNames();
      const known = new Set(all.map((t) => t.name));
      const result = { loaded: [], unknown: [], already: [] };
      for (const raw of Array.isArray(names) ? names : [names]) {
        const name = String(raw || "").trim();
        if (!name) continue;
        if (!known.has(name)) result.unknown.push(name);
        else if (!deferrable.has(name) || loaded.has(name)) result.already.push(name);
        else {
          loaded.add(name);
          result.loaded.push(name);
        }
      }
      return result;
    },
  };

  // A tool used earlier in this chat stays loaded, so a follow-up turn keeps its
  // schema (and the provider's prompt cache) without another load_tools step.
  for (const message of Array.isArray(history) ? history : []) {
    for (const call of message?.toolCalls || []) {
      if (call?.name && call.name !== LOAD_TOOLS) loaded.add(call.name);
    }
  }
  return api;
}

function loadToolsOutcome(deferred, input) {
  const { loaded, unknown, already } = deferred.load(input?.names);
  if (!loaded.length && !already.length) {
    return { ok: false, error: `No such tools: ${unknown.join(", ") || "(none given)"}. Use names from the load_tools list.` };
  }
  const parts = [];
  if (loaded.length) parts.push(`Loaded: ${loaded.join(", ")}. Call them from the next step.`);
  if (already.length) parts.push(`Already available: ${already.join(", ")}.`);
  if (unknown.length) parts.push(`Unknown: ${unknown.join(", ")}.`);
  return { ok: true, data: parts.join(" ") };
}

module.exports = { LOAD_TOOLS, CORE_TOOLS, createDeferredTools, loadToolsOutcome, summarize };
