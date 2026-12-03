const { fs, path } = require("./00-requires.cjs");
const { INDEX_VERSION, INDEX_DIR } = require("./root-folder.cjs");
const { buildBloom, collectTrigrams } = require("./write-digest.cjs");


// ── chunk / chat indexes ──────────────────────────────────────────────────

const ENTRY_HEAD_RE = /^## (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) · ([A-Z]+) · /;


function topCounts(map, limit) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}


function summarizeChunk(text) {
  let entries = 0;
  let first = null;
  let last = null;
  const kinds = {};
  const projects = new Map();
  const tags = new Map();
  const chats = new Set();
  for (const line of text.split("\n")) {
    const head = line.match(ENTRY_HEAD_RE);
    if (head) {
      entries += 1;
      const at = `${head[1]} ${head[2]}`;
      if (!first || at < first) first = at;
      if (!last || at > last) last = at;
      const kind = head[3].toLowerCase();
      kinds[kind] = (kinds[kind] || 0) + 1;
      continue;
    }
    if (line.startsWith("- chat: ")) {
      const id = line.slice(8).trim().split(/\s/)[0];
      if (id && chats.size < 64) chats.add(id);
    } else if (line.startsWith("- project: ")) {
      const name = line.slice(11).replace(/\s*\(.*\)\s*$/, "").trim();
      if (name) projects.set(name, (projects.get(name) || 0) + 1);
    } else if (line.startsWith("- tags: ")) {
      for (const tag of line.slice(8).split(",")) {
        const clean = tag.trim();
        if (clean) tags.set(clean, (tags.get(clean) || 0) + 1);
      }
    }
  }
  return { entries, first, last, kinds, projects: topCounts(projects, 8), tags: topCounts(tags, 20), chats: [...chats] };
}


/** In-memory index cache: indexFile → { size, mtime, meta, bloom }. */
const indexCache = new Map();


function readIndexFile(indexFile, size, mtime) {
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    if (raw?.v !== INDEX_VERSION || raw.size !== size || raw.mtime !== mtime) return null;
    return { size, mtime, meta: raw.meta || {}, bloom: raw.bloom ? new Uint8Array(Buffer.from(raw.bloom, "base64")) : null };
  } catch {
    return null;
  }
}


function writeIndexFile(indexFile, record) {
  try {
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    const tmp = `${indexFile}.${process.pid}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({
        v: INDEX_VERSION,
        size: record.size,
        mtime: record.mtime,
        meta: record.meta,
        bloom: record.bloom ? Buffer.from(record.bloom).toString("base64") : null,
      })
    );
    fs.renameSync(tmp, indexFile);
  } catch {
    /* index is a cache — memory copy still works */
  }
}


function indexed(indexFile, size, mtime, build) {
  const cached = indexCache.get(indexFile);
  if (cached && cached.size === size && cached.mtime === mtime) return cached;
  const record = readIndexFile(indexFile, size, mtime) || (() => {
    const built = { size, mtime, ...build() };
    writeIndexFile(indexFile, built);
    return built;
  })();
  indexCache.set(indexFile, record);
  return record;
}


function chunkIndex(root, item) {
  return indexed(path.join(root, INDEX_DIR, `${item.rel}.json`), item.size, item.mtime, () => {
    let text = "";
    try {
      text = fs.readFileSync(item.file, "utf8");
    } catch {
      /* vanished */
    }
    return { meta: summarizeChunk(text), bloom: buildBloom(collectTrigrams(text)) };
  });
}
module.exports = { ENTRY_HEAD_RE, topCounts, summarizeChunk, indexCache, readIndexFile, writeIndexFile, indexed, chunkIndex };
