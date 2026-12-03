"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");

const electron = path.resolve(__dirname, "../../electron");
const header = "## Skills (load on demand)\n" +
  "Available skills are listed below. When a task matches a skill, read its SKILL.md with the `skill` tool (action=read) before acting.";
const digest = (text) => crypto.createHash("sha1").update(text, "utf8").digest("hex");
const skill = { slug: "alpha", name: "Alpha", description: "Alpha task", enabled: true, valid: true };
const snapshot = () => ({ skills: [skill], entries: { alpha: { contentHash: "indexed" } } });

// Isolate module-local lazy state without patching Node's global module loader.
function load(file, overrides = {}) {
  const filename = path.join(electron, file);
  const realRequire = createRequire(filename);
  const module = { exports: {} };
  const localRequire = (id) => Object.hasOwn(overrides, id) ? overrides[id]() : realRequire(id);
  vm.runInThisContext(`(function(require, module, exports) {\n${fs.readFileSync(filename, "utf8")}\n})`, { filename })(
    localRequire, module, module.exports
  );
  return module.exports;
}
function adapter(store, catalog, extras = {}) {
  return load("agent/contextSkills.cjs", {
    "../skills/skillsStore.cjs": () => store,
    ...(catalog ? { "../skills/catalog.cjs": () => ({ buildSkillsCatalog: catalog }) } : {}),
    ...extras,
  });
}

test("context preserves its public exports and directly re-exports the adapter", () => {
  const context = require("../../electron/agent/context.cjs");
  const extracted = require("../../electron/agent/contextSkills.cjs");
  assert.deepEqual(Object.keys(context).sort(), [
    "buildSystemPrompt", "buildSystemPromptWithCatalogs", "buildSkillsCatalog", "skillsSignature",
    "getSkillScoutConfig", "normalizeSkillScoutConfig", "SKILL_SCOUT_DEFAULTS", "SKILL_SCOUT_LIMITS",
    "SKILL_SCOUT_SETTINGS_FILE", "invalidateContextCache",
  ].sort());
  assert.equal(context.skillsSignature, extracted.skillsSignature);
  assert.equal(context.buildSkillsCatalog, extracted.buildSkillsCatalog);
});

test("wrapper passes normalized snapshot/query and exact shared budget", async () => {
  let received;
  const api = adapter({ getSnapshot: () => ({ skills: [skill] }) }, (snap, options) => {
    received = { snap, options };
    return { text: "- alpha", excluded: [{ reason: "disabled" }, { reason: "overflow-count" }] };
  });
  assert.equal(await api.buildSkillsCatalog("/profile", "task"), `${header}\n- alpha\n(1 more skill not shown — call the \`skill\` tool with action=list.)`);
  assert.deepEqual(received.snap, { version: null, readOnly: false, entries: {}, skills: [skill] });
  assert.deepEqual(received.options, { scope: "system", query: "task", limitCount: 20, limitChars: 2500 - header.length - 1 });
  await api.buildSkillsCatalog("/profile", {});
  assert.equal(received.options.query, "");
});

test("wrapper counts both overflows, pluralizes and omits footer beyond budget", async () => {
  let text = "body";
  const api = adapter({ getSnapshot: snapshot }, () => ({ text, excluded: [
    { reason: "overflow-count" }, { reason: "overflow-chars" }, { reason: "invalid" },
  ] }));
  assert.equal(await api.buildSkillsCatalog("/profile"), `${header}\nbody\n(2 more skills not shown — call the \`skill\` tool with action=list.)`);
  text = "x".repeat(2500 - header.length - 1);
  const full = await api.buildSkillsCatalog("/profile");
  assert.equal(full, `${header}\n${text}`);
  assert.equal(full.length, 2500);
});

test("missing stores retry in order, secondary success stays cached", async () => {
  const calls = [];
  let available = false;
  const api = load("agent/contextSkills.cjs", {
    "../skills/skillsStore.cjs": () => { calls.push("primary"); throw Error("unavailable"); },
    "../skills/index.cjs": () => { calls.push("secondary"); if (!available) throw Error("unavailable"); return { getSnapshot: snapshot }; },
  });
  assert.equal(api.skillsSignature("/profile"), "none");
  assert.equal(await api.buildSkillsCatalog("/profile"), "");
  available = true;
  assert.equal(api.skillsSignature("/profile"), digest("alpha|true|indexed"));
  await api.buildSkillsCatalog("/profile");
  assert.deepEqual(calls, ["primary", "secondary", "primary", "secondary", "primary", "secondary"]);
});

test("bad snapshots fall back to both legacy list shapes", async () => {
  for (const bad of [() => { throw Error("snapshot"); }, () => ({ skills: null })]) {
    for (const raw of [[skill], { skills: [skill] }]) {
      const api = adapter({ getSnapshot: bad, listSkills: () => raw }, (snap) => {
        assert.deepEqual(snap, { version: null, readOnly: false, entries: {}, skills: [skill] });
        return { text: "legacy", excluded: [] };
      });
      assert.equal(await api.buildSkillsCatalog("/profile"), `${header}\nlegacy`);
    }
  }
});

test("missing input, broken stores, empty or malformed catalogs degrade safely", async () => {
  for (const store of [{}, { getSnapshot: () => null }, { listSkills: () => { throw Error("list"); } }]) {
    const api = adapter(store);
    assert.equal(api.skillsSignature("/profile"), "none");
    assert.equal(await api.buildSkillsCatalog("/profile"), "");
  }
  for (const result of [undefined, {}, { text: "" }, { text: "body" }]) {
    const api = adapter({ getSnapshot: snapshot }, () => result);
    assert.equal(await api.buildSkillsCatalog("/profile"), "");
  }
  const api = adapter({ getSnapshot: snapshot }, () => { throw Error("catalog"); });
  assert.equal(await api.buildSkillsCatalog("/profile"), "");
  assert.equal(await api.buildSkillsCatalog(null), "");
  assert.equal(api.skillsSignature(null), "none");
  assert.equal(await adapter({ listSkills: () => ({}) }).buildSkillsCatalog("/profile"), "");
});

test("signature keeps indexed precedence, deduplication and file/root fallbacks", () => {
  let reads = [];
  const store = { getSnapshot: () => ({ entries: { alpha: { contentHash: "entry" } }, skills: [
    null, {}, { slug: " alpha ", contentHash: "record" }, { slug: "alpha", enabled: false },
    { slug: "beta", enabled: false }, { slug: "gamma", contentHash: "record" },
  ] }), skillsRoot: () => "/custom" };
  const api = adapter(store, null, { fs: () => ({ readFileSync: (file) => { reads.push(file); return "  markdown\n"; } }) });
  const hash = crypto.createHash("sha256").update("markdown").digest("hex");
  assert.equal(api.skillsSignature("/profile"), digest(`alpha|true|entry\nbeta|false|${hash}\ngamma|true|record`));
  assert.deepEqual(reads, ["/custom/beta/SKILL.md"]);
  store.skillsRoot = () => { throw Error("root"); };
  reads = [];
  api.skillsSignature("/profile");
  assert.deepEqual(reads, ["/profile/skills/beta/SKILL.md"]);
  const missing = adapter({ listSkills: () => [{ slug: "alpha" }] }, null, {
    fs: () => ({ readFileSync: () => { throw Error("file"); } }),
  });
  assert.equal(missing.skillsSignature("/profile"), digest("alpha|true|"));
});

test("prompt cache still rotates on signature and honors scoped/global invalidation", async () => {
  let hash = "first";
  let reads = 0;
  const skills = adapter({ getSnapshot: () => ({ ...snapshot(), entries: { alpha: { contentHash: hash } } }) });
  const context = load("agent/context.cjs", {
    "./contextSkills.cjs": () => skills,
    "./instructions.cjs": () => ({ readAllInstructions: async () => ({ global: `read-${++reads}` }) }),
    child_process: () => ({ execFile: (_cmd, _args, _opts, callback) => callback(Error("no git"), "") }),
    fs: () => ({ promises: { readdir: async () => [] } }),
  });
  const options = { rootPath: "/project/", userDataPath: "/profile" };
  const first = await context.buildSystemPrompt(options);
  assert.equal(await context.buildSystemPrompt({ ...options, rootPath: "/project" }), first);
  assert.equal(reads, 1);
  hash = "changed";
  assert.notEqual(await context.buildSystemPrompt(options), first);
  assert.equal(reads, 2);
  context.invalidateContextCache("/unrelated");
  await context.buildSystemPrompt(options);
  assert.equal(reads, 2);
  context.invalidateContextCache("/project/");
  await context.buildSystemPrompt(options);
  assert.equal(reads, 3);
  context.invalidateContextCache();
  await context.buildSystemPrompt(options);
  assert.equal(reads, 4);
});
