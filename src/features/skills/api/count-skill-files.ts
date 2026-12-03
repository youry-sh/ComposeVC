import type { SkillTreeNode } from "./skill-summary";


export const countSkillFiles = (node: SkillTreeNode | null): number => {
  if (!node) return 0;
  if (node.type === "file") return 1;
  return (node.children || []).reduce((total, child) => total + countSkillFiles(child), 0);
};


export type InstallFailure = { title: string; hint?: string; detail?: string; retryGit?: boolean };


type FailureRule = {
  codes: string[];
  pattern?: RegExp;
  title: string;
  hint?: string;
  retryGit?: boolean;
};


const FAILURE_RULES: FailureRule[] = [
  {
    codes: ["no-git", "git-missing", "git-not-found", "git-unavailable", "enoent-git"],
    pattern: /git (?:was )?not (?:found|installed)|command not found: git|'git' is not recognized/,
    title: "Git is not installed — the skill cannot be cloned.",
    hint: "Install Git from git-scm.com (or add it to PATH), restart ComposeVC and retry.",
    retryGit: true,
  },
  {
    codes: ["multiple", "ambiguous", "multiple-skills", "many", "multi-skill"],
    pattern: /(?:more than one|several|multiple) skills?/,
    title: "This repository contains several skills.",
    hint: "Pick the folder that holds the SKILL.md you want (subpath) and install again.",
  },
  {
    codes: ["exists", "already-installed", "installed", "duplicate", "eexist", "exists-conflict"],
    pattern: /already (?:installed|exists)/,
    title: "This skill is already installed.",
    hint: "Remove the existing copy first, or install a fork under a different name.",
  },
  {
    codes: ["no-skill-md", "missing-skill-md", "not-a-skill", "invalid-skill", "no-skill", "empty"],
    pattern: /no skill\.md|skill\.md (?:was )?not found|missing skill\.md/,
    title: "No SKILL.md found in this repository.",
    hint: "Point the URL at the skill folder, or set a subpath such as skills/my-skill.",
  },
  {
    codes: ["network", "timeout", "offline", "etimedout", "enotfound", "econnrefused", "fetch-failed", "dns"],
    pattern: /etimedout|enotfound|econnrefused|could not resolve host|network|timed? ?out|offline/,
    title: "Could not reach the repository.",
    hint: "Check the connection (VPN/proxy) and retry — GitHub clones time out on a blocked network.",
  },
  {
    codes: ["auth", "private", "forbidden", "unauthorized", "permission-denied"],
    pattern: /authentication failed|permission denied|could not read username|repository not found|403|401/,
    title: "The repository is private or needs credentials.",
    hint: "Only public HTTPS repositories can be cloned here.",
  },
  {
    codes: ["invalid-url", "bad-url", "url", "bad-request"],
    pattern: /invalid (?:git )?url|not a git (?:url|repository)/,
    title: "That does not look like a Git URL.",
    hint: "Use the form https://github.com/owner/repo (optionally with /tree/<branch>/<path>).",
  },
  {
    codes: ["canceled", "cancelled", "aborted", "abort"],
    pattern: /cancel+ed/,
    title: "Install canceled.",
  },
];


/**
 * Human wording for a backend error. Prefers the machine `code`, falls back to a
 * pattern match on the message, then to the raw text (never hides the detail).
 */
export const describeInstallError = (
  code: string | undefined,
  message: string | undefined
): InstallFailure => {
  const key = (code || "").trim().toLowerCase();
  const detail = (message || "").trim();
  const probe = `${key} ${detail}`.toLowerCase();
  const rule =
    FAILURE_RULES.find((entry) => key && entry.codes.includes(key)) ||
    FAILURE_RULES.find((entry) => entry.pattern && entry.pattern.test(probe));
  if (!rule) {
    return {
      title: detail || "The skill could not be installed.",
      hint: detail ? undefined : "Retry, or paste a direct link to the folder that holds SKILL.md.",
    };
  }
  return {
    title: rule.title,
    hint: rule.hint,
    detail: detail && detail.toLowerCase() !== rule.title.toLowerCase() ? detail : undefined,
    retryGit: rule.retryGit,
  };
};


export const isCancelCode = (code: string | undefined): boolean =>
  ["canceled", "cancelled", "aborted", "abort"].includes((code || "").trim().toLowerCase());
export { FAILURE_RULES };
export type { FailureRule };
