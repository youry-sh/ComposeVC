#!/usr/bin/env node
/**
 * tests/skills/makeFixture300.mjs — deterministic generator of a throwaway
 * 300-skill profile used by the A32 performance check.
 *
 * USAGE
 *   node tests/skills/makeFixture300.mjs                    # 300 skills, fixed seed
 *   node tests/skills/makeFixture300.mjs --out /tmp/my-fix  # write into a folder you pick
 *   node tests/skills/makeFixture300.mjs --count 300 --seed 20261105 --quiet
 *
 * WHERE IT WRITES
 *   Default target: a fresh folder inside the OS temp dir —
 *     <tmpdir>/composevc-skills-300-XXXXXX/
 *       skills/skills.json                     v2 index (enabled, contentHash, lastCheckedAt)
 *       skills/<slug>/SKILL.md                 valid frontmatter, name == slug
 *       skills/<slug>/{agents,references,scripts,assets}/…   0…4 small files
 *       fixture-manifest.json                  seed, count, sizes
 *   The repository is never touched: the fixture is generated on demand and must
 *   not be committed. Delete it with `rm -rf <path>` when finished.
 *
 * OUTPUT
 *   stdout: exactly one line — the absolute path of the generated profile root
 *           (pass it straight to a command substitution or to the app's userData
 *           switcher).
 *   stderr: a short human summary (suppressed with --quiet).
 *
 * DETERMINISM
 *   Same seed + same count ⇒ same slugs, same file names, same bytes; only
 *   file mtimes differ (they come from the filesystem). `lastCheckedAt` in the
 *   index is derived from those mtimes (+60 s), so a reconcile pass over the
 *   fixture finds nothing to re-hash — the perf run measures the UI, not I/O.
 *
 * Self-checks (fail fast, exit code 1): every slug passes `isValidSlug`, every
 * description stays within 1024 characters, every folder really has SKILL.md.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../../electron/skills/skillsCore.cjs");

const DEFAULT_COUNT = 300;
const DEFAULT_SEED = 20261105;

/* ------------------------------------------------------------- arguments */

function parseArgs(argv) {
  const options = { count: DEFAULT_COUNT, seed: DEFAULT_SEED, out: "", quiet: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--quiet" || arg === "-q") {
      options.quiet = true;
    } else if (arg === "--out" || arg === "-o") {
      options.out = argv[index + 1] || "";
      index += 1;
    } else if (arg.startsWith("--out=")) {
      options.out = arg.slice("--out=".length);
    } else if (arg === "--count" || arg === "-n") {
      options.count = Number(argv[index + 1]);
      index += 1;
    } else if (arg.startsWith("--count=")) {
      options.count = Number(arg.slice("--count=".length));
    } else if (arg === "--seed" || arg === "-s") {
      options.seed = Number(argv[index + 1]);
      index += 1;
    } else if (arg.startsWith("--seed=")) {
      options.seed = Number(arg.slice("--seed=".length));
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!Number.isInteger(options.count) || options.count < 1) throw new Error("--count must be a positive integer");
  if (!Number.isFinite(options.seed)) throw new Error("--seed must be a number");
  return options;
}

/* ------------------------------------------------------------------- rng */

/** mulberry32 — small, fast, fully deterministic for a fixed seed. */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(random, list) {
  return list[Math.floor(random() * list.length) % list.length];
}

function intBetween(random, min, max) {
  return min + Math.floor(random() * (max - min + 1));
}

/* ------------------------------------------------------------- word bank */

const ADJECTIVES = [
  "quiet", "rapid", "solid", "narrow", "bold", "clean", "sharp", "warm", "crisp", "calm",
  "bright", "dense", "light", "prime", "steady", "vivid", "subtle", "plain", "deep", "fresh",
];
const NOUNS = [
  "atlas", "beacon", "canvas", "delta", "ember", "fabric", "gauge", "harbor", "inbox", "junction",
  "kernel", "ledger", "matrix", "notebook", "orbit", "palette", "quarry", "router", "signal", "tunnel",
  "umbrella", "vector", "widget", "yard", "zenith", "anchor", "bridge", "catalog", "drift", "engine",
];
const VERBS = [
  "reads", "writes", "checks", "formats", "groups", "filters", "renames", "summarizes", "verifies", "collects",
  "converts", "explains", "marks", "sorts", "splits", "joins", "counts", "labels", "tracks", "clears",
];
const TOPICS = [
  "markdown files", "prompt sections", "the task inbox", "log lines", "JSON documents", "CSS tokens",
  "release notes", "the file tree", "commit messages", "test fixtures", "the skill catalog", "UI strings",
];

/** Description lengths that force every catalog cut (160 / 200 / no cut). */
const DESCRIPTION_LENGTHS = [48, 120, 240, 400, 700, 1024];

const FILE_TEMPLATES = [
  { dir: "agents", name: "notes.md", lines: 6 },
  { dir: "references", name: "guide.md", lines: 12 },
  { dir: "scripts", name: "run.sh", lines: 5, shebang: true },
  { dir: "assets", name: "data.txt", lines: 8 },
];

/* ----------------------------------------------------------- generation */

/** Build one skill: slug, frontmatter description and body text. */
function makeSkill(random, index) {
  const slugWords = [pick(random, ADJECTIVES), pick(random, NOUNS)];
  if (random() < 0.4) slugWords.push(pick(random, NOUNS));
  const slug = `${slugWords.join("-")}-${String(index).padStart(3, "0")}`;

  // Every tenth skill has no description, like a hastily written one.
  const wantsDescription = index % 10 !== 0;
  const targetLength = DESCRIPTION_LENGTHS[index % DESCRIPTION_LENGTHS.length];
  let description = "";
  while (wantsDescription && description.length < targetLength) {
    const chunk = `${pick(random, VERBS)} ${pick(random, TOPICS)}`;
    description = description ? `${description} ${chunk}` : chunk;
  }
  if (description.length > core.LIMITS.descriptionChars) description = description.slice(0, core.LIMITS.descriptionChars);

  const paragraphCount = intBetween(random, 1, 6);
  const paragraphs = [];
  for (let paragraph = 0; paragraph < paragraphCount; paragraph += 1) {
    const sentences = intBetween(random, 1, 4);
    const parts = [];
    for (let sentence = 0; sentence < sentences; sentence += 1) {
      parts.push(`${pick(random, VERBS)} ${pick(random, TOPICS)} ${pick(random, ADJECTIVES)}`);
    }
    paragraphs.push(`${parts.join(". ")}.`);
  }

  const fileCount = intBetween(random, 0, FILE_TEMPLATES.length);
  const files = FILE_TEMPLATES.slice(0, fileCount).map((template) => {
    const body = [];
    for (let line = 0; line < template.lines; line += 1) {
      body.push(`${pick(random, VERBS)} ${pick(random, TOPICS)} (${pick(random, ADJECTIVES)})`);
    }
    return {
      rel: `${template.dir}/${template.name}`,
      content: template.shebang ? `#!/bin/sh\n# ${slug}\n${body.join("\n")}\n` : `${body.join("\n")}\n`,
    };
  });

  const markdown = [
    "---",
    `name: ${slug}`,
    `description: ${description}`,
    "license: MIT",
    "metadata:",
    "  fixture: perf-300",
    `  index: "${index}"`,
    "---",
    "",
    `# ${slug}`,
    "",
    paragraphs.join("\n\n"),
    "",
  ].join("\n");

  return { slug, description, markdown, skillFiles: files };
}

function writeSkill(root, skill) {
  const dir = path.join(root, skill.slug);
  fs.mkdirSync(dir, { recursive: true });
  const skillFile = path.join(dir, "SKILL.md");
  fs.writeFileSync(skillFile, skill.markdown, "utf8");
  const files = [skillFile];
  for (const file of skill.skillFiles) {
    const target = path.join(dir, ...file.rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content, "utf8");
    files.push(target);
  }
  return { dir, skillFile, files };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      [
        "makeFixture300.mjs — deterministic 300-skill fixture for the A32 perf check",
        "",
        "  node tests/skills/makeFixture300.mjs [--out DIR] [--count N] [--seed N] [--quiet]",
        "",
        "Default output: <tmpdir>/composevc-skills-300-XXXXXX (printed on stdout).",
        "The fixture is disposable and is never committed to the repository.",
        "",
      ].join("\n")
    );
    return;
  }

  const root = options.out
    ? (() => {
        const target = path.resolve(options.out);
        // Never mix our fixture with somebody else's folder.
        if (fs.existsSync(target)) {
          const existing = fs.readdirSync(target);
          if (existing.length > 0 && !existing.includes("fixture-manifest.json")) {
            throw new Error(
              `--out ${target} is not empty and does not look like a generated fixture; pick an empty folder`
            );
          }
        }
        fs.mkdirSync(target, { recursive: true });
        return target;
      })()
    : fs.mkdtempSync(path.join(os.tmpdir(), "composevc-skills-300-"));
  const skillsRoot = path.join(root, "skills");
  fs.mkdirSync(skillsRoot, { recursive: true });

  const random = mulberry32(options.seed);
  const skills = [];
  let totalBytes = 0;
  let newestMtimeMs = 0;

  for (let index = 0; index < options.count; index += 1) {
    const skill = makeSkill(random, index);
    if (!core.isValidSlug(skill.slug)) throw new Error(`generated an invalid slug: ${skill.slug}`);
    if (skill.description.length > core.LIMITS.descriptionChars) throw new Error(`description too long: ${skill.slug}`);
    const written = writeSkill(skillsRoot, skill);
    skills.push({ slug: skill.slug, description: skill.description, markdown: skill.markdown, ...written });
    for (const file of written.files) {
      const stats = fs.statSync(file);
      totalBytes += stats.size;
      newestMtimeMs = Math.max(newestMtimeMs, stats.mtimeMs);
    }
  }

  // Index last, so the skill-folder mtimes are already final.
  const lastCheckedAt = new Date(Math.ceil(newestMtimeMs) + 60_000).toISOString();
  const index = { version: 2, entries: {} };
  const installedAt = "2026-01-01T00:00:00.000Z";
  for (const skill of skills) {
    index.entries[skill.slug] = {
      enabled: true,
      sourceUrl: "",
      subpath: skill.slug,
      installedAt,
      contentHash: core.hashContent(skill.markdown),
      lastCheckedAt,
      installKind: "folder",
    };
  }
  const indexFile = path.join(skillsRoot, "skills.json");
  fs.writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`, "utf8");

  const manifest = {
    generator: "tests/skills/makeFixture300.mjs",
    seed: options.seed,
    count: skills.length,
    indexVersion: 2,
    totalBytes,
    files: skills.reduce((sum, skill) => sum + skill.files.length, 0),
    descriptions: {
      min: Math.min(...skills.map((skill) => skill.description.length)),
      max: Math.max(...skills.map((skill) => skill.description.length)),
    },
  };
  fs.writeFileSync(path.join(root, "fixture-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  if (!options.quiet) {
    process.stderr.write(
      [
        `makeFixture300: ${manifest.count} skills, ${manifest.files} files, ${manifest.totalBytes} bytes`,
        `  descriptions ${manifest.descriptions.min}…${manifest.descriptions.max} chars`,
        `  index ${indexFile}`,
        `  remove with: rm -rf ${root}`,
        "",
      ].join("\n")
    );
  }

  // stdout: the path only, so it can be used directly.
  process.stdout.write(`${root}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`makeFixture300: ${error && error.message ? error.message : error}\n`);
  process.exitCode = 1;
}
