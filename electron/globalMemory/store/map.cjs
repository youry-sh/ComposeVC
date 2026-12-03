const { ensureLayout, rootOf, MAP_PAGE } = require("./root-folder.cjs");
const { chunkIndex } = require("./entry-head-re.cjs");
const { normFolder, chatFiles, memoryFiles } = require("./walk-files.cjs");
const { chatIndex } = require("./read-json-safe.cjs");
const { emptyAgg, addAgg } = require("./resolve-inside-root.cjs");


/**
 * Overview to navigate memory folder by folder. Without `folder`: top sections
 * plus chats. With `folder`: its sub-folders (aggregated) and the chunks directly
 * inside (entries, dates, kinds, projects, tags) — paged by offset.
 */
function map(userDataPath, input = {}) {
  ensureLayout(userDataPath);
  const root = rootOf(userDataPath);
  const folder = normFolder(input.folder);
  const offset = Math.max(0, Math.floor(Number(input.offset) || 0));

  if (folder === "chats" || folder.startsWith("chats/")) {
    const key = folder.split("/")[1] || "";
    const chats = chatFiles(userDataPath, key);
    if (!key) {
      const groups = new Map();
      for (const item of chats) {
        const group = groups.get(item.project) || { folder: `chats/${item.project}`, chats: 0, bytes: 0, last: null, titles: [] };
        group.chats += 1;
        group.bytes += item.size;
        const index = chatIndex(userDataPath, item);
        if (index.meta.last && (!group.last || index.meta.last > group.last)) group.last = index.meta.last;
        if (group.titles.length < 5 && index.meta.title) group.titles.push(index.meta.title);
        groups.set(item.project, group);
      }
      const list = [...groups.values()].sort((a, b) => String(b.last || "").localeCompare(String(a.last || "")));
      return { folder: "chats", totalChats: chats.length, folders: list.slice(offset, offset + MAP_PAGE), nextOffset: offset + MAP_PAGE < list.length ? offset + MAP_PAGE : null };
    }
    const page = chats.slice(offset, offset + MAP_PAGE).map((item) => {
      const index = chatIndex(userDataPath, item);
      return { chat: item.sessionId, title: index.meta.title || null, messages: index.meta.messages || 0, updatedAt: index.meta.updatedAt || null, bytes: item.size };
    });
    return { folder, totalChats: chats.length, chats: page, nextOffset: offset + page.length < chats.length ? offset + page.length : null };
  }

  const files = memoryFiles(userDataPath, folder);
  const depth = folder ? folder.split("/").length : 0;
  const subfolders = new Map();
  const direct = [];
  const total = emptyAgg();
  for (const item of files) {
    const meta = chunkIndex(root, item).meta || {};
    addAgg(total, item, meta);
    const parts = item.rel.split("/");
    if (parts.length - 1 > depth) {
      const name = parts.slice(0, depth + 1).join("/");
      const agg = subfolders.get(name) || { folder: name, ...emptyAgg() };
      addAgg(agg, item, meta);
      subfolders.set(name, agg);
    } else {
      direct.push({ file: item.rel, bytes: item.size, entries: meta.entries || 0, first: meta.first, last: meta.last, kinds: meta.kinds, projects: meta.projects, tags: (meta.tags || []).slice(0, 8) });
    }
  }
  const folders = [...subfolders.values()].sort((a, b) => String(b.last || "").localeCompare(String(a.last || "")));
  direct.sort((a, b) => String(b.last || "").localeCompare(String(a.last || "")));
  const result = {
    folder: folder || "/",
    total,
    folders: folders.slice(offset, offset + MAP_PAGE),
    chunks: direct.slice(offset, offset + MAP_PAGE),
    nextOffset: offset + MAP_PAGE < Math.max(folders.length, direct.length) ? offset + MAP_PAGE : null,
  };
  if (!folder) {
    const chats = chatFiles(userDataPath);
    result.chats = { folder: "chats", total: chats.length, bytes: chats.reduce((sum, item) => sum + item.size, 0) };
  }
  return result;
}


// ── graph (memory map window) ─────────────────────────────────────────────

const GRAPH_TAG_HUBS = 400;

const GRAPH_CHAT_LINKS_PER_CHUNK = 6;


function dominantKind(kinds) {
  let best = "";
  let max = 0;
  for (const [kind, count] of Object.entries(kinds || {})) {
    if (count > max) {
      best = kind;
      max = count;
    }
  }
  return best;
}
module.exports = { map, GRAPH_TAG_HUBS, GRAPH_CHAT_LINKS_PER_CHUNK, dominantKind };
