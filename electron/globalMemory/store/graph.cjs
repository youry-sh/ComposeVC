const { ensureLayout, rootOf } = require("./root-folder.cjs");
const { chunkIndex } = require("./entry-head-re.cjs");
const { memoryFiles, chatFiles } = require("./walk-files.cjs");
const { chatIndex } = require("./read-json-safe.cjs");
const { emptyAgg, addAgg } = require("./resolve-inside-root.cjs");
const { dominantKind, GRAPH_CHAT_LINKS_PER_CHUNK, GRAPH_TAG_HUBS, map } = require("./map.cjs");


/**
 * Whole memory as one graph: a tree from the root (sections → folders →
 * chunks / chats) plus automatic cross links — a chunk to every chat its
 * entries came from, and chunks to shared tag hubs. Nodes carry `parent`, so
 * the renderer can place them deterministically and the graph only grows.
 */
function graph(userDataPath) {
  ensureLayout(userDataPath);
  const root = rootOf(userDataPath);
  const nodes = [{ id: "/", label: "ПАМЯТЬ", type: "root", parent: null, weight: 0 }];
  const known = new Set(["/"]);
  const links = [];
  const ensureFolder = (rel, type) => {
    if (known.has(rel)) return;
    const parts = rel.split("/");
    const parent = parts.length > 1 ? parts.slice(0, -1).join("/") : "/";
    if (parent !== "/") ensureFolder(parent, "folder");
    known.add(rel);
    nodes.push({ id: rel, label: parts[parts.length - 1], type: parts.length === 1 ? "section" : type, parent, weight: 0 });
  };
  const tagUse = new Map();
  const chatRefs = [];

  for (const item of memoryFiles(userDataPath)) {
    const meta = chunkIndex(root, item).meta || {};
    const parts = item.rel.split("/");
    const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
    if (folder) ensureFolder(folder, "folder");
    const node = {
      id: item.rel,
      label: parts[parts.length - 1].replace(/\.md$/, ""),
      type: "chunk",
      parent: folder || "/",
      weight: meta.entries || 1,
      kind: dominantKind(meta.kinds),
      kinds: meta.kinds || {},
      first: meta.first || null,
      last: meta.last || null,
    };
    nodes.push(node);
    for (const tag of (meta.tags || []).slice(0, 5)) {
      const list = tagUse.get(tag.name) || [];
      list.push(node.id);
      tagUse.set(tag.name, list);
    }
    // A handful of chat strands per chunk keeps the picture readable at any size.
    for (const chat of (meta.chats || []).slice(0, GRAPH_CHAT_LINKS_PER_CHUNK)) chatRefs.push([node.id, chat]);
  }

  const chatIds = new Map();
  for (const item of chatFiles(userDataPath)) {
    const meta = chatIndex(userDataPath, item).meta || {};
    const folder = `chats/${item.project}`;
    ensureFolder(folder, "folder");
    const id = `${folder}/${item.sessionId}`;
    nodes.push({ id, label: meta.title || item.sessionId, type: "chat", parent: folder, weight: Math.max(1, meta.messages || 1), last: meta.last || null });
    chatIds.set(item.sessionId, id);
  }

  // Folder weights = sum of their leaves (computed once, bottom-up by parent chains).
  const index = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (node.type !== "chunk" && node.type !== "chat") continue;
    let parent = index.get(node.parent);
    while (parent) {
      parent.weight += node.weight;
      parent = parent.parent ? index.get(parent.parent) : null;
    }
  }

  for (const [chunkId, chatId] of chatRefs) {
    const target = chatIds.get(chatId);
    if (target) links.push({ a: chunkId, b: target, type: "chat" });
  }
  const hubs = [...tagUse.entries()]
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, GRAPH_TAG_HUBS);
  for (const [tag, list] of hubs) {
    const id = `#${tag}`;
    nodes.push({ id, label: `#${tag}`, type: "tag", parent: null, weight: list.length });
    for (const chunkId of list) links.push({ a: chunkId, b: id, type: "tag" });
  }
  return { generatedAt: Date.now(), nodes, links };
}


/** Back-compat inventory (memory_list): the top-level map. */
function list(userDataPath, input = {}) {
  return map(userDataPath, input);
}


function stats(userDataPath) {
  ensureLayout(userDataPath);
  const root = rootOf(userDataPath);
  const total = emptyAgg();
  for (const item of memoryFiles(userDataPath)) addAgg(total, item, chunkIndex(root, item).meta || {});
  const chats = chatFiles(userDataPath);
  return {
    root,
    files: total.chunks,
    bytes: total.bytes,
    journalEntries: total.entries,
    chats: chats.length,
    chatBytes: chats.reduce((sum, item) => sum + item.size, 0),
  };
}
module.exports = { graph, list, stats };
