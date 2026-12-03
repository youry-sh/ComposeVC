const { path, fs } = require("./00-requires.cjs");
const { rootOf, CHAT_READ_CHARS, READ_PAGE_LINES, toPosix } = require("./root-folder.cjs");
const { oneLine } = require("./normalize-settings.cjs");
const { chatFiles, messageText } = require("./walk-files.cjs");
const { readJsonSafe } = require("./read-json-safe.cjs");


function resolveInsideRoot(userDataPath, rel) {
  const root = rootOf(userDataPath);
  const clean = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const full = path.resolve(root, clean);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("path is outside global memory");
  if (clean.split("/").some((part) => part.startsWith("."))) throw new Error("index files are not readable");
  return full;
}


/** Read a memory chunk by relative path, or a slice of a chat transcript by id. */
function read(userDataPath, input = {}) {
  if (input.chat) {
    const sessionId = String(input.chat).trim();
    if (!/^[A-Za-z0-9_.-]{1,160}$/.test(sessionId)) throw new Error("invalid chat id");
    const item = chatFiles(userDataPath).find((entry) => entry.sessionId === sessionId);
    if (!item) throw new Error(`chat not found: ${sessionId}`);
    const session = readJsonSafe(item.file);
    const messages = Array.isArray(session?.messages) ? session.messages : [];
    const from = Math.max(0, Math.floor(Number(input.from) || 0));
    const count = Math.min(60, Math.max(1, Math.floor(Number(input.count) || 12)));
    const withTools = input.include_tool_output === true;
    const slice = messages.slice(from, from + count).map((message, k) => {
      const text = messageText(message, true);
      const shown = message.role === "tool" && !withTools ? oneLine(text, 300) : text;
      return {
        index: from + k,
        role: message.role === "tool" ? `tool:${message.toolName || ""}` : message.role,
        text: shown.length > CHAT_READ_CHARS ? `${shown.slice(0, CHAT_READ_CHARS)}… [${shown.length} chars]` : shown,
      };
    });
    return {
      chat: sessionId,
      folder: `chats/${item.project}`,
      title: session?.title || null,
      updatedAt: session?.updatedAt || null,
      totalMessages: messages.length,
      from,
      nextFrom: from + slice.length < messages.length ? from + slice.length : null,
      messages: slice,
    };
  }
  const file = resolveInsideRoot(userDataPath, input.file || input.path);
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const limit = Math.min(READ_PAGE_LINES, Math.max(1, Math.floor(Number(input.limit) || READ_PAGE_LINES)));
  // Negative offset = from the end (chunks grow at the bottom).
  const raw = Math.floor(Number(input.offset) || 0);
  const start = raw < 0 ? Math.max(0, lines.length + raw) : raw;
  const slice = lines.slice(start, start + limit);
  return {
    file: toPosix(path.relative(rootOf(userDataPath), file)),
    totalLines: lines.length,
    offset: start,
    nextOffset: start + slice.length < lines.length ? start + slice.length : null,
    content: slice.map((line, i) => `${start + i + 1}| ${line}`).join("\n"),
  };
}


// ── map: navigate folders and chunks ──────────────────────────────────────

function emptyAgg() {
  return { chunks: 0, entries: 0, bytes: 0, first: null, last: null, kinds: {} };
}


function addAgg(agg, item, meta) {
  agg.chunks += 1;
  agg.entries += meta.entries || 0;
  agg.bytes += item.size;
  if (meta.first && (!agg.first || meta.first < agg.first)) agg.first = meta.first;
  if (meta.last && (!agg.last || meta.last > agg.last)) agg.last = meta.last;
  for (const [kind, count] of Object.entries(meta.kinds || {})) agg.kinds[kind] = (agg.kinds[kind] || 0) + count;
}
module.exports = { resolveInsideRoot, read, emptyAgg, addAgg };
