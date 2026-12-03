const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const skillsCatalog = require("../skills/catalog.cjs");

/** Compact prompt adapter; full skill instructions remain on disk. */
const SKILLS_CATALOG_LIMIT = 20;
const SKILLS_CATALOG_MAX_CHARS = 2500;
const SKILLS_CATALOG_HEADER =
  "## Skills (load on demand)\n" +
  "Available skills are listed below. When a task matches a skill, read its SKILL.md with the `skill` tool (action=read) before acting.";

let skillsStoreRef = null;
const SKILLS_STORE_MODULES = ["../skills/skillsStore.cjs", "../skills/index.cjs"];

/** Lazy/optional require of the background skills module (never cached on failure). */
function getSkillsStore() {
  if (skillsStoreRef) return skillsStoreRef;
  for (const moduleId of SKILLS_STORE_MODULES) {
    try {
      skillsStoreRef = require(moduleId);
      break;
    } catch {
      skillsStoreRef = null;
    }
  }
  return skillsStoreRef;
}

/** Root folder that holds <slug>/SKILL.md, as reported by the skills store. */
function skillsRootDir(userDataPath) {
  const store = getSkillsStore();
  try {
    if (store && typeof store.skillsRoot === "function") {
      const root = store.skillsRoot(userDataPath);
      if (root) return String(root);
    }
  } catch {
    /* fall back to the default layout below */
  }
  return path.join(String(userDataPath || ""), "skills");
}

/** Prefer indexed snapshots; older stores can still supply their list API. */
function readSkillsSnapshot(userDataPath) {
  if (!userDataPath) return null;
  const store = getSkillsStore();
  if (!store) return null;
  if (typeof store.getSnapshot === "function") {
    try {
      const snapshot = store.getSnapshot(userDataPath);
      if (snapshot && typeof snapshot === "object" && Array.isArray(snapshot.skills)) {
        return {
          version: snapshot.version === undefined ? null : snapshot.version,
          readOnly: snapshot.readOnly === true,
          entries: snapshot.entries && typeof snapshot.entries === "object" ? snapshot.entries : {},
          skills: snapshot.skills,
        };
      }
    } catch {
      /* fall through to the list API */
    }
  }
  if (typeof store.listSkills !== "function") return null;
  try {
    const raw = store.listSkills(userDataPath);
    const skills = Array.isArray(raw) ? raw : Array.isArray(raw && raw.skills) ? raw.skills : [];
    return { version: null, readOnly: false, entries: {}, skills };
  } catch {
    return null;
  }
}

/** Trimmed sha256 agrees with skillsCore.hashContent; an indexed hash wins. */
function skillFileHash(userDataPath, slug) {
  try {
    const markdown = fs.readFileSync(
      path.join(skillsRootDir(userDataPath), slug, "SKILL.md"),
      "utf8"
    );
    return crypto.createHash("sha256").update(markdown.trim(), "utf8").digest("hex");
  } catch {
    return "";
  }
}

/**
 * sha1 of sorted slug|enabled|contentHash lines, independent of index mtime or
 * record order. Content edits and toggles rotate the prompt-cache key.
 */
function skillsSignature(userDataPath) {
  if (!userDataPath) return "none";
  const snapshot = readSkillsSnapshot(userDataPath);
  if (!snapshot) return "none";
  const entries = snapshot.entries && typeof snapshot.entries === "object" ? snapshot.entries : {};
  const lines = [];
  const seen = new Set();
  for (const skill of snapshot.skills) {
    if (!skill || typeof skill !== "object") continue;
    const slug = typeof skill.slug === "string" ? skill.slug.trim() : "";
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const entry = entries[slug] && typeof entries[slug] === "object" ? entries[slug] : {};
    const indexedHash =
      typeof entry.contentHash === "string"
        ? entry.contentHash
        : typeof skill.contentHash === "string"
          ? skill.contentHash
          : "";
    const contentHash = indexedHash || skillFileHash(userDataPath, slug);
    lines.push(`${slug}|${skill.enabled !== false ? "true" : "false"}|${contentHash}`);
  }
  // Sorted lines (slug first), so the snapshot order alone cannot rotate the key.
  lines.sort();
  return crypto.createHash("sha1").update(lines.join("\n"), "utf8").digest("hex");
}

/**
 * Add the system-prompt header, shared character budget and overflow footer to
 * the catalog owned by skills/catalog.cjs. Errors degrade to an empty section.
 * @returns {Promise<string>}
 */
async function buildSkillsCatalog(userDataPath, query = "") {
  try {
    if (!userDataPath) return "";
    const snapshot = readSkillsSnapshot(userDataPath);
    if (!snapshot || !Array.isArray(snapshot.skills) || !snapshot.skills.length) return "";

    // The header and the newline after it are spent from the same budget the
    // catalog lines are measured against.
    const budget = SKILLS_CATALOG_MAX_CHARS - SKILLS_CATALOG_HEADER.length - 1;
    const catalog = skillsCatalog.buildSkillsCatalog(snapshot, {
      scope: "system",
      query: typeof query === "string" ? query : "",
      limitCount: SKILLS_CATALOG_LIMIT,
      limitChars: budget > 0 ? budget : SKILLS_CATALOG_MAX_CHARS,
    });
    if (!catalog.text) return "";

    let text = `${SKILLS_CATALOG_HEADER}\n${catalog.text}`;
    const omitted = catalog.excluded.filter(
      (item) => item.reason === "overflow-count" || item.reason === "overflow-chars"
    ).length;
    if (omitted > 0) {
      const note = `(${omitted} more skill${omitted === 1 ? "" : "s"} not shown — call the \`skill\` tool with action=list.)`;
      if (text.length + note.length + 1 <= SKILLS_CATALOG_MAX_CHARS) text += `\n${note}`;
    }
    return text;
  } catch {
    return "";
  }
}

module.exports = { skillsSignature, buildSkillsCatalog };
