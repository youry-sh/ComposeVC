/**
 * Global memory — one shared, unbounded Markdown memory for every chat,
 * laid out in folders and size-capped CHUNKS so it stays searchable at
 * millions of entries.
 *
 *   <userData>/global-memory/
 *     README.md
 *     settings.json                                   { modelId, autoJournal } (dig minutes are per chat)
 *     journal/<project>/<YYYY-MM>/<YYYY-MM-DD>-NNN.md  knowledge: mistakes, fixes, actions,
 *                                                     changes, decisions, lessons, facts,
 *                                                     preferences, todos, notes
 *     turns/<project>/<YYYY-MM>/<YYYY-MM-DD>-NNN.md    automatic per-turn log (bulk)
 *     topics/<topic>/NNN.md                            durable knowledge per topic
 *     digests/<YYYY-MM>/<DD>-<HHMMSS>-<task>.md         briefings of timed memory digs
 *     .index/<same path>.json                          per-chunk index (see below)
 *     .index/chats/<projectKey>/<sessionId>.json       per-chat index
 *
 * A chunk rolls over at CHUNK_BYTES. Every chunk (and every chat transcript in
 * <userData>/lopster_history) gets an index: entry count, date range, kinds,
 * projects, tags and a Bloom filter of character trigrams. A plain-text search
 * first drops every chunk whose filter proves the text is absent, then scans
 * only the candidates — no false negatives, so pruning never loses a hit.
 * Indexes are rebuilt lazily whenever a file's size/mtime changes and cached in
 * memory, so writers never pay for them.
 */
const p01 = require("./store/root-folder.cjs");
const p02 = require("./store/normalize-settings.cjs");
const p03 = require("./store/format-entry.cjs");
const p04 = require("./store/write-digest.cjs");
const p05 = require("./store/entry-head-re.cjs");
const p06 = require("./store/walk-files.cjs");
const p07 = require("./store/read-json-safe.cjs");
const p08 = require("./store/grep.cjs");
const p09 = require("./store/resolve-inside-root.cjs");
const p10 = require("./store/map.cjs");
const p11 = require("./store/graph.cjs");
const p12 = require("./store/warm.cjs");
module.exports = {
  KINDS: p01.KINDS,
  CHUNK_BYTES: p01.CHUNK_BYTES,
  DEFAULT_SETTINGS: p01.DEFAULT_SETTINGS,
  MIN_DIG_MINUTES: p01.MIN_DIG_MINUTES,
  MAX_DIG_MINUTES: p01.MAX_DIG_MINUTES,
  DEFAULT_DIG_MINUTES: p01.DEFAULT_DIG_MINUTES,
  clampDigMinutes: p01.clampDigMinutes,
  formatDigDuration: p01.formatDigDuration,
  rootOf: p01.rootOf,
  ensureLayout: p01.ensureLayout,
  readSettings: p02.readSettings,
  writeSettings: p02.writeSettings,
  normalizeSettings: p02.normalizeSettings,
  resolveMemoryModel: p02.resolveMemoryModel,
  appendEntry: p03.appendEntry,
  findDuplicate: p03.findDuplicate,
  writeDigest: p04.writeDigest,
  grep: p08.grep,
  read: p09.read,
  map: p10.map,
  graph: p11.graph,
  list: p11.list,
  stats: p11.stats,
  warm: p12.warm,
  contentText: p06.contentText,
};
