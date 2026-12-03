#!/usr/bin/env node
/**
 * release-version.mjs — decide and validate the version of a release.
 *
 * Used by .github/workflows/release.yml:
 *   node scripts/release-version.mjs "<input>"      → prints e.g. 1.2.0
 *
 * Rules:
 *   - input "1.2.0" or "v1.2.0"        → that version (strict semver x.y.z[-pre])
 *   - input "" / "patch" / "minor" / "major" → bump of the newest existing v* tag
 *     (no tags yet → 1.0.0)
 *   - the version must not exist as a tag and must be newer than every tag,
 *     so installed apps always see it as an update
 * Tags are read with `git tag -l "v*"` (the workflow checks out full history).
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function parseVersion(value) {
  const match = SEMVER.exec(String(value || "").trim().replace(/^v/i, ""));
  if (!match) return null;
  return { major: +match[1], minor: +match[2], patch: +match[3], pre: match[4] || "" };
}

export function formatVersion(v) {
  return `${v.major}.${v.minor}.${v.patch}${v.pre ? `-${v.pre}` : ""}`;
}

export function compare(a, b) {
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre > b.pre ? 1 : -1;
}

/** @returns {{ ok: true, version: string } | { ok: false, error: string }} */
export function resolveVersion(input, tags) {
  const existing = (tags || []).map(parseVersion).filter(Boolean).sort(compare);
  const latest = existing.at(-1) || null;
  const raw = String(input || "").trim().toLowerCase();

  let next;
  if (raw === "" || raw === "patch" || raw === "minor" || raw === "major") {
    if (!latest) return { ok: true, version: "1.0.0" };
    const base = { ...latest, pre: "" };
    if (raw === "major") next = { major: base.major + 1, minor: 0, patch: 0, pre: "" };
    else if (raw === "minor") next = { major: base.major, minor: base.minor + 1, patch: 0, pre: "" };
    else next = latest.pre ? base : { ...base, patch: base.patch + 1 };
  } else {
    next = parseVersion(raw);
    if (!next) return { ok: false, error: `"${input}" is not a version — use 1.2.3, v1.2.3, patch, minor or major` };
  }

  const version = formatVersion(next);
  if (existing.some((v) => compare(v, next) === 0)) {
    return { ok: false, error: `v${version} already exists — pick a newer version` };
  }
  if (latest && compare(next, latest) < 0) {
    return { ok: false, error: `v${version} is older than the latest release v${formatVersion(latest)} — installed apps would ignore it` };
  }
  return { ok: true, version };
}

function readTags() {
  try {
    return execFileSync("git", ["tag", "-l", "v*"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = resolveVersion(process.argv[2] || "", readTags());
  if (!result.ok) {
    console.error(`::error::${result.error}`);
    process.exit(1);
  }
  console.log(result.version);
}
