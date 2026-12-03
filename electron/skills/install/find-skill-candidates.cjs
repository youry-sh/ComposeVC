const { store, path } = require("./00-requires.cjs");
const { MAX_SEARCH_DEPTH, MAX_CANDIDATES, fsp, MAX_SKILL_BYTES } = require("./fsp.cjs");
const { isInside } = require("./require-user-data.cjs");
const { SKIP_DIRECTORIES, isAbsoluteSubpath, safeSubpath, statOrNull } = require("./is-insecure-http-url.cjs");


const MANIFESTS = [".claude-plugin/marketplace.json", ".claude-plugin/plugin.json", "plugin.json"];

/**
 * Skill folders declared by Claude Code plugin manifests (`skills: ["./skills/x"]`,
 * per plugin in a marketplace, relative to the plugin `source`). Only folders
 * that really hold SKILL.md inside the clone are returned.
 */
async function manifestSkillDirs(cloneRoot) {
  const out = [];
  const addDir = async (base, rel) => {
    const safe = safeSubpath(path.posix.join(base || ".", String(rel || "")).replace(/^\.\/?/, ""));
    if (!safe.ok || !safe.rel) return;
    const target = path.resolve(cloneRoot, ...safe.rel.split("/"));
    if (!isInside(cloneRoot, target)) return;
    const stats = await statOrNull(path.join(target, store.SKILL_FILE));
    if (stats && stats.isFile()) out.push(safe.rel);
  };
  const fromPlugin = async (plugin, base) => {
    const skills = plugin && Array.isArray(plugin.skills) ? plugin.skills : typeof plugin?.skills === "string" ? [plugin.skills] : [];
    for (const entry of skills) if (typeof entry === "string") await addDir(base, entry);
  };
  for (const manifest of MANIFESTS) {
    let json;
    try {
      json = JSON.parse(await fsp.readFile(path.join(cloneRoot, manifest), "utf8"));
    } catch {
      continue;
    }
    await fromPlugin(json, ".");
    for (const plugin of Array.isArray(json && json.plugins) ? json.plugins : []) {
      const base = typeof plugin?.source === "string" ? plugin.source : ".";
      await fromPlugin(plugin, base);
    }
  }
  return out;
}

/** Every folder with SKILL.md: manifest-declared skills first, then a scan of the tree. */
async function findSkillCandidates(cloneRoot) {
  const found = [...new Set(await manifestSkillDirs(cloneRoot))];

  const walk = async (dir, rel, depth) => {
    if (depth > MAX_SEARCH_DEPTH || found.length >= MAX_CANDIDATES) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const hasSkillFile = entries.some((entry) => entry.isFile() && entry.name === store.SKILL_FILE);
    if (rel && hasSkillFile && !found.includes(rel)) found.push(rel);
    if (depth === MAX_SEARCH_DEPTH) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      if (entry.name.startsWith(".") && entry.name !== ".claude") continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      await walk(path.join(dir, entry.name), childRel, depth + 1);
      if (found.length >= MAX_CANDIDATES) return;
    }
  };

  await walk(cloneRoot, "", 0);
  return found;
}


/**
 * Decide which folder inside the clone is the skill.
 * @returns {Promise<{ok:true, rel:string} | {ok:false, code:string, error:string, candidates?:string[]}>}
 */
async function resolveSkillDir(cloneRoot, subpath) {
  // M10: an absolute subpath is refused BEFORE any `path.resolve`, even when the
  // same absolute path would point inside the clone — a subpath is relative by
  // contract, and silently re-basing it would answer with a different folder.
  if (isAbsoluteSubpath(subpath)) {
    return {
      ok: false,
      code: "invalid-subpath",
      error: `Недопустимый subpath: абсолютный путь не может быть subpath репозитория: ${subpath}`,
    };
  }
  if (subpath != null && String(subpath).trim() !== "") {
    const safe = safeSubpath(subpath);
    if (!safe.ok) return { ok: false, code: "invalid-subpath", error: safe.error };
    if (!safe.rel) return resolveSkillDir(cloneRoot, "");
    const target = path.resolve(cloneRoot, ...safe.rel.split("/"));
    if (!isInside(cloneRoot, target)) {
      return { ok: false, code: "invalid-subpath", error: `subpath выходит за пределы репозитория: ${subpath}` };
    }
    const stats = await statOrNull(path.join(target, store.SKILL_FILE));
    if (!stats || !stats.isFile()) {
      return { ok: false, code: "not-found", error: `В папке "${safe.rel}" нет ${store.SKILL_FILE}` };
    }
    return { ok: true, rel: safe.rel };
  }

  const rootSkill = await statOrNull(path.join(cloneRoot, store.SKILL_FILE));
  if (rootSkill && rootSkill.isFile()) return { ok: true, rel: "" };

  const candidates = await findSkillCandidates(cloneRoot);
  if (candidates.length === 0) {
    return {
      ok: false,
      code: "no-skill",
      error: `В репозитории нет ${store.SKILL_FILE} (проверены корень и ${MAX_SEARCH_DEPTH} уровня вложенности)`,
    };
  }
  if (candidates.length > 1) {
    return {
      ok: false,
      code: "multiple",
      error: `Найдено несколько скилов: ${candidates.join(", ")}. Укажите subpath.`,
      candidates,
    };
  }
  return { ok: true, rel: candidates[0] };
}


/** Total size of regular files (`.git` excluded), early exit above the cap. */
async function computeSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const stats = await fsp.lstat(abs);
        total += stats.size;
      } catch {
        /* unreadable file: not counted */
      }
      if (total > MAX_SKILL_BYTES) return total;
    }
  }
  return total;
}
module.exports = { findSkillCandidates, resolveSkillDir, computeSize };
