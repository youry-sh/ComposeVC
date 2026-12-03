"use strict";

/**
 * Skills catalog builder — the single owner of `buildSkillsCatalog` and
 * `buildSkillsUsage`.
 *
 * Pure functions only: no fs, no IPC, no `electron`, no store access. The input
 * is always a snapshot in the shape defined by the skills v1 spec (D5):
 *
 *   snapshot = {
 *     version: 2,
 *     readOnly: false,
 *     entries: { [slug]: {enabled, sourceUrl, subpath, installedAt, contentHash, lastCheckedAt, installKind} },
 *     skills:  [ {slug, name, description, enabled, valid, errors, frontmatter, dir} ]
 *   }
 *
 * Only `snapshot.skills` is read (entries are used by the signature in
 * electron/agent/context.cjs, not here), so a caller that only has `listSkills()`
 * output can pass `{skills}` and still get a correct catalog.
 *
 * Both scopes produce the same line format: `- <slug> — <name> — <description>`.
 */

const crypto = require("crypto");

/**
 * Agent catalog: at most `LIMITS.agentSkills` skills and `LIMITS.sectionChars`
 * characters of catalog text.
 *
 * The numbers are owned by `skillsCore.LIMITS` (M1) and only re-exported here
 * under the names this module has always exposed, so callers
 * (`electron/agent/context.cjs`, tests) keep working and no second copy of the limits
 * can drift.
 */
const { MAX_AGENT_SKILLS, MAX_SECTION_CHARS } = require("./skillsCore.cjs");
/** Historical name used by this module's public surface (`MAX_AGENT_SKILLS`). */
const MAX_AGENT_SECTION_CHARS = MAX_SECTION_CHARS;
/**
 * Per-line description cap. Both scopes share one line *format*, but each keeps
 * the cap its prompt had before the unification (P0 baseline R2): the system
 * catalog cut at 200, the agent section at 160. Changing one of them
 * would break the byte-for-byte fixtures for reasons unrelated to the format.
 */
const MAX_DESCRIPTION_CHARS = 200;
const MAX_AGENT_DESCRIPTION_CHARS = 160;

/**
 * Fixed `excluded` reason priority (D3) — also the assignment precedence for a
 * skill that could fall into several buckets.
 */
const EXCLUDED_REASONS = ["disabled", "invalid", "not-in-agent", "overflow-count", "overflow-chars"];
const REASON_RANK = new Map(EXCLUDED_REASONS.map((reason, index) => [reason, index]));

/**
 * Compare two strings strictly by code point (never `localeCompare`): the
 * catalog order must not depend on the OS locale, and UTF-16 order alone would
 * misplace astral characters.
 *
 * @returns {number} -1 | 0 | 1
 */
function compareCodePoints(left, right) {
  const a = String(left == null ? "" : left);
  const b = String(right == null ? "" : right);
  if (a === b) return 0;
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit) {
    const aCode = a.codePointAt(index);
    const bCode = b.codePointAt(index);
    if (aCode !== bCode) return aCode < bCode ? -1 : 1;
    index += aCode > 0xffff ? 2 : 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}

/** One-line, length-bounded, HTML-escaped text (same rules the prompt used before). */
function flattenInlineText(value, maxChars = 0) {
  const flat = String(value == null ? "" : value)
    .replace(/\s+/g, " ")
    .trim();
  if (!flat) return "";
  const clipped =
    maxChars > 0 && flat.length > maxChars ? `${flat.slice(0, maxChars - 1).trimEnd()}…` : flat;
  return clipped.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Lower-cased query tokens (2+ chars) used for relevance scoring. */
function queryTokens(query) {
  return [
    ...new Set(
      String(query || "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((token) => token.length >= 2)
    ),
  ];
}

/**
 * Relevance score of one record: name hit 3, else slug hit 2, description hit 1.
 * A token scores at most 3 for name+slug (the name match wins) plus 1 for the
 * description, which is exactly the behaviour of the old system catalog.
 */
function scoreRecordForQuery(record, tokens) {
  if (!tokens.length) return 0;
  let score = 0;
  for (const token of tokens) {
    if (record.searchName.includes(token)) score += 3;
    else if (record.searchSlug.includes(token)) score += 2;
    if (record.searchDescription.includes(token)) score += 1;
  }
  return score;
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.floor(number);
}

function resolveLimits(scope, options) {
  if (scope === "agent") {
    return {
      limitCount: positiveInteger(options.limitCount, MAX_AGENT_SKILLS),
      limitChars: positiveInteger(options.limitChars, MAX_AGENT_SECTION_CHARS),
    };
  }
  // System scope has no character budget of its own; the prompt module passes
  // its own bound explicitly.
  return {
    limitCount: positiveInteger(options.limitCount, Number.POSITIVE_INFINITY),
    limitChars: positiveInteger(options.limitChars, Number.POSITIVE_INFINITY),
  };
}

/**
 * `- <slug> — <name> — <description>`, empty parts dropped (a skill without a
 * description keeps two components, never a dangling em dash).
 */
function catalogLine(slug, name, description) {
  const parts = [slug, name, description].filter((part) => part && part.length > 0);
  return `- ${parts.join(" — ")}`;
}

/** `[{slug, skills[]}]`-ish input → deduped slug list in storage order. */
function normalizeAgentSkills(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const slugs = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const slug = item.trim();
    if (!slug || slugs.includes(slug)) continue;
    slugs.push(slug);
  }
  return slugs;
}

/**
 * Normalize `snapshot.skills` into catalog records. Unknown/broken records are
 * skipped, duplicate slugs keep the first occurrence (the snapshot should already
 * be unique, this only makes the builder total).
 *
 * @param {object} snapshot Snapshot per D5.
 * @param {number} descriptionChars Per-line description cap of the target scope.
 */
function collectRecords(snapshot, descriptionChars = MAX_DESCRIPTION_CHARS) {
  const list = snapshot && Array.isArray(snapshot.skills) ? snapshot.skills : [];
  const seen = new Set();
  const records = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const slug = typeof raw.slug === "string" ? raw.slug.trim() : "";
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const name = flattenInlineText(raw.name) || slug;
    const description = flattenInlineText(raw.description, descriptionChars);
    records.push({
      slug,
      name,
      description,
      enabled: raw.enabled !== false,
      valid: raw.valid !== false,
      line: catalogLine(slug, name, description),
      searchName: String(raw.name == null ? "" : raw.name).toLowerCase(),
      searchSlug: slug.toLowerCase(),
      searchDescription: String(raw.description == null ? "" : raw.description).toLowerCase(),
    });
  }
  return records;
}

/**
 * Relevance-first order for the system catalog: score desc, then name, then slug.
 * @param {{record: object, score: number}[]} scored
 */
function sortByRelevance(scored) {
  return scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    return compareCodePoints(a.record.name, b.record.name) || compareCodePoints(a.record.slug, b.record.slug);
  });
}

/**
 * Walk the candidate list in order and apply the count/char budget.
 *
 * A line is included only while the whole text (`lines.join("\n")`, D2) stays
 * within `limitChars`; the first line that would overflow ends the catalog, so
 * the catalog is a prefix of the candidate order.
 *
 * @returns {{included: {slug: string, chars: number}[], reasons: Map<string, string>, chars: number}}
 */
function applyLimits(candidates, limitCount, limitChars) {
  const included = [];
  const reasons = new Map();
  let chars = 0;
  let stopIndex = candidates.length;

  for (let index = 0; index < candidates.length; index += 1) {
    const record = candidates[index];
    if (included.length >= limitCount) {
      stopIndex = index;
      break;
    }
    const nextChars = included.length === 0 ? record.line.length : chars + 1 + record.line.length;
    if (nextChars > limitChars) {
      stopIndex = index;
      break;
    }
    included.push({ slug: record.slug, chars: record.line.length });
    chars = nextChars;
  }

  // Every skill past the stop keeps a deterministic reason: the count limit wins
  // over the character limit when both apply (D3 priority).
  for (let index = stopIndex; index < candidates.length; index += 1) {
    reasons.set(candidates[index].slug, index >= limitCount ? "overflow-count" : "overflow-chars");
  }

  return { included, reasons, chars };
}

/**
 * Build one catalog (system prompt section body or agent section body).
 *
 * @param {object} snapshot Snapshot per D5 (`{skills: [...]}` is enough).
 * @param {{scope?: 'system'|'agent', query?: string, agentSkills?: string[],
 *          limitCount?: number, limitChars?: number}} [opts]
 *   scope='system': relevance to `query` first, then name, then slug; no default
 *     character limit (pass `limitChars` to bound it); description capped at 200.
 *   scope='agent': only `agentSkills`, in that exact order, ≤8 skills and
 *     ≤1500 characters by default; description capped at 160 (the agent
 *     section's existing cap).
 * @returns {{text: string, included: {slug: string, chars: number}[],
 *            excluded: {slug: string, reason: string}[], chars: number, signature: string}}
 */
function buildSkillsCatalog(snapshot, opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const scope = options.scope === "agent" ? "agent" : "system";
  const limits = resolveLimits(scope, options);
  const records = collectRecords(
    snapshot,
    scope === "agent" ? MAX_AGENT_DESCRIPTION_CHARS : MAX_DESCRIPTION_CHARS
  );
  const bySlug = new Map(records.map((record) => [record.slug, record]));

  const agentSlugs = scope === "agent" ? normalizeAgentSkills(options.agentSkills) : [];
  const agentIndex = new Map(agentSlugs.map((slug, index) => [slug, index]));

  // 1) Reason for every skill that can never reach the prompt in this scope.
  const excludedReasons = new Map();
  const candidates = [];
  for (const record of records) {
    if (!record.enabled) {
      excludedReasons.set(record.slug, "disabled");
      continue;
    }
    if (!record.valid) {
      excludedReasons.set(record.slug, "invalid");
      continue;
    }
    if (scope === "agent" && !agentIndex.has(record.slug)) {
      excludedReasons.set(record.slug, "not-in-agent");
      continue;
    }
    candidates.push(record);
  }

  // 2) Order: the system catalog by query relevance, the agent section by the
  //    agent's own stored order (that order *is* its relevance).
  let ordered;
  if (scope === "agent") {
    ordered = candidates
      .slice()
      .sort((a, b) => agentIndex.get(a.slug) - agentIndex.get(b.slug));
  } else {
    const tokens = queryTokens(options.query);
    ordered = sortByRelevance(candidates.map((record) => ({ record, score: scoreRecordForQuery(record, tokens) }))).map(
      (entry) => entry.record
    );
  }

  // 3) Count/character budget.
  const limited = applyLimits(ordered, limits.limitCount, limits.limitChars);
  for (const [slug, reason] of limited.reasons) excludedReasons.set(slug, reason);

  const includedSlugs = new Set(limited.included.map((item) => item.slug));
  const lines = limited.included.map((item) => bySlug.get(item.slug).line);
  const text = lines.join("\n");

  // 4) `excluded`, ordered by fixed reason priority then name then slug (D3).
  const excludedRows = [];
  for (const record of records) {
    if (includedSlugs.has(record.slug)) continue;
    const reason = excludedReasons.get(record.slug);
    if (!reason) continue;
    excludedRows.push({ slug: record.slug, reason, name: record.name });
  }
  excludedRows.sort(
    (a, b) =>
      REASON_RANK.get(a.reason) - REASON_RANK.get(b.reason) ||
      compareCodePoints(a.name, b.name) ||
      compareCodePoints(a.slug, b.slug)
  );

  return {
    text,
    included: limited.included.map((item) => ({ slug: item.slug, chars: item.chars })),
    excluded: excludedRows.map((row) => ({ slug: row.slug, reason: row.reason })),
    chars: text.length,
    signature: crypto.createHash("sha1").update(text, "utf8").digest("hex"),
  };
}

/**
 * Usage index: for every installed skill, how it stands in the system prompt and
 * in each agent's own prompt.
 *
 * The per-agent statuses are computed with the *same* line/budget rules as the
 * agent catalog (`MAX_AGENT_SKILLS` + `MAX_AGENT_SECTION_CHARS` over the same
 * `- <slug> — <name> — <description>` lines), so the badge in the UI and the
 * text the model receives can never disagree.
 *
 * Precedence per agent: `invalid` → `disabled-globally` → `over-count` →
 * `over-chars` → `in`. `system` is `invalid` for a broken SKILL.md, otherwise
 * `in` when enabled and `off` when disabled.
 *
 * @param {object} snapshot Snapshot per D5.
 * @param {{id: string, skills?: string[]}[]} [agents] Agents; order of `skills`
 *   is the storage order. Sorted by id here so the result never depends on the
 *   caller's array order.
 * @returns {Record<string, {system: 'in'|'off'|'invalid', agents: Record<string, 'in'|'over-count'|'over-chars'|'disabled-globally'|'invalid'>}>}
 */
function buildSkillsUsage(snapshot, agents) {
  const records = collectRecords(snapshot, MAX_AGENT_DESCRIPTION_CHARS);
  const bySlug = new Map(records.map((record) => [record.slug, record]));

  // Maps + Object.fromEntries: a slug or agent id can never be interpreted as a
  // prototype key (`__proto__`), and the result is still a plain JSON-safe object.
  const usage = new Map();
  for (const record of records) {
    usage.set(record.slug, {
      system: record.valid ? (record.enabled ? "in" : "off") : "invalid",
      agents: new Map(),
    });
  }

  const orderedAgents = (Array.isArray(agents) ? agents : [])
    .filter((agent) => agent && typeof agent === "object" && agent.id != null && String(agent.id).trim() !== "")
    .map((agent) => ({ id: String(agent.id), skills: normalizeAgentSkills(agent.skills) }))
    .sort((a, b) => compareCodePoints(a.id, b.id));

  for (const agent of orderedAgents) {
    const candidates = [];
    const blocked = [];
    const seen = new Set();
    for (const slug of agent.skills) {
      if (seen.has(slug)) continue;
      seen.add(slug);
      const record = bySlug.get(slug);
      // A slug that is not installed has no row and no prompt line: the usage
      // index only covers skills that exist in the snapshot.
      if (!record) continue;
      if (!record.valid) {
        blocked.push([slug, "invalid"]);
        continue;
      }
      if (!record.enabled) {
        blocked.push([slug, "disabled-globally"]);
        continue;
      }
      candidates.push(record);
    }

    const limited = applyLimits(candidates, MAX_AGENT_SKILLS, MAX_AGENT_SECTION_CHARS);
    for (const item of limited.included) usage.get(item.slug).agents.set(agent.id, "in");
    for (const [slug, reason] of limited.reasons) {
      usage.get(slug).agents.set(agent.id, reason === "overflow-count" ? "over-count" : "over-chars");
    }
    for (const [slug, status] of blocked) usage.get(slug).agents.set(agent.id, status);
  }

  return Object.fromEntries(
    [...usage].map(([slug, value]) => [
      slug,
      { system: value.system, agents: Object.fromEntries(value.agents) },
    ])
  );
}

module.exports = {
  buildSkillsCatalog,
  buildSkillsUsage,
  MAX_AGENT_SKILLS,
  MAX_AGENT_SECTION_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_AGENT_DESCRIPTION_CHARS,
  EXCLUDED_REASONS,
};
