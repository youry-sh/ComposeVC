"use strict";

/**
 * tests/skills/path.test.cjs — M10 / A15 path containment.
 *
 * The rule under test is the one the app ships (M10, D-note):
 *   `path.resolve(root, sub)` → `fs.realpath` → `startsWith(root + path.sep)`
 * and it lives in `skillsInstall.cjs` / `skillsStore.cjs`. This file does NOT
 * re-implement the check: every case calls those modules and asserts the typed
 * error code the contract names (`INVALID_PATH`, M6). The store throws the
 * older lower-case spelling `invalid-path` — both are accepted here, the
 * meaning is what matters.
 *
 * Covered: `..` escapes, an absolute path outside the root, symlinks (file and
 * folder, pointing outside), a path that resolves outside only after
 * `realpath`, and positive controls proving no false positives.
 *
 * Run: node tests/skills/path.test.cjs
 * Real files in `fs.mkdtempSync` folders — no mocks, no network.
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const store = require("../../electron/skills/skillsStore.cjs");
const install = require("../../electron/skills/skillsInstall.cjs");

/** Both spellings of the M6 code are accepted; nothing else is. */
const INVALID_PATH_CODES = ["INVALID_PATH", "invalid-path"];

/* ------------------------------------------------------------- helpers */

function makeUserData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-path-"));
  fs.mkdirSync(path.join(dir, "skills"), { recursive: true });
  return dir;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function skillsRoot(dir) {
  return path.join(dir, "skills");
}

function writeSkill(userData, slug, files = {}) {
  const skillDir = path.join(skillsRoot(userData), slug);
  fs.mkdirSync(skillDir, { recursive: true });
  const defaults = {
    "SKILL.md": `---\nname: ${slug}\ndescription: Path fixture.\n---\n\n# ${slug}\n`,
    "notes.txt": "inside notes\n",
    "assets/notes.txt": "inside assets notes\n",
  };
  for (const [rel, content] of Object.entries({ ...defaults, ...files })) {
    const target = path.join(skillDir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
  }
  return skillDir;
}

/** A folder outside the skills root, holding a file a symlink could reach. */
function makeOutside() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-outside-"));
  fs.writeFileSync(path.join(dir, "secret.txt"), "TOP SECRET\n", "utf8");
  fs.mkdirSync(path.join(dir, "nested"), { recursive: true });
  fs.writeFileSync(path.join(dir, "nested", "secret.txt"), "TOP SECRET NESTED\n", "utf8");
  return dir;
}

/** @returns {boolean} false when the OS/filesystem refuses to create links. */
function trySymlink(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch {
    return false;
  }
}

function thrownCode(fn) {
  try {
    fn();
    return null;
  } catch (error) {
    return error && error.code ? error.code : String(error);
  }
}

function assertInvalidPath(fn, label) {
  const code = thrownCode(fn);
  assert.ok(INVALID_PATH_CODES.includes(code), `${label}: expected INVALID_PATH, got ${code}`);
}

/* --------------------------------------------------------- safeSubpath */

test("safeSubpath accepts a relative path and normalizes it", () => {
  assert.deepEqual(install.safeSubpath(""), { ok: true, rel: "" });
  assert.deepEqual(install.safeSubpath("skills/one"), { ok: true, rel: "skills/one" });
  assert.deepEqual(install.safeSubpath("./skills/one"), { ok: true, rel: "skills/one" });
  assert.deepEqual(install.safeSubpath("skills/one/"), { ok: true, rel: "skills/one" });
  assert.deepEqual(install.safeSubpath("skills//one"), { ok: true, rel: "skills/one" });
});

test("safeSubpath rejects every `..` escape", () => {
  for (const value of ["..", "../etc", "../../etc/passwd", "a/../../b", "a/b/../..", "skills/../../outside"]) {
    const result = install.safeSubpath(value);
    assert.equal(result.ok, false, `"${value}" must be refused`);
    assert.ok(result.error, `"${value}" must explain why`);
  }
});

test("safeSubpath rejects drive letters and control characters", () => {
  for (const value of ["C:/Windows/win.ini", "c:\\windows\\win.ini", "a\u0000b", "a\u001fb"]) {
    assert.equal(install.safeSubpath(value).ok, false, `"${value}" must be refused`);
  }
});

test("M10: safeSubpath refuses an absolute path outside the root", () => {
  // path.resolve(root, "/etc/passwd") is "/etc/passwd" — outside the root, so
  // M10 requires INVALID_PATH. Silently re-basing it to a relative path would
  // hide the caller's mistake instead of reporting it.
  for (const value of ["/etc/passwd", "/tmp/outside/skill"]) {
    const result = install.safeSubpath(value);
    assert.equal(result.ok, false, `absolute subpath "${value}" must be refused (M10), got ${JSON.stringify(result)}`);
  }
});

/* ----------------------------------------------------- resolveSkillDir */

test("resolveSkillDir accepts a subpath that really holds SKILL.md", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "skills-repo-"));
  try {
    fs.mkdirSync(path.join(repo, "skills", "one"), { recursive: true });
    fs.writeFileSync(path.join(repo, "skills", "one", "SKILL.md"), "---\nname: one\n---\n", "utf8");

    assert.deepEqual(await install.resolveSkillDir(repo, "skills/one"), { ok: true, rel: "skills/one" });
    // Root-level SKILL.md needs no subpath at all.
    fs.writeFileSync(path.join(repo, "SKILL.md"), "---\nname: root\n---\n", "utf8");
    assert.deepEqual(await install.resolveSkillDir(repo, ""), { ok: true, rel: "" });
  } finally {
    cleanup(repo);
  }
});

test("resolveSkillDir refuses a `..` subpath with invalid-subpath", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "skills-repo-"));
  try {
    fs.mkdirSync(path.join(repo, "skills", "one"), { recursive: true });
    fs.writeFileSync(path.join(repo, "skills", "one", "SKILL.md"), "---\nname: one\n---\n", "utf8");

    for (const value of ["..", "../outside", "skills/../../outside", "../../etc"]) {
      const result = await install.resolveSkillDir(repo, value);
      assert.equal(result.ok, false, `"${value}" must be refused`);
      assert.equal(result.code, "invalid-subpath", `"${value}" must map to invalid-subpath, got ${result.code}`);
    }
  } finally {
    cleanup(repo);
  }
});

test("M10: resolveSkillDir refuses an absolute subpath with invalid-subpath", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "skills-repo-"));
  try {
    fs.mkdirSync(path.join(repo, "skills", "one"), { recursive: true });
    fs.writeFileSync(path.join(repo, "skills", "one", "SKILL.md"), "---\nname: one\n---\n", "utf8");
    const outside = makeOutside();
    try {
      const result = await install.resolveSkillDir(repo, path.join(outside, "nested"));
      assert.equal(result.ok, false, "an absolute subpath outside the repo must be refused (M10)");
      assert.equal(result.code, "invalid-subpath", `expected invalid-subpath, got ${result.code}`);
    } finally {
      cleanup(outside);
    }
  } finally {
    cleanup(repo);
  }
});

/* ------------------------------------------------------- readSkillFile */

test("readSkillFile reads a file inside the skill folder (positive control)", () => {
  const dir = makeUserData();
  try {
    const skillDir = writeSkill(dir, "demo");
    const result = store.readSkillFile(dir, "demo", "notes.txt");

    assert.equal(result.content, "inside notes\n");
    assert.equal(result.relPath, "notes.txt");
    assert.equal(result.slug, "demo");
    const realRoot = fs.realpathSync(skillDir);
    assert.ok(result.path === realRoot || result.path.startsWith(realRoot + path.sep), "returned path is inside the skill folder");

    assert.equal(store.readSkillFile(dir, "demo", "assets/notes.txt").content, "inside assets notes\n");
    assert.equal(store.readSkillFile(dir, "demo", "./notes.txt").content, "inside notes\n");
    assert.equal(store.readSkillFile(dir, "demo", "assets\\notes.txt").content, "inside assets notes\n");
  } finally {
    cleanup(dir);
  }
});

test("readSkillFile refuses `..` escapes with INVALID_PATH", () => {
  const dir = makeUserData();
  try {
    writeSkill(dir, "demo");
    // A real file one level above the skill folder — reachable only via `..`.
    fs.writeFileSync(path.join(skillsRoot(dir), "skills.json"), '{"version":2,"entries":{}}', "utf8");

    assertInvalidPath(() => store.readSkillFile(dir, "demo", "../skills.json"), "../skills.json");
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "sub/../../skills.json"), "sub/../../skills.json");
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "../../etc/passwd"), "../../etc/passwd");
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "..\\..\\etc\\passwd"), "..\\..\\etc\\passwd");
    assertInvalidPath(() => store.readSkillFile(dir, "demo", ".."), "..");
  } finally {
    cleanup(dir);
  }
});

test("M10: readSkillFile refuses an absolute path outside the root", () => {
  const dir = makeUserData();
  const outside = makeOutside();
  try {
    writeSkill(dir, "demo");
    const absoluteOutside = path.join(outside, "secret.txt");
    // An absolute path must be INVALID_PATH (M10), never silently re-based into
    // the skill folder and never followed.
    assertInvalidPath(() => store.readSkillFile(dir, "demo", absoluteOutside), absoluteOutside);
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "/etc/passwd"), "/etc/passwd");
    // The sharpest form of the same rule: this absolute path exists INSIDE the
    // folder, so re-basing it silently answers with a different file instead of
    // reporting that the caller sent something it never should have.
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "/notes.txt"), "/notes.txt");
  } finally {
    cleanup(outside);
    cleanup(dir);
  }
});

test("readSkillFile follows no symlink that leaves the skill folder (INVALID_PATH)", (t) => {
  const dir = makeUserData();
  const outside = makeOutside();
  try {
    const skillDir = writeSkill(dir, "demo");
    if (!trySymlink(path.join(outside, "secret.txt"), path.join(skillDir, "link.txt"), "file")) {
      t.skip("this filesystem does not allow symlinks");
      return;
    }
    if (!trySymlink(path.join(outside, "nested"), path.join(skillDir, "out"), "dir")) {
      t.skip("this filesystem does not allow directory symlinks");
      return;
    }

    // The lexical path looks contained; only realpath reveals the escape.
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "link.txt"), "file symlink → outside");
    assertInvalidPath(() => store.readSkillFile(dir, "demo", "out/secret.txt"), "dir symlink → outside");

    // A symlink that stays inside is not an error (no false positives).
    assert.ok(trySymlink(path.join(skillDir, "notes.txt"), path.join(skillDir, "inside-link.txt"), "file"));
    const inside = store.readSkillFile(dir, "demo", "inside-link.txt");
    assert.equal(inside.content, "inside notes\n");
    const realRoot = fs.realpathSync(skillDir);
    assert.ok(inside.path.startsWith(realRoot + path.sep), "the resolved path is still inside the folder");
  } finally {
    cleanup(outside);
    cleanup(dir);
  }
});

test("the skill folder itself is addressed by a validated slug only", () => {
  const dir = makeUserData();
  try {
    writeSkill(dir, "demo");
    assert.equal(thrownCode(() => store.skillDir(dir, "..")), "invalid-slug");
    assert.equal(thrownCode(() => store.skillDir(dir, "../etc")), "invalid-slug");
    assert.equal(thrownCode(() => store.skillDir(dir, "demo/../../etc")), "invalid-slug");
    assert.equal(thrownCode(() => store.skillDir(dir, "")), "invalid-slug");
    assert.equal(thrownCode(() => store.skillDir(dir, "Demo")), "invalid-slug");
    // …and the accepted slug lands exactly one level below the root.
    assert.equal(store.skillDir(dir, "demo"), path.join(skillsRoot(dir), "demo"));
  } finally {
    cleanup(dir);
  }
});
