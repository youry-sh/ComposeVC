const { path } = require("./00-requires.cjs");
const { ensureLayout, toPosix, BLOOM_MIN_BITS, BLOOM_MAX_BITS, BLOOM_K } = require("./root-folder.cjs");
const { monthStamp, pad, timeStamp, slugify, dayStamp, oneLine, writeAtomic } = require("./normalize-settings.cjs");


async function writeDigest(userDataPath, { task, briefing, notes, stats }) {
  const root = ensureLayout(userDataPath);
  const now = new Date();
  const dir = path.join(root, "digests", monthStamp(now));
  const file = path.join(dir, `${pad(now.getDate())}-${timeStamp(now).replace(/:/g, "")}-${slugify(task, 48)}.md`);
  const noteLines = (notes || []).map(
    (note, i) => `${i + 1}. [${note.relevance || "medium"}] ${note.finding}${note.source ? ` — _${note.source}_` : ""}`
  );
  const text = [
    `## ${dayStamp(now)} ${timeStamp(now)} · DIGEST · ${oneLine(task, 160)}`,
    `- task: ${oneLine(task, 400)}`,
    stats ? `- searched: ${stats.queries} queries · ${stats.reads} reads · ${stats.notes} notes · ${Math.round((stats.elapsedMs || 0) / 1000)}s` : "",
    "",
    "### Briefing",
    "",
    String(briefing || "").trim() || "(empty)",
    "",
    "### Raw findings",
    "",
    noteLines.length ? noteLines.join("\n") : "(none)",
    "",
  ].join("\n");
  await writeAtomic(file, text);
  return toPosix(path.relative(root, file));
}


// ── Bloom filters over character trigrams ─────────────────────────────────

const TOKEN_RE = /[\p{L}\p{N}_]+/gu;


function trigramsOfToken(token, out) {
  for (let i = 0; i + 3 <= token.length; i += 1) out.add(token.slice(i, i + 3));
}


function collectTrigrams(text, out = new Set()) {
  const lower = String(text || "").toLowerCase();
  for (const match of lower.matchAll(TOKEN_RE)) {
    if (match[0].length >= 3) trigramsOfToken(match[0], out);
  }
  return out;
}


function hashes(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    h2 ^= h2 >>> 13;
  }
  return [h1 >>> 0, (h2 | 1) >>> 0];
}


function nextPow2(value) {
  let bits = BLOOM_MIN_BITS;
  while (bits < value && bits < BLOOM_MAX_BITS) bits <<= 1;
  return bits;
}


function buildBloom(trigrams) {
  const bits = nextPow2(trigrams.size * 10);
  const bytes = new Uint8Array(bits >>> 3);
  const mask = bits - 1;
  for (const gram of trigrams) {
    const [a, b] = hashes(gram);
    for (let k = 0; k < BLOOM_K; k += 1) {
      const bit = (a + k * b) & mask;
      bytes[bit >>> 3] |= 1 << (bit & 7);
    }
  }
  return bytes;
}


function bloomHas(bytes, gram) {
  const mask = bytes.length * 8 - 1;
  const [a, b] = hashes(gram);
  for (let k = 0; k < BLOOM_K; k += 1) {
    const bit = (a + k * b) & mask;
    if (!(bytes[bit >>> 3] & (1 << (bit & 7)))) return false;
  }
  return true;
}


/**
 * Query → groups of trigrams. A chunk can contain the query only if EVERY
 * group is fully present (any_term: if ANY group is). Tokens shorter than 3
 * chars give no constraint. Returns null when the query cannot be pruned.
 */
function queryGroups(query, { regex, anyTerm }) {
  if (regex) return null;
  const lower = String(query || "").toLowerCase();
  const tokens = anyTerm ? lower.split(/\s*\|\s*|\s+/) : [lower];
  const groups = [];
  for (const term of tokens) {
    const grams = new Set();
    for (const match of term.matchAll(TOKEN_RE)) if (match[0].length >= 3) trigramsOfToken(match[0], grams);
    if (grams.size) groups.push([...grams]);
    else if (anyTerm && term.trim()) return null; // a short OR-term can match anywhere
  }
  return groups.length ? groups : null;
}


function bloomMayContain(bytes, groups, anyTerm) {
  if (!bytes || !groups) return true;
  const groupOk = (grams) => grams.every((gram) => bloomHas(bytes, gram));
  return anyTerm ? groups.some(groupOk) : groups.every(groupOk);
}
module.exports = { writeDigest, TOKEN_RE, trigramsOfToken, collectTrigrams, hashes, nextPow2, buildBloom, bloomHas, queryGroups, bloomMayContain };
