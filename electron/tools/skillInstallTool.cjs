"use strict";

/**
 * `skill_install` — lets the agent find, install and security-check skills on
 * the user's request ("install the pdf skill", a GitHub link, owner/repo…).
 *
 * Install goes through the same quarantine → scan → commit pipeline as the
 * Skills panel: the whole skill folder (SKILL.md + scripts/, references/, …)
 * is cloned into quarantine, validated, statically scanned, and only then moved
 * into `<userData>/skills/<slug>` and enabled. `blocked` scans are refused,
 * `risky` scans need `allow_risky=true`, which the agent may pass only after the
 * user confirmed the report.
 */

const path = require("path");
const { searchDocs } = require("../skills/search.cjs");
const { scanSkillFolder, formatScanReport } = require("../skills/security.cjs");
const { parseSkillSource } = require("../skills/install/parse-source.cjs");

const GITHUB_API = "https://api.github.com";
const OFFICIAL_REPO = "anthropics/skills";
const OFFICIAL_DIR = "skills";
const FETCH_TIMEOUT_MS = 15_000;
const MAX_FIND_RESULTS = 10;
const SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** Upper bound for one `all=true` pack install. */
const MAX_PACK_SKILLS = 50;

function loadInstaller() {
  return require("../skills/skillsInstall.cjs");
}

function loadStore() {
  return require("../skills/skillsStore.cjs");
}

function invalidatePromptCache() {
  try {
    require("../skills/service/invalidate-prompt-cache.cjs").invalidatePromptCache();
  } catch {
    /* the next prompt build re-reads the index anyway */
  }
}

async function githubJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "ComposeVC" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`GitHub ${response.status} for ${url}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Candidates for a skill name: the official skills repo first, then GitHub repositories. */
async function findSkills(query) {
  const results = [];
  const errors = [];
  try {
    const listing = await githubJson(`${GITHUB_API}/repos/${OFFICIAL_REPO}/contents/${OFFICIAL_DIR}`);
    const dirs = (Array.isArray(listing) ? listing : []).filter((entry) => entry && entry.type === "dir");
    const docs = dirs.map((entry) => ({ id: entry.name, slug: entry.name, name: entry.name.replace(/[-_]/g, " ") }));
    for (const hit of searchDocs(docs, query, { limit: 5 })) {
      results.push({
        source: `https://github.com/${OFFICIAL_REPO}`,
        subpath: `${OFFICIAL_DIR}/${hit.id}`,
        name: hit.id,
        origin: "official",
        score: hit.score,
      });
    }
  } catch (error) {
    errors.push(`official catalog: ${error.message}`);
  }
  try {
    const q = encodeURIComponent(`${query} skill in:name,description,readme`);
    const found = await githubJson(`${GITHUB_API}/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`);
    for (const repo of (found && found.items) || []) {
      results.push({
        source: repo.html_url,
        subpath: "",
        name: repo.full_name,
        description: String(repo.description || "").slice(0, 200),
        stars: repo.stargazers_count,
        updated: repo.pushed_at,
        origin: "github",
      });
    }
  } catch (error) {
    errors.push(`github search: ${error.message}`);
  }
  return { results: results.slice(0, MAX_FIND_RESULTS), errors };
}

function findText(query, found) {
  if (!found.results.length) {
    return `No skills found for "${query}".${found.errors.length ? ` (${found.errors.join("; ")})` : ""}`;
  }
  const lines = found.results.map((item, index) => {
    const meta = item.origin === "official" ? "official" : `★${item.stars ?? 0}`;
    return `${index + 1}. ${item.name} [${meta}] source=${item.source}${item.subpath ? ` subpath=${item.subpath}` : ""}${item.description ? ` — ${item.description}` : ""}`;
  });
  return `Skill candidates for "${query}":\n${lines.join("\n")}\nInstall one with action=install source=<source> subpath=<subpath>. A repo may hold several skills: pass the subpath of the folder that contains SKILL.md.`;
}

function errorText(result) {
  const error = (result && result.error) || {};
  const details = error.details && error.details.candidates ? ` Candidates: ${JSON.stringify(error.details.candidates).slice(0, 600)}` : "";
  return `${error.code || "ERROR"}: ${error.message || "install failed"}${details}`;
}

/** Prepare → scan → commit one skill folder; never throws. */
async function installOne(userDataPath, target, input) {
  const installer = loadInstaller();
  const where = `${target.url}${target.ref ? `@${target.ref}` : ""}${target.subpath ? ` / ${target.subpath}` : ""}`;
  const prepared = await installer.prepare({
    userDataPath,
    url: target.url,
    ref: target.ref || undefined,
    subpath: target.subpath || undefined,
    overwrite: input.overwrite === true,
  });
  if (!prepared || !prepared.ok) {
    return { installed: false, where, error: prepared && prepared.error, text: `${where}: install failed — ${errorText(prepared)}` };
  }
  const { jobId, candidate } = prepared.data;
  const security = prepared.data.security || { verdict: "clean", counts: {}, findings: [], filesScanned: 0 };
  const report = formatScanReport(security, candidate.slug);
  const allowRisky = input.allow_risky === true || input.allowRisky === true;
  if (security.verdict === "blocked" || (security.verdict === "risky" && !allowRisky)) {
    await installer.cancel(jobId).catch(() => undefined);
    const advice =
      security.verdict === "blocked"
        ? "NOT installed: critical findings. Show this report to the user; do not retry."
        : "NOT installed: high-risk findings. Show this report to the user and ask; only if they explicitly accept the risk, retry with allow_risky=true.";
    return { installed: false, where, slug: candidate.slug, security, text: `${candidate.slug}: ${advice}\n${report}` };
  }
  const committed = await installer.commit({ jobId, enable: true, allowRisky });
  if (!committed || !committed.ok) {
    await installer.cancel(jobId).catch(() => undefined);
    return { installed: false, where, error: committed && committed.error, text: `${where}: install failed — ${errorText(committed)}` };
  }
  const slug = committed.data.slug;
  return {
    installed: true,
    where,
    slug,
    name: candidate.name,
    security,
    text:
      `Installed and enabled "${candidate.name || slug}" (${slug}) from ${where}, ${security.filesScanned} files.` +
      `${candidate.description ? `\ndescription: ${candidate.description}` : ""}\n${report}`,
  };
}

/** Skill folders of a multi-skill repo (pack/plugin), from the installer's "multiple" answer. */
async function listRepoSkills(userDataPath, target) {
  const installer = loadInstaller();
  const probe = await installer.prepare({ userDataPath, url: target.url, ref: target.ref || undefined });
  if (probe && probe.ok) {
    await installer.cancel(probe.data.jobId).catch(() => undefined);
    return { subpaths: [""] };
  }
  const candidates = probe && probe.error && probe.error.details && probe.error.details.candidates;
  return Array.isArray(candidates) && candidates.length ? { subpaths: candidates } : { error: probe };
}

async function installSkill(userDataPath, input) {
  const source = String(input.source || input.url || input.name || "").trim();
  if (!source) throw new Error("skill_install action=install requires 'source' (URL, owner/repo[/path] or a skill name).");

  let target = parseSkillSource(source, input.subpath);
  if (!target) {
    if (!SKILL_NAME_RE.test(source)) throw new Error(`Not a URL, owner/repo or skill name: ${source}`);
    const found = await findSkills(source);
    const official = found.results.find((item) => item.origin === "official" && item.name.toLowerCase() === source.toLowerCase());
    if (!official) {
      return { installed: false, needsChoice: true, candidates: found.results, __toolText: findText(source, found) };
    }
    target = parseSkillSource(official.source, official.subpath);
  }

  let subpaths = Array.isArray(input.subpaths) ? input.subpaths.map((item) => String(item || "").trim()).filter(Boolean) : [];
  if (!subpaths.length && input.all === true && !target.subpath) {
    const listed = await listRepoSkills(userDataPath, target);
    if (!listed.subpaths) return { installed: false, __toolText: `Install failed — ${errorText(listed.error)}` };
    subpaths = listed.subpaths;
  }
  if (!subpaths.length) subpaths = [target.subpath];

  const results = [];
  for (const subpath of subpaths.slice(0, MAX_PACK_SKILLS)) {
    results.push(await installOne(userDataPath, { ...target, subpath }, input));
  }
  if (results.some((result) => result.installed)) invalidatePromptCache();
  const installed = results.filter((result) => result.installed);
  const multiple = results.length === 1 && results[0].error && results[0].error.details && results[0].error.details.candidates;
  const hint = multiple
    ? "\nThis repo holds several skills: pass subpath (one), subpaths (several) or all=true (the whole pack, like a Claude Code plugin)."
    : "";
  return {
    installed: installed.length > 0,
    slugs: installed.map((result) => result.slug),
    results: results.map(({ text, ...rest }) => rest),
    __toolText:
      `${installed.length}/${results.length} skill(s) installed.` +
      `${installed.length ? ` Load with the skill tool: action=read, slug=${installed.map((result) => result.slug).join(" | ")}.` : ""}\n\n` +
      results.map((result) => result.text).join("\n\n") +
      hint,
  };
}

function scanInstalled(userDataPath, slugInput) {
  const store = loadStore();
  const slug = String(slugInput || "").trim();
  if (!slug) throw new Error("skill_install action=scan requires 'slug'.");
  const detail = store.getSkill(userDataPath, slug);
  const report = scanSkillFolder(path.join(store.skillsRoot(userDataPath), detail.slug));
  return { slug: detail.slug, security: report, __toolText: formatScanReport(report, detail.slug) };
}

module.exports = {
  name: "skill_install",
  description:
    "Find, install and security-check skills (folders with SKILL.md plus any scripts/, references/, assets/) when the user asks to add a skill. " +
    "Actions: find {query} → candidates from the official anthropics/skills catalog and GitHub; " +
    "install {source, subpath?|subpaths?|all?, overwrite?, allow_risky?} → source is a GitHub link (repo, or tree/blob link to the skill folder incl. branch), owner/repo[/path], any git URL, or an official skill name; " +
    "all=true installs every skill of a multi-skill repo / Claude Code plugin pack (marketplace.json/plugin.json and skills/*/SKILL.md); " +
    "the whole folder is cloned into quarantine, validated, statically scanned (prompt injection, hidden Unicode, remote exec, reverse shells, credential theft, exfiltration, obfuscation, miners, binaries) and only then installed and enabled; " +
    "scan {slug} → re-scan an installed skill. " +
    "A blocked scan is never installed; a risky scan needs allow_risky=true, which you may pass ONLY after showing the report to the user and getting explicit consent.",
  isReadOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["find", "install", "scan"], description: "What to do" },
      query: { type: "string", description: "For action=find: skill name or words" },
      source: {
        type: "string",
        description: "For action=install: GitHub URL (repo or …/tree/<ref>/<skill-folder>), owner/repo[/path], git URL, or official skill name",
      },
      subpath: { type: "string", description: "For action=install: folder inside the repo that holds SKILL.md" },
      subpaths: { type: "array", items: { type: "string" }, description: "For action=install: several skill folders of one repo" },
      all: { type: "boolean", description: "For action=install: install every skill found in the repo (pack/plugin)" },
      overwrite: { type: "boolean", description: "For action=install: replace an installed skill with the same slug (old copy is backed up)" },
      allow_risky: { type: "boolean", description: "For action=install: accept HIGH findings — only after the user explicitly agreed" },
      slug: { type: "string", description: "For action=scan: installed skill slug" },
    },
    required: ["action"],
  },
  async execute(input = {}, context = {}) {
    const userDataPath = context.userDataPath;
    if (!userDataPath) throw new Error("Skills are not available in this context (no userData path).");
    const action = String(input.action || "").trim().toLowerCase();
    if (action === "find") {
      const query = String(input.query || input.name || "").trim();
      if (!query) throw new Error("skill_install action=find requires 'query'.");
      const found = await findSkills(query);
      return { query, candidates: found.results, errors: found.errors, __toolText: findText(query, found) };
    }
    if (action === "install") return installSkill(userDataPath, input);
    if (action === "scan") return scanInstalled(userDataPath, input.slug || input.name);
    throw new Error(`Unknown skill_install action: ${action || "(empty)"}`);
  },
};
