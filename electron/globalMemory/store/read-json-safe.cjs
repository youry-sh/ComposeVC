const { fs, path } = require("./00-requires.cjs");
const { rootOf, INDEX_DIR } = require("./root-folder.cjs");
const { oneLine } = require("./normalize-settings.cjs");
const { collectTrigrams, buildBloom } = require("./write-digest.cjs");
const { indexed } = require("./entry-head-re.cjs");
const { messageText } = require("./walk-files.cjs");


function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}


/**
 * Parsed chat text cache (no tool output) keyed by file + mtime + size, within
 * a char budget; chats past the budget are re-read on demand. Only candidates
 * that survive the Bloom filter are ever loaded.
 */
const CHAT_CACHE_BUDGET = 160_000_000;

const chatCache = new Map();

let chatCacheChars = 0;


function parseChat(item) {
  const session = readJsonSafe(item.file);
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  const texts = messages.map((message) => messageText(message, false));
  return {
    mtime: item.mtime,
    size: item.size,
    title: oneLine(session?.title || "", 120),
    updatedAt: session?.updatedAt || null,
    texts,
    roles: messages.map((message) => (message?.role === "tool" ? `tool:${message.toolName || ""}` : message?.role)),
    chars: texts.reduce((sum, text) => sum + text.length, 0),
  };
}


function loadChat(item) {
  const cached = chatCache.get(item.file);
  if (cached && cached.mtime === item.mtime && cached.size === item.size) return cached;
  if (cached) {
    chatCacheChars -= cached.chars;
    chatCache.delete(item.file);
  }
  const entry = parseChat(item);
  if (chatCacheChars + entry.chars <= CHAT_CACHE_BUDGET) {
    chatCache.set(item.file, entry);
    chatCacheChars += entry.chars;
  }
  return entry;
}


function chatIndex(userDataPath, item) {
  const root = rootOf(userDataPath);
  return indexed(path.join(root, INDEX_DIR, "chats", item.project, `${item.sessionId}.json`), item.size, item.mtime, () => {
    const chat = loadChat(item);
    const grams = collectTrigrams(chat.title);
    for (const text of chat.texts) collectTrigrams(text, grams);
    const day = (value) => (typeof value === "string" ? value.slice(0, 10) : null);
    return {
      meta: { title: chat.title, updatedAt: chat.updatedAt, last: day(chat.updatedAt), messages: chat.texts.length },
      bloom: buildBloom(grams),
    };
  });
}


// ── searching ─────────────────────────────────────────────────────────────

/**
 * Text matcher for memory/chat search.
 * Plain query: every word must occur (any order) — "quoted text" is one exact phrase.
 * any_term: any word. regex: the raw regex. The returned function also carries
 * `.loose` (any term — to locate the line to show), `.count(text)` (terms found)
 * and `.terms` (term count) for ranking.
 */
function buildMatcher({ query, regex, ignoreCase, anyTerm }) {
  const raw = String(query || "").trim();
  if (!raw) throw new Error("query is required");
  const flags = ignoreCase === false ? "u" : "iu";
  if (regex) {
    const re = new RegExp(raw, flags);
    const fn = (text) => re.test(text);
    fn.loose = fn;
    fn.count = (text) => (re.test(text) ? 1 : 0);
    fn.terms = 1;
    return fn;
  }
  const quoted = !anyTerm && raw.length > 2 && raw.startsWith('"') && raw.endsWith('"');
  const terms = anyTerm ? raw.split(/\s*\|\s*|\s+/).filter(Boolean) : quoted ? [raw.slice(1, -1)] : raw.split(/\s+/).filter(Boolean);
  const res = terms.map((term) => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags));
  const loose = (text) => res.some((re) => re.test(text));
  const fn = anyTerm ? loose : (text) => res.every((re) => re.test(text));
  fn.loose = loose;
  fn.count = (text) => res.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
  fn.terms = res.length;
  return fn;
}


/** Window of text around the first matching line (whole text when it is short). */
function snippetAround(text, matcher, radius) {
  const source = String(text);
  let at = 0;
  let offset = 0;
  for (const part of source.split("\n")) {
    if (matcher(part)) {
      at = offset;
      break;
    }
    offset += part.length + 1;
  }
  const start = Math.max(0, at - radius);
  const end = Math.min(source.length, at + radius * 3);
  const body = source.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < source.length ? "…" : ""}`;
}


/** YYYY / YYYY-MM / YYYY-MM-DD → comparable bounds against "YYYY-MM-DD hh:mm:ss". */
function dateBound(value, end) {
  const raw = String(value || "").trim();
  if (!/^\d{4}(-\d{2}){0,2}$/.test(raw)) return null;
  return end ? `${raw}￿` : raw;
}


function inRange(first, last, since, until) {
  if (!since && !until) return true;
  if (!first && !last) return true; // unknown dates are never excluded
  if (since && last && last < since) return false;
  if (until && first && first > until) return false;
  return true;
}
module.exports = { readJsonSafe, CHAT_CACHE_BUDGET, chatCache, chatCacheChars, parseChat, loadChat, chatIndex, buildMatcher, snippetAround, dateBound, inRange };
