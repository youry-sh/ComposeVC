const { crypto, path, fs } = require("./00-requires.cjs");
const { KINDS, CHUNK_BYTES, ensureLayout, toPosix } = require("./root-folder.cjs");
const { oneLine, listOf, dayStamp, timeStamp, enqueue, projectFolder, monthStamp, slugify } = require("./normalize-settings.cjs");


function formatEntry(entry, now) {
  const kind = KINDS.includes(String(entry.kind || "").toLowerCase()) ? String(entry.kind).toLowerCase() : "note";
  const id = `m-${crypto.randomBytes(4).toString("hex")}`;
  const title = oneLine(entry.title, 200) || oneLine(entry.content, 120) || kind;
  const meta = [`- id: ${id}`];
  if (entry.project || entry.rootPath) {
    const name = oneLine(entry.project || path.basename(entry.rootPath || ""), 120);
    meta.push(`- project: ${name}${entry.rootPath ? ` (${entry.rootPath})` : ""}`);
  }
  if (entry.sessionId) meta.push(`- chat: ${oneLine(entry.sessionId, 120)}${entry.chatTitle ? ` · ${oneLine(entry.chatTitle, 120)}` : ""}`);
  const tags = listOf(entry.tags);
  if (tags.length) meta.push(`- tags: ${tags.join(", ")}`);
  const files = listOf(entry.files);
  if (files.length) meta.push(`- files: ${files.join(", ")}`);
  if (entry.source) meta.push(`- source: ${oneLine(entry.source, 80)}`);
  const body = String(entry.content || "").trim();
  const text = `## ${dayStamp(now)} ${timeStamp(now)} · ${kind.toUpperCase()} · ${title}\n${meta.join("\n")}\n\n${body}\n\n`;
  return { id, kind, title, text };
}


/** Highest NNN already used for `<prefix>NNN.md` in dir (0 when none). */
function lastChunkNumber(dir, prefix) {
  let max = 0;
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d{3,})\\.md$`);
  for (const name of names) {
    const match = name.match(re);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max;
}


const chunkName = (prefix, n) => `${prefix}${String(n).padStart(3, "0")}.md`;


/** Append to the current chunk of dir/prefix, rolling over to NNN+1 past CHUNK_BYTES. */
async function appendChunked(dir, prefix, text, header) {
  const key = path.join(dir, prefix);
  return enqueue(key, async () => {
    await fs.promises.mkdir(dir, { recursive: true });
    let n = Math.max(1, lastChunkNumber(dir, prefix));
    let file = path.join(dir, chunkName(prefix, n));
    let size = 0;
    try {
      size = (await fs.promises.stat(file)).size;
    } catch {
      size = 0;
    }
    if (size > 0 && size + Buffer.byteLength(text) > CHUNK_BYTES) {
      n += 1;
      file = path.join(dir, chunkName(prefix, n));
      size = 0;
    }
    await fs.promises.appendFile(file, size ? text : `${header} · chunk ${n}\n\n${text}`, "utf8");
    return file;
  });
}


/**
 * Append one entry. Knowledge goes to journal/, the automatic turn log to
 * turns/, both under <project>/<YYYY-MM>/; a `topic` also lands in topics/.
 */
async function appendEntry(userDataPath, entry = {}) {
  const root = ensureLayout(userDataPath);
  if (!String(entry.content || "").trim() && !String(entry.title || "").trim()) {
    throw new Error("memory entry needs a title or content");
  }
  const now = new Date();
  const formatted = formatEntry(entry, now);
  const section = formatted.kind === "turn" ? "turns" : "journal";
  const project = projectFolder(entry);
  const dir = path.join(root, section, project, monthStamp(now));
  const written = [
    await appendChunked(dir, `${dayStamp(now)}-`, formatted.text, `# ${section === "turns" ? "Turns" : "Journal"} ${dayStamp(now)} · ${project}`),
  ];
  const topic = oneLine(entry.topic, 120);
  if (topic) {
    const topicDir = path.join(root, "topics", slugify(topic));
    written.push(await appendChunked(topicDir, "", formatted.text, `# ${topic}`));
  }
  return {
    id: formatted.id,
    kind: formatted.kind,
    title: formatted.title,
    files: written.map((file) => toPosix(path.relative(root, file))),
  };
}
const titleWords = (text) =>
  new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 2)
  );

/** Word overlap of two titles (Jaccard, 0..1). */
function titleSimilarity(a, b) {
  const A = titleWords(a);
  const B = titleWords(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const word of A) if (B.has(word)) shared += 1;
  return shared / (A.size + B.size - shared);
}

/**
 * An entry of the same kind with (nearly) the same title already saved in this
 * project's journal this month or last month — the agent keeps re-saving the
 * same lesson otherwise. Returns { title, at, file } or null.
 */
async function findDuplicate(userDataPath, entry = {}, { threshold = 0.8 } = {}) {
  const { ENTRY_HEAD_RE } = require("./entry-head-re.cjs");
  const root = ensureLayout(userDataPath);
  const kind = KINDS.includes(String(entry.kind || "").toLowerCase()) ? String(entry.kind).toLowerCase() : "note";
  const title = oneLine(entry.title, 200) || oneLine(entry.content, 120);
  if (!title) return null;
  const now = new Date();
  const project = projectFolder(entry);
  const months = [...new Set([monthStamp(now), monthStamp(new Date(now.getFullYear(), now.getMonth() - 1, 15))])];
  for (const month of months) {
    const dir = path.join(root, "journal", project, month);
    let names = [];
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((n) => n.endsWith(".md")).sort().reverse()) {
      let text = "";
      try {
        text = await fs.promises.readFile(path.join(dir, name), "utf8");
      } catch {
        continue;
      }
      for (const line of text.split(/\r?\n/)) {
        const head = line.match(ENTRY_HEAD_RE);
        if (!head || head[3].toLowerCase() !== kind) continue;
        const existing = line.slice(head[0].length).trim();
        if (titleSimilarity(existing, title) >= threshold) {
          return { title: existing, at: `${head[1]} ${head[2]}`, file: toPosix(path.relative(root, path.join(dir, name))) };
        }
      }
    }
  }
  return null;
}
module.exports = { formatEntry, lastChunkNumber, chunkName, appendChunked, appendEntry, findDuplicate };
