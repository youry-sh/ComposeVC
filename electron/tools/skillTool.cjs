const fs = require("fs");
const path = require("path");
const { searchDocs, skillDoc } = require("../skills/search.cjs");
const { scanSkillFolder, formatScanReport } = require("../skills/security.cjs");

const ACTIONS = new Set(["search", "list", "read", "files", "read_file"]);

/** Hard cap for action=read_file (per file). */
const MAX_FILE_BYTES = 400 * 1024;
/** Soft cap for the SKILL.md body returned by action=read (protects the context window). */
const MAX_BODY_CHARS = 250_000;
const MAX_TREE_ENTRIES = 400;
const MAX_TREE_DEPTH = 6;
const MAX_LIST_DESCRIPTION_CHARS = 200;
const DEFAULT_SEARCH_LIMIT = 15;
const MAX_SEARCH_LIMIT = 50;
/** SKILL.md bytes indexed per skill for action=search (body terms rank below name/description). */
const SEARCH_BODY_BYTES = 6000;
const IGNORED_DIR_NAMES = new Set([".git", "node_modules", ".cache", "__pycache__"]);

let skillsStoreRef = null;
let skillsStoreLoadError = null;

/** Module candidates for the skills subsystem (first one that loads wins). */
const SKILLS_STORE_MODULES = ["../skills/skillsStore.cjs", "../skills/index.cjs"];

/** Lazy/optional require of the skills subsystem (never cached on failure). */
function getSkillsStore() {
  if (skillsStoreRef) return skillsStoreRef;
  for (const moduleId of SKILLS_STORE_MODULES) {
    try {
      skillsStoreRef = require(moduleId);
      skillsStoreLoadError = null;
      break;
    } catch (error) {
      skillsStoreRef = null;
      skillsStoreLoadError = error;
    }
  }
  return skillsStoreRef;
}

function requireStoreMethod(method) {
  const store = getSkillsStore();
  const fn = store && store[method];
  if (typeof fn !== "function") {
    const detail =
      skillsStoreLoadError && skillsStoreLoadError.message
        ? ` — ${skillsStoreLoadError.message}`
        : "";
    throw new Error(
      `Skills are not available in this build (missing skillsStore.${method})${detail}`
    );
  }
  return fn;
}

function skillsRootPath(userDataPath) {
  if (!userDataPath) throw new Error("Skills are not available in this context (no userData path).");
  const store = getSkillsStore();
  try {
    if (store && typeof store.skillsRoot === "function") {
      const root = store.skillsRoot(userDataPath);
      if (root) return path.resolve(String(root));
    }
  } catch {
    /* fall back to the default layout below */
  }
  return path.resolve(path.join(String(userDataPath), "skills"));
}

/** True when the value can be used as-is as a folder name inside the skills root. */
function isSlugLike(raw) {
  const slug = String(raw == null ? "" : raw).trim();
  if (!slug || slug.length > 64) return false;
  if (slug.startsWith(".") || slug.includes("..") || slug.includes("/") || slug.includes("\\")) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug);
}

/** Normalize a skill-relative path; rejects absolute paths, drive letters and "..". */
function normalizeRelativePath(raw) {
  const value = String(raw == null ? "" : raw).trim().replace(/\\/g, "/");
  if (!value) {
    throw new Error("skill action=read_file requires 'path' (a file path relative to the skill folder).");
  }
  if (
    value.startsWith("/") ||
    value.startsWith("~") ||
    path.isAbsolute(value) ||
    /^[A-Za-z]:/.test(value)
  ) {
    throw new Error(`Absolute paths are not allowed inside a skill: ${value}`);
  }
  const segments = value.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (!segments.length) throw new Error(`Invalid file path: ${value}`);
  if (segments.some((segment) => segment === "..")) {
    throw new Error(`Parent directory segments ("..") are not allowed: ${value}`);
  }
  return segments.join("/");
}

async function resolveSkillDir(userDataPath, slug) {
  const root = skillsRootPath(userDataPath);
  const dir = path.resolve(root, slug);
  const relative = path.relative(root, dir);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Invalid skill slug: ${slug}`);
  }
  let realDir;
  try {
    realDir = await fs.promises.realpath(dir);
  } catch {
    throw new Error(`Skill not found: ${slug} (expected folder ${dir}). Call action=list to see the available skills.`);
  }
  const realRoot = await fs.promises.realpath(root).catch(() => root);
  const fromRoot = path.relative(realRoot, realDir);
  if (fromRoot.startsWith("..") || path.isAbsolute(fromRoot)) {
    throw new Error(`Skill folder escapes the skills root: ${slug}`);
  }
  return { root: realRoot, dir: realDir };
}

async function resolveSkillFile(userDataPath, slug, rawPath) {
  const relativePath = normalizeRelativePath(rawPath);
  const { dir } = await resolveSkillDir(userDataPath, slug);
  const target = path.resolve(dir, relativePath);
  const inside = path.relative(dir, target);
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) {
    throw new Error(`File path escapes the skill folder: ${rawPath}`);
  }
  let realFile;
  try {
    realFile = await fs.promises.realpath(target);
  } catch {
    throw new Error(`File not found in skill "${slug}": ${relativePath}`);
  }
  const fromDir = path.relative(dir, realFile);
  if (fromDir.startsWith("..") || path.isAbsolute(fromDir)) {
    throw new Error(`File path escapes the skill folder: ${rawPath}`);
  }
  return { dir, file: realFile, relativePath };
}

function formatBytes(size) {
  const bytes = Number(size) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function collectSkillFiles(dir, options = {}) {
  const files = [];
  let truncated = false;
  let dirsLeft = options.maxEntries || MAX_TREE_ENTRIES;
  const maxDepth = options.maxDepth || MAX_TREE_DEPTH;

  const walk = async (current, rel, depth) => {
    if (truncated) return;
    let entries;
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (truncated) return;
      if (IGNORED_DIR_NAMES.has(entry.name)) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const childPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        files.push({ path: `${childRel}/`, type: "dir" });
        dirsLeft -= 1;
        if (dirsLeft <= 0) {
          truncated = true;
          return;
        }
        if (depth >= maxDepth) {
          truncated = true;
          continue;
        }
        await walk(childPath, childRel, depth + 1);
      } else if (entry.isFile()) {
        let size = null;
        try {
          size = (await fs.promises.stat(childPath)).size;
        } catch {
          size = null;
        }
        files.push({ path: childRel, type: "file", size });
        dirsLeft -= 1;
        if (dirsLeft <= 0) {
          truncated = true;
          return;
        }
      }
    }
  };

  await walk(dir, "", 0);
  return { files, truncated };
}

function formatFileList(files) {
  if (!files.length) return "(skill folder is empty)";
  return files
    .map((entry) =>
      entry.type === "dir" ? `${entry.path}` : `${entry.path} (${formatBytes(entry.size)})`
    )
    .join("\n");
}

function formatFrontmatter(frontmatter) {
  if (frontmatter == null) return "(none)";
  if (typeof frontmatter === "string") return frontmatter.trim() ? frontmatter.trim() : "(none)";
  if (typeof frontmatter === "object") {
    const keys = Object.keys(frontmatter);
    if (!keys.length) return "(none)";
    try {
      return keys.map((key) => `${key}: ${JSON.stringify(frontmatter[key])}`).join("\n");
    } catch {
      return "(frontmatter could not be serialized)";
    }
  }
  return String(frontmatter);
}

async function readSkillDetail(userDataPath, slug) {
  const store = getSkillsStore();
  if (store && typeof store.getSkill === "function") {
    const detail = await store.getSkill(userDataPath, slug);
    if (!detail || typeof detail !== "object") throw new Error(`Skill not found: ${slug}`);
    const body = typeof detail.body === "string" ? detail.body : "";
    const markdown = typeof detail.markdown === "string" ? detail.markdown : "";
    return {
      summary: detail.summary || null,
      frontmatter: detail.frontmatter == null ? null : detail.frontmatter,
      body: body || markdown,
    };
  }
  // Fallback when only readSkillFile is exposed.
  const readSkillFile = requireStoreMethod("readSkillFile");
  const result = await readSkillFile(userDataPath, slug, "SKILL.md");
  const content = String((result && result.content) || "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  return {
    summary: null,
    frontmatter: match ? match[1] : null,
    body: match ? content.slice(match[0].length) : content,
  };
}

function normalizeAction(input) {
  const raw = String((input && input.action) || "").trim().toLowerCase();
  if (raw) {
    if (!ACTIONS.has(raw)) throw new Error(`Unknown skill action: ${raw}`);
    return raw;
  }
  const hasPath = Boolean(input && (input.path || input.file || input.relPath || input.rel_path));
  const hasSlug = Boolean(input && (input.slug || input.skill || input.name || input.id));
  if (hasPath) return "read_file";
  if (hasSlug) return "read";
  return "list";
}

function rawSlugFromInput(input) {
  const value = input && (input.slug ?? input.skill ?? input.name ?? input.id);
  return String(value == null ? "" : value).trim();
}

/**
 * Resolve the model-supplied slug to a real skill folder.
 * Accepts the exact slug or (fallback) the human skill name shown in the prompt catalog.
 */
async function resolveSkillSlug(userDataPath, candidate) {
  if (!candidate) {
    throw new Error("skill requires a 'slug'. Call action=list to see the available skills.");
  }
  if (isSlugLike(candidate)) {
    try {
      await resolveSkillDir(userDataPath, candidate);
      return candidate;
    } catch {
      /* not a folder name — try a name lookup below */
    }
  }
  let skills = [];
  try {
    skills = await listSkillsForTool(userDataPath, "");
  } catch {
    skills = [];
  }
  const needle = candidate.toLowerCase();
  const exact = skills.filter(
    (skill) => skill.slug.toLowerCase() === needle || skill.name.toLowerCase() === needle
  );
  if (exact.length) return exact[0].slug;
  const partial = skills.filter(
    (skill) =>
      skill.name.toLowerCase().includes(needle) || skill.slug.toLowerCase().includes(needle)
  );
  if (partial.length === 1) return partial[0].slug;
  if (partial.length > 1) {
    throw new Error(
      `Ambiguous skill "${candidate}". Use one of these slugs: ${partial
        .slice(0, 10)
        .map((skill) => skill.slug)
        .join(", ")}`
    );
  }
  throw new Error(`Skill not found: ${candidate}. Call action=list to see the installed skills.`);
}

async function listSkillsForTool(userDataPath, query) {
  const listSkills = requireStoreMethod("listSkills");
  const raw = await listSkills(userDataPath);
  const list = Array.isArray(raw) ? raw : Array.isArray(raw && raw.skills) ? raw.skills : [];
  const skills = list
    .filter((skill) => skill && typeof skill.slug === "string" && skill.slug.trim())
    .map((skill) => {
      const description = String(skill.description || "").replace(/\s+/g, " ").trim();
      return {
        slug: String(skill.slug).trim(),
        name: String(skill.name || skill.slug || "").trim(),
        description:
          description.length > MAX_LIST_DESCRIPTION_CHARS
            ? `${description.slice(0, MAX_LIST_DESCRIPTION_CHARS - 1).trimEnd()}…`
            : description,
        enabled: skill.enabled !== false,
        valid: skill.valid !== false,
        raw: skill,
      };
    });
  const needle = String(query || "").trim();
  if (needle) {
    const order = new Map(searchDocs(skills.map((skill) => skillDoc(skill.raw)), needle).map((hit, index) => [hit.id, index]));
    return skills
      .filter((skill) => order.has(skill.slug))
      .sort((a, b) => order.get(a.slug) - order.get(b.slug))
      .map(({ raw, ...skill }) => skill);
  }
  // Ready skills first so the model sees actionable entries before disabled ones.
  return skills
    .map((skill, index) => ({ skill, index }))
    .sort((a, b) => {
      const rank = (entry) => (entry.skill.enabled && entry.skill.valid ? 0 : 1);
      return rank(a) - rank(b) || a.index - b.index;
    })
    .map(({ skill: { raw, ...skill } }) => skill);
}

const bodyCache = new Map();
const scanCache = new Map();

/** Security scan of an installed skill before use, cached until SKILL.md changes. */
async function scanBeforeUse(dir) {
  let mtimeMs = 0;
  try {
    mtimeMs = (await fs.promises.stat(path.join(dir, "SKILL.md"))).mtimeMs;
  } catch {
    mtimeMs = 0;
  }
  const cached = scanCache.get(dir);
  if (cached && cached.mtimeMs === mtimeMs) return cached.report;
  const report = scanSkillFolder(dir);
  scanCache.set(dir, { mtimeMs, report });
  return report;
}

/** First SEARCH_BODY_BYTES of SKILL.md (frontmatter included — it only adds terms), cached by mtime. */
async function readSearchBody(root, slug) {
  const file = path.join(root, slug, "SKILL.md");
  try {
    const stat = await fs.promises.stat(file);
    const cached = bodyCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.text;
    const handle = await fs.promises.open(file, "r");
    try {
      const buffer = Buffer.alloc(Math.min(SEARCH_BODY_BYTES, stat.size));
      await handle.read(buffer, 0, buffer.length, 0);
      const text = buffer.toString("utf8");
      bodyCache.set(file, { mtimeMs: stat.mtimeMs, text });
      return text;
    } finally {
      await handle.close();
    }
  } catch {
    return "";
  }
}

/** Ranked search over name, slug, tags, description and the SKILL.md body. */
async function searchSkillsForTool(userDataPath, query, limit) {
  const listSkills = requireStoreMethod("listSkills");
  const raw = await listSkills(userDataPath);
  const list = (Array.isArray(raw) ? raw : Array.isArray(raw && raw.skills) ? raw.skills : []).filter(
    (skill) => skill && typeof skill.slug === "string" && skill.slug.trim() && skill.enabled !== false && skill.valid !== false
  );
  const root = skillsRootPath(userDataPath);
  const docs = await Promise.all(list.map(async (skill) => skillDoc(skill, await readSearchBody(root, skill.slug))));
  const bySlug = new Map(list.map((skill) => [skill.slug, skill]));
  return searchDocs(docs, query, { limit }).map((hit) => {
    const skill = bySlug.get(hit.id);
    const description = String(skill.description || "").replace(/\s+/g, " ").trim();
    return {
      slug: hit.id,
      name: String(skill.name || hit.id).trim(),
      description:
        description.length > MAX_LIST_DESCRIPTION_CHARS
          ? `${description.slice(0, MAX_LIST_DESCRIPTION_CHARS - 1).trimEnd()}…`
          : description,
      score: hit.score,
    };
  });
}

function searchText(query, hits) {
  if (!hits.length) {
    return `No installed skill matches "${query}". Try other words (synonyms, English terms) or action=list.`;
  }
  const lines = hits.map(
    (hit, index) => `${index + 1}. ${hit.name} (${hit.slug}) [${hit.score}]${hit.description ? ` — ${hit.description}` : ""}`
  );
  return `Skills matching "${query}" (best first):\n${lines.join("\n")}\nLoad the ones you need with action=read.`;
}

function listText(skills) {
  if (!skills.length) {
    return "No skills installed. Add one as <userData>/skills/<slug>/SKILL.md.";
  }
  const usable = skills.filter((skill) => skill.enabled && skill.valid);
  const header = `Skills (${usable.length} ready${skills.length !== usable.length ? `, ${skills.length - usable.length} disabled/invalid` : ""}):`;
  const lines = skills.map((skill) => {
    const flags = [];
    if (!skill.enabled) flags.push("disabled");
    if (!skill.valid) flags.push("invalid");
    const suffix = flags.length ? ` [${flags.join(", ")}]` : "";
    return `- ${skill.name} (${skill.slug})${skill.description ? ` — ${skill.description}` : ""}${suffix}`;
  });
  return `${header}\n${lines.join("\n")}`;
}

module.exports = {
  name: "skill",
  description:
    "Load an installed skill (a folder with SKILL.md under <userData>/skills) on demand. " +
    "The system prompt only lists skill names/descriptions — read the instructions before acting on a matching task. " +
    "Actions: " +
    "search {query, limit?} → ranked matches over the whole library (name, tags, description, SKILL.md text; typo-tolerant, Russian words are mapped to English terms) — use it to find skills in a large library; " +
    "read {slug} → SKILL.md body + frontmatter + file list; " +
    "files {slug} → paths inside the skill folder; " +
    "read_file {slug, path} → content of one file inside the skill (max 200 KB); " +
    "list [query] → installed skills. " +
    "The slug is the skill folder name; a skill's display name from the prompt catalog is also accepted. " +
    "Paths are always relative to the skill folder (no absolute paths, no '..').",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["search", "list", "read", "files", "read_file"],
        description: "What to do with the skill store",
      },
      slug: {
        type: "string",
        description:
          "Skill slug — the folder name under <userData>/skills (the display name from the catalog also works)",
      },
      path: {
        type: "string",
        description:
          "For action=read_file: file path relative to the skill folder (e.g. SKILL.md or references/api.md). Absolute paths and '..' are rejected.",
      },
      query: {
        type: "string",
        description: "For action=search (required) or action=list (optional filter): words describing the task or skill",
      },
      limit: {
        type: "integer",
        description: `For action=search: max results (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT})`,
      },
    },
    required: ["action"],
  },
  async execute(input = {}, context = {}) {
    const action = normalizeAction(input);
    const userDataPath = context.userDataPath;
    if (!userDataPath) {
      throw new Error("Skills are not available in this context (no userData path).");
    }

    if (action === "search") {
      const query = String(input.query || input.q || "").trim();
      if (!query) throw new Error("skill action=search requires 'query'.");
      const limit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, Number(input.limit) || DEFAULT_SEARCH_LIMIT));
      const hits = await searchSkillsForTool(userDataPath, query, limit);
      return { query, count: hits.length, skills: hits, __toolText: searchText(query, hits) };
    }

    if (action === "list") {
      const skills = await listSkillsForTool(userDataPath, input.query);
      const text = listText(skills);
      return { count: skills.length, skills, __toolText: text };
    }

    const slug = await resolveSkillSlug(userDataPath, rawSlugFromInput(input));

    if (action === "files") {
      const { dir } = await resolveSkillDir(userDataPath, slug);
      const { files, truncated } = await collectSkillFiles(dir);
      const text =
        `Skill files: ${slug}\n` +
        formatFileList(files) +
        (truncated ? `\n(file list truncated at ${MAX_TREE_ENTRIES} entries)` : "");
      return { slug, root: dir, files, truncated, __toolText: text };
    }

    if (action === "read_file") {
      const rawPath = input.path || input.file || input.relPath || input.rel_path;
      const { file, relativePath } = await resolveSkillFile(userDataPath, slug, rawPath);
      const stat = await fs.promises.stat(file);
      if (!stat.isFile()) throw new Error(`Not a file: ${relativePath}`);
      if (stat.size > MAX_FILE_BYTES) {
        throw new Error(
          `File too large to read: ${relativePath} is ${stat.size} bytes (limit ${MAX_FILE_BYTES} bytes / 200 KB). Read a smaller reference file instead.`
        );
      }
      const buffer = await fs.promises.readFile(file);
      if (buffer.subarray(0, 8000).includes(0)) {
        throw new Error(`Binary file cannot be read as text: ${relativePath}`);
      }
      const content = buffer.toString("utf8");
      const text = `skill: ${slug}\npath: ${relativePath}\nsize: ${stat.size} bytes\n---\n${content}`;
      return { slug, path: relativePath, size: stat.size, content, __toolText: text };
    }

    // action === "read"
    const { dir } = await resolveSkillDir(userDataPath, slug);
    const security = await scanBeforeUse(dir);
    if (security.verdict === "blocked") {
      throw new Error(
        `Skill "${slug}" is blocked by the security scan and must not be used. Tell the user.\n${formatScanReport(security, slug)}`
      );
    }
    const detail = await readSkillDetail(userDataPath, slug);
    const { files, truncated } = await collectSkillFiles(dir);
    const fullBody = String(detail.body || "");
    const bodyTruncated = fullBody.length > MAX_BODY_CHARS;
    const body = bodyTruncated ? fullBody.slice(0, MAX_BODY_CHARS) : fullBody;
    const summary = detail.summary && typeof detail.summary === "object" ? detail.summary : {};
    const name = String(summary.name || slug).trim();

    const parts = [];
    if (security.verdict === "risky") {
      parts.push(
        `WARNING — the security scan flagged this skill. Do not run its commands or scripts without the user's explicit approval.\n${formatScanReport(security, slug)}`
      );
    }
    parts.push(`Skill: ${name} (${slug})`);
    if (summary.description) parts.push(`description: ${String(summary.description).trim()}`);
    parts.push(`frontmatter (YAML metadata, NOT part of the body below):\n${formatFrontmatter(detail.frontmatter)}`);
    parts.push(
      `SKILL.md body (frontmatter omitted${bodyTruncated ? `, truncated at ${MAX_BODY_CHARS} characters — read path=SKILL.md with action=read_file for the rest` : ""}):\n${body.trim() || "(empty)"}`
    );
    parts.push(
      `files (${files.length}${truncated ? "+" : ""}):\n${formatFileList(files)}`
    );

    return {
      slug,
      name,
      description: summary.description || "",
      frontmatter: detail.frontmatter == null ? null : detail.frontmatter,
      body,
      bodyTruncated,
      files,
      filesTruncated: truncated,
      root: dir,
      __toolText: parts.join("\n\n"),
    };
  },
};
