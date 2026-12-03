const store = require("../globalMemory/store.cjs");

module.exports = {
  name: "memory_write",
  description:
    "Save DURABLE knowledge to the SHARED GLOBAL MEMORY (Markdown in the app's userData, visible to every chat and project). " +
    "Worth saving: root cause + fix of a non-trivial bug, decisions and why, lessons, stable user preferences and rules, environment/project facts that took effort to discover, unfinished TODOs. " +
    "Not worth saving: routine edits that git already shows, step-by-step narration, anything re-derivable in a minute, secrets. " +
    "Each entry stands alone — a future agent must act on it without this chat: a specific one-line title, then what / why / how to apply, with exact paths, commands and error text. One fact per entry; batch several with `entries`. " +
    "An entry of the same kind with nearly the same title saved this or last month is skipped and reported — add the new detail under a sharper title instead of repeating. " +
    "Entries are filed into journal/<project>/<YYYY-MM>/ chunks (topic → also topics/<topic>/).",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: store.KINDS.filter((kind) => kind !== "turn"),
        description: "mistake | fix | action | change | decision | lesson | fact | preference | todo | note",
      },
      title: { type: "string", description: "One line: what happened / what to remember." },
      content: {
        type: "string",
        description: "Details: symptoms, exact error text, cause, fix, commands, paths, why. Markdown allowed.",
      },
      tags: { type: "array", items: { type: "string" } },
      files: { type: "array", items: { type: "string" }, description: "Files involved (project-relative or absolute)." },
      topic: {
        type: "string",
        description: "Optional durable topic (e.g. 'electron packaging', 'project X build'): the entry is also appended to topics/<topic>.md.",
      },
      entries: {
        type: "array",
        description: "Several entries at once (each with the fields above).",
        items: {
          type: "object",
          properties: {
            kind: { type: "string" },
            title: { type: "string" },
            content: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            files: { type: "array", items: { type: "string" } },
            topic: { type: "string" },
          },
        },
      },
    },
  },
  async execute(input = {}, context = {}) {
    if (!context.userDataPath) throw new Error("memory_write: userData is unavailable");
    const items = Array.isArray(input.entries) && input.entries.length ? input.entries : [input];
    const base = {
      rootPath: context.rootPath || null,
      project: context.projectName || null,
      sessionId: context.sessionId || null,
      source: context.isSubagent ? "subagent" : "agent",
    };
    const written = [];
    const skipped = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      if (!String(item.title || "").trim() && !String(item.content || "").trim()) continue;
      const entry = { ...base, ...item };
      const duplicate = await store.findDuplicate(context.userDataPath, entry);
      if (duplicate) {
        skipped.push({ title: String(item.title || "").trim(), duplicateOf: duplicate });
        continue;
      }
      written.push(await store.appendEntry(context.userDataPath, entry));
    }
    if (!written.length && !skipped.length) throw new Error("memory_write: give at least a title or content");
    return {
      ok: true,
      written: written.length,
      entries: written,
      ...(skipped.length ? { skipped, note: "Already in memory — skipped. Write only what is new." } : {}),
      root: store.rootOf(context.userDataPath),
    };
  },
};
