/**
 * Skills domain core — the ONLY owner of the skill contract.
 *
 * Everything that defines "what a valid skill is" lives here and nowhere else:
 *
 *   • the slug rule (`SLUG_RE`, ≤ 64 chars);
 *   • the size limits (`LIMITS`) shared by the store, the installer and the
 *     prompt catalogues;
 *   • the zero-dependency SKILL.md / YAML-frontmatter parser;
 *   • the validator (`validateSkill`) with stable, typed error codes;
 *   • `hashContent` for the index `contentHash` field.
 *
 * Deliberately absent: `fs`, `path`, IPC, the skills folder, usage accounting
 * and the prompt catalogue builders (`buildSkillsCatalog` / `buildSkillsUsage`
 * live in `catalog.cjs`). This module is a pure function library, so it can be
 * required from the main process, from tools and from unit tests without
 * touching a disk.
 *
 * The parser never throws: structural problems are collected in `errors` and
 * whatever could be read is still returned, so a broken file stays visible in
 * the UI instead of disappearing.
 */

const crypto = require("crypto");

/** A skill slug is also its folder name under `<userData>/skills`. */
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_SLUG_CHARS = 64;

/**
 * Limits that used to be duplicated in `skillsStore` / `skillsInstall` /
 * `context.cjs`. One object, one set of numbers.
 *
 *   descriptionChars  — frontmatter.description, characters
 *   frontmatterLines  — frontmatter block, lines
 *   fileBytes         — one file (SKILL.md / preview), bytes
 *   treeDepth         — folder tree, levels
 *   treeNodes         — folder tree, nodes
 *   agentSkills       — slugs one agent may reference
 *   sectionChars      — agent SKILLS block, characters of prompt text
 */
const LIMITS = Object.freeze({
  slugChars: MAX_SLUG_CHARS,
  descriptionChars: 1024,
  frontmatterLines: 600,
  fileBytes: 2 * 1024 * 1024,
  treeDepth: 5,
  treeNodes: 500,
  agentSkills: 8,
  sectionChars: 1500,
});

/* Named aliases so call sites read naturally; the values are the LIMITS ones. */
const MAX_DESCRIPTION_CHARS = LIMITS.descriptionChars;
const MAX_FRONTMATTER_LINES = LIMITS.frontmatterLines;
const MAX_FILE_BYTES = LIMITS.fileBytes;
const MAX_TREE_DEPTH = LIMITS.treeDepth;
const MAX_TREE_NODES = LIMITS.treeNodes;
const MAX_AGENT_SKILLS = LIMITS.agentSkills;
const MAX_SECTION_CHARS = LIMITS.sectionChars;

/* Parser-internal caps (not part of the public skill contract). */
const MAX_NESTING_DEPTH = 5;
const MAX_NAME_CHARS = 200;
const MAX_METADATA_VALUE_CHARS = 500;
const MAX_METADATA_KEYS = 64;

/** Frontmatter keys that map to the documented camelCase fields. */
const ALLOWED_TOOLS_KEYS = ["allowed-tools", "allowedTools", "allowed_tools", "allowed tools"];

/* ------------------------------------------------------------ slug + hash */

/** `^[a-z0-9]+(-[a-z0-9]+)*$`, 1…64 chars. The single slug rule of the app. */
function isValidSlug(value) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= MAX_SLUG_CHARS &&
    SLUG_RE.test(value)
  );
}

/**
 * sha256 hex of the text.
 *
 * Surrounding whitespace is trimmed first: an editor adding a trailing newline
 * must not look like "the skill changed" to the reconcile pass. The same
 * function is used to store `contentHash` and to compare it later, so both
 * sides always agree.
 */
function hashContent(text) {
  return crypto
    .createHash("sha256")
    .update(String(text == null ? "" : text).trim(), "utf8")
    .digest("hex");
}

/* ---------------------------------------------------------------- parser */

function emptyFrontmatter() {
  return {
    name: "",
    description: "",
    license: "",
    compatibility: "",
    allowedTools: [],
    metadata: {},
  };
}

function normalizeNewlines(value) {
  return String(value == null ? "" : value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function countIndent(line) {
  let index = 0;
  while (index < line.length && (line[index] === " " || line[index] === "\t")) index += 1;
  return index;
}

/** Drop a trailing `# comment` that is outside of a quoted scalar. */
function stripComment(value) {
  const text = String(value == null ? "" : value);
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i);
  }
  return text;
}

/** Strip matching (or unterminated) quotes from one scalar value. */
function unquote(value) {
  const text = String(value == null ? "" : value).trim();
  if (!text) return "";
  const first = text[0];
  if (first !== '"' && first !== "'") return text;
  const close = text.indexOf(first, 1);
  if (close === -1) return text.slice(1);
  return text.slice(1, close);
}

/** Split on `separator` while respecting quotes and nested [] / {} groups. */
function splitTopLevel(text, separator) {
  const parts = [];
  let buffer = "";
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      buffer += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buffer += ch;
      continue;
    }
    if (ch === "[" || ch === "{") {
      depth += 1;
      buffer += ch;
      continue;
    }
    if (ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      buffer += ch;
      continue;
    }
    if (ch === separator && depth === 0) {
      parts.push(buffer);
      buffer = "";
      continue;
    }
    buffer += ch;
  }
  parts.push(buffer);
  return parts;
}

/** One scalar: plain text, quoted text, inline list or inline map. */
function parseScalar(raw) {
  const text = stripComment(raw).trim();
  if (!text) return "";
  if (text.startsWith("[") && text.endsWith("]")) {
    return splitTopLevel(text.slice(1, -1), ",")
      .map((part) => parseScalar(part))
      .filter((part) => part !== "");
  }
  if (text.startsWith("{") && text.endsWith("}")) {
    const result = {};
    for (const part of splitTopLevel(text.slice(1, -1), ",")) {
      const index = part.indexOf(":");
      if (index <= 0) continue;
      const key = unquote(part.slice(0, index));
      if (!key) continue;
      result[key] = parseScalar(part.slice(index + 1));
    }
    return result;
  }
  return unquote(text);
}

/** Remove the smallest common indentation from a block scalar body. */
function dedent(lines) {
  let minIndent = Infinity;
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = countIndent(line);
    if (indent < minIndent) minIndent = indent;
  }
  if (!Number.isFinite(minIndent)) return lines.map(() => "");
  return lines.map((line) => (line.trim() ? line.slice(Math.min(minIndent, line.length)) : ""));
}

/** `key: |` / `key: >` — collect every line indented deeper than the key. */
function readBlockScalar(lines, state, keyIndent, folded) {
  const collected = [];
  while (state.i < lines.length) {
    const raw = lines[state.i];
    if (!raw.trim()) {
      collected.push("");
      state.i += 1;
      continue;
    }
    if (countIndent(raw) <= keyIndent) break;
    collected.push(raw);
    state.i += 1;
  }
  while (collected.length && collected[collected.length - 1] === "") collected.pop();
  const dedented = dedent(collected);
  const text = folded ? dedented.filter((line) => line.trim()).join(" ") : dedented.join("\n");
  return text.trim();
}

function parseSequence(lines, state, indent, depth, errors) {
  const items = [];
  while (state.i < lines.length) {
    const raw = lines[state.i];
    if (!raw.trim()) {
      state.i += 1;
      continue;
    }
    const currentIndent = countIndent(raw);
    if (currentIndent < indent) break;
    if (currentIndent > indent) {
      // Continuation line of the previous scalar item.
      state.i += 1;
      const last = items.length ? items[items.length - 1] : null;
      if (typeof last === "string") {
        items[items.length - 1] = `${last} ${raw.trim()}`.trim();
      }
      continue;
    }
    const body = raw.slice(indent);
    const match = /^-[ \t]*(.*)$/.exec(body);
    if (!match) break;
    const rest = match[1].trim();
    state.i += 1;
    if (!rest) {
      // A nested block belongs to this item.
      let probe = state.i;
      let nestedIndent = null;
      while (probe < lines.length) {
        const candidate = lines[probe];
        if (!candidate.trim()) {
          probe += 1;
          continue;
        }
        const candidateIndent = countIndent(candidate);
        if (candidateIndent > indent) nestedIndent = candidateIndent;
        break;
      }
      if (nestedIndent === null) {
        items.push("");
      } else {
        items.push(parseNode(lines, state, nestedIndent, depth + 1, errors));
      }
      continue;
    }
    items.push(parseScalar(rest));
  }
  return items;
}

/**
 * Value of `key:` — either the inline scalar, the block scalar body, or the
 * nested mapping/sequence that follows on the next (more indented) lines.
 */
function parseValue(lines, state, keyIndent, inline, depth, errors) {
  const cleanInline = stripComment(inline).trim();
  if (/^[|>][+-]?$/.test(cleanInline)) {
    return readBlockScalar(lines, state, keyIndent, cleanInline[0] === ">");
  }

  let probe = state.i;
  let nestedIndent = null;
  while (probe < lines.length) {
    const raw = lines[probe];
    if (!raw.trim()) {
      probe += 1;
      continue;
    }
    const candidateIndent = countIndent(raw);
    if (candidateIndent > keyIndent) nestedIndent = candidateIndent;
    break;
  }

  if (nestedIndent === null) return cleanInline === "" ? "" : parseScalar(cleanInline);

  if (cleanInline !== "") {
    // Plain scalar continued on the following lines → fold into one string.
    const parts = [];
    while (state.i < lines.length) {
      const raw = lines[state.i];
      if (!raw.trim()) {
        state.i += 1;
        continue;
      }
      if (countIndent(raw) <= keyIndent) break;
      parts.push(raw.trim());
      state.i += 1;
    }
    const base = parseScalar(cleanInline);
    if (typeof base === "string") return `${base} ${parts.join(" ")}`.replace(/\s+/g, " ").trim();
    return base;
  }

  return parseNode(lines, state, nestedIndent, depth + 1, errors);
}

function parseMapping(lines, state, indent, depth, errors, out) {
  const result = out && typeof out === "object" ? out : {};
  while (state.i < lines.length) {
    const raw = lines[state.i];
    if (!raw.trim()) {
      state.i += 1;
      continue;
    }
    const currentIndent = countIndent(raw);
    if (currentIndent < indent) return result;
    if (currentIndent > indent) {
      errors.push(`Неожиданный отступ в строке frontmatter ${state.i + 1}`);
      state.i += 1;
      continue;
    }
    const body = raw.slice(indent);
    if (/^#/.test(body)) {
      state.i += 1;
      continue;
    }
    if (/^-(?:[ \t]|$)/.test(body)) {
      errors.push(`Ожидался ключ, найдена строка списка (строка ${state.i + 1})`);
      state.i += 1;
      continue;
    }
    const match = /^([A-Za-z0-9_.\- ]{1,80}?)[ \t]*:(?:[ \t]+(.*))?$/.exec(body);
    if (!match) {
      errors.push(`Не удалось разобрать строку frontmatter ${state.i + 1}: ${body.trim().slice(0, 120)}`);
      state.i += 1;
      continue;
    }
    const key = match[1].trim();
    const inline = match[2] === undefined ? "" : match[2].trim();
    state.i += 1;
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      errors.push(`Повторяющийся ключ frontmatter: ${key}`);
    }
    result[key] = parseValue(lines, state, indent, inline, depth, errors);
  }
  return result;
}

/** Parse a nested block: a `- item` sequence or a `key: value` mapping. */
function parseNode(lines, state, indent, depth, errors) {
  if (depth > MAX_NESTING_DEPTH) {
    errors.push("Слишком глубокая вложенность frontmatter");
    // Skip the whole deeper block so the caller does not loop forever.
    while (state.i < lines.length) {
      const raw = lines[state.i];
      if (raw.trim() && countIndent(raw) < indent) break;
      state.i += 1;
    }
    return "";
  }
  while (state.i < lines.length && !lines[state.i].trim()) state.i += 1;
  const first = lines[state.i];
  if (first === undefined) return "";
  const body = first.slice(countIndent(first));
  if (/^-(?:[ \t]|$)/.test(body)) return parseSequence(lines, state, indent, depth, errors);
  return parseMapping(lines, state, indent, depth, errors, {});
}

function asText(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((item) => asText(item)).filter(Boolean).join(", ");
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return String(value).replace(/\r\n/g, "\n").trim();
}

function pickKey(record, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
  }
  return undefined;
}

function normalizeToolList(value) {
  if (value == null || value === "") return [];
  const raw = Array.isArray(value) ? value : String(value).split(",");
  const tools = [];
  for (const item of raw) {
    const text = asText(item).trim();
    if (text && !tools.includes(text)) tools.push(text.slice(0, 120));
  }
  return tools;
}

function normalizeMetadata(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  let count = 0;
  for (const [key, raw] of Object.entries(value)) {
    if (count >= MAX_METADATA_KEYS) break;
    if (!key || /[\u0000-\u001f]/.test(key) || key.length > 64) continue;
    const text = asText(raw);
    if (!text) continue;
    out[key] = text.length > MAX_METADATA_VALUE_CHARS ? text.slice(0, MAX_METADATA_VALUE_CHARS) : text;
    count += 1;
  }
  return out;
}

/**
 * Parse a SKILL.md document.
 *
 * @param {string} text raw file contents
 * @returns {{
 *   frontmatter: {
 *     name: string, description: string, license: string, compatibility: string,
 *     allowedTools: string[], metadata: Record<string, string>
 *   },
 *   body: string,
 *   errors: string[]
 * }}
 */
function parseSkillMarkdown(text) {
  const errors = [];
  const frontmatter = emptyFrontmatter();
  if (text != null && typeof text !== "string") {
    errors.push("SKILL.md должен быть текстовым файлом");
  }
  const source = normalizeNewlines(typeof text === "string" ? text : "");
  if (!source.trim()) {
    return { frontmatter, body: "", errors: ["SKILL.md пуст"] };
  }

  const lines = source.split("\n");
  let body = source;
  let frontmatterLines = null;

  if (/^---[ \t]*$/.test(lines[0])) {
    let close = -1;
    for (let i = 1; i < lines.length; i += 1) {
      // Only an unindented fence closes the block: an indented `---` is content.
      if (/^---[ \t]*$/.test(lines[i]) || /^\.\.\.[ \t]*$/.test(lines[i])) {
        close = i;
        break;
      }
    }
    if (close === -1) {
      errors.push("Frontmatter не закрыт строкой ---");
      body = lines.slice(1).join("\n");
    } else {
      frontmatterLines = lines.slice(1, close);
      body = lines.slice(close + 1).join("\n");
    }
  } else {
    errors.push("Frontmatter не найден: файл должен начинаться со строки ---");
  }

  let data = {};
  if (frontmatterLines && frontmatterLines.length) {
    if (frontmatterLines.length > MAX_FRONTMATTER_LINES) {
      errors.push(`Frontmatter слишком длинный (> ${MAX_FRONTMATTER_LINES} строк)`);
    }
    const state = { i: 0 };
    try {
      data = parseMapping(frontmatterLines, state, 0, 0, errors, {});
    } catch (error) {
      errors.push(`Не удалось разобрать frontmatter: ${error?.message || error}`);
      data = {};
    }
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    frontmatter.name = asText(data.name).slice(0, MAX_NAME_CHARS);
    frontmatter.description = asText(data.description);
    frontmatter.license = asText(data.license);
    frontmatter.compatibility = asText(data.compatibility);
    frontmatter.allowedTools = normalizeToolList(pickKey(data, ALLOWED_TOOLS_KEYS));
    frontmatter.metadata = normalizeMetadata(data.metadata);
  }

  return { frontmatter, body: body.replace(/^\n+/, ""), errors };
}

/* ------------------------------------------------------------- validator */

/**
 * Validate one skill: the folder slug and its parsed frontmatter.
 *
 * @param {{slug?: string, frontmatter?: object}} input
 * @returns {{valid: boolean, errors: Array<{code: string, field: string, value: any, expected: any}>}}
 *
 * Codes: INVALID_SLUG, NAME_MISMATCH, INVALID_DESCRIPTION (M6 vocabulary).
 * Order is fixed: slug → name → description, so two runs always produce the
 * same array.
 */
function validateSkill(input) {
  const source = input && typeof input === "object" ? input : {};
  const slug = typeof source.slug === "string" ? source.slug : "";
  const frontmatter =
    source.frontmatter && typeof source.frontmatter === "object" && !Array.isArray(source.frontmatter)
      ? source.frontmatter
      : emptyFrontmatter();

  const errors = [];

  if (!isValidSlug(slug)) {
    errors.push({
      code: "INVALID_SLUG",
      field: "slug",
      value: slug,
      expected: `^[a-z0-9]+(-[a-z0-9]+)*$, 1…${MAX_SLUG_CHARS} chars`,
    });
  }

  const name = typeof frontmatter.name === "string" ? frontmatter.name : "";
  if (name !== slug) {
    // An empty name is the same defect seen from the other side: nothing matches
    // the folder. `expected` always carries the slug the UI can compare against.
    errors.push({ code: "NAME_MISMATCH", field: "name", value: name, expected: slug });
  }

  const description = typeof frontmatter.description === "string" ? frontmatter.description : "";
  if (description.length > MAX_DESCRIPTION_CHARS) {
    // `value` is the length, not the body: a 200 KB description must not travel
    // to the renderer inside an error object.
    errors.push({
      code: "INVALID_DESCRIPTION",
      field: "description",
      value: description.length,
      expected: MAX_DESCRIPTION_CHARS,
    });
  }

  return { valid: errors.length === 0, errors };
}

module.exports = {
  SLUG_RE,
  LIMITS,
  MAX_SLUG_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_FRONTMATTER_LINES,
  MAX_FILE_BYTES,
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  MAX_AGENT_SKILLS,
  MAX_SECTION_CHARS,
  MAX_NAME_CHARS,
  isValidSlug,
  hashContent,
  parseSkillMarkdown,
  validateSkill,
  emptyFrontmatter,
};
