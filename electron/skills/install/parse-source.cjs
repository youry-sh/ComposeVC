"use strict";

/**
 * Turn what a user pastes into an install source, the way Claude Code / Codex
 * skill installers read it:
 *   https://github.com/o/r                         → repo, default branch
 *   https://github.com/o/r/tree/<ref>/<path>       → repo @ref, skill folder <path>
 *   https://github.com/o/r/blob/<ref>/<path>/SKILL.md → same, folder of that SKILL.md
 *   o/r  ·  o/r/<path>                             → GitHub shorthand
 *   any other https:// | ssh:// | git@host:o/r     → passed through
 * A bare word (a skill name) is not a source: returns null.
 *
 * `ref` is a single path segment (branch or tag; branch names with "/" must be
 * given as `subpath` separately — GitHub links cannot disambiguate them).
 *
 * @returns {{url: string, ref: string, subpath: string, github: {owner: string, repo: string}|null} | null}
 */
function parseSkillSource(raw, subpathInput) {
  const value = String(raw == null ? "" : raw).trim().replace(/\/+$/, "");
  const explicitSubpath = String(subpathInput == null ? "" : subpathInput).trim().replace(/^\/+|\/+$/g, "");
  if (!value) return null;

  const tree = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/(?:tree|blob)\/([^/\s]+)(?:\/(.+))?$/i.exec(value);
  if (tree) {
    let sub = tree[4] || "";
    if (/(^|\/)SKILL\.md$/i.test(sub)) sub = sub.replace(/\/?SKILL\.md$/i, "");
    return github(tree[1], tree[2], tree[3], explicitSubpath || sub);
  }
  const repo = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(value);
  if (repo) return github(repo[1], repo[2], "", explicitSubpath);
  if (/^(https?|ssh|git):\/\//i.test(value) || /^git@[^:\s]+:\S+$/.test(value)) {
    const ssh = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(value);
    return { url: value, ref: "", subpath: explicitSubpath, github: ssh ? { owner: ssh[1], repo: ssh[2] } : null };
  }
  const short = /^([A-Za-z0-9][\w.-]*)\/([A-Za-z0-9][\w.-]*?)(?:\.git)?(?:\/(.+))?$/.exec(value);
  if (short) return github(short[1], short[2], "", explicitSubpath || short[3] || "");
  return null;
}

function github(owner, repo, ref, subpath) {
  return {
    url: `https://github.com/${owner}/${repo}`,
    ref: ref || "",
    subpath: subpath || "",
    github: { owner, repo },
  };
}

module.exports = { parseSkillSource };
