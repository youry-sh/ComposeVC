"use strict";

/**
 * tests/skills/skillsCore.test.cjs — unit tests for the skill contract owner.
 *
 * Covers
 *   M1  `electron/skills/skillsCore.cjs` is the only home of the slug rule, the
 *       LIMITS numbers, the frontmatter parser, the validator and `hashContent`.
 *   M17 slug / parser / name==slug / description ≤1024 / broken YAML / 600-line
 *       frontmatter / empty file / CRLF.
 *   A1  the module exports no catalog builder, and no other module in
 *       `electron/` or `src/` re-declares the contract slug regex (D6).
 *
 * Run: node tests/skills/skillsCore.test.cjs
 * Pure functions only: nothing here touches a real userData folder.
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const core = require("../../electron/skills/skillsCore.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const CORE_FILE = path.join(PROJECT_ROOT, "electron", "skills", "skillsCore.cjs");

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** A SKILL.md with the given raw frontmatter lines (no `---` fences). */
function markdown(frontmatterLines, body = "# Body\n\nText.\n") {
  return `---\n${frontmatterLines.join("\n")}\n---\n${body}`;
}

/* ------------------------------------------------------------------ slug */

test("SLUG_RE is the exact contract pattern and is not stateful", () => {
  assert.ok(core.SLUG_RE instanceof RegExp, "SLUG_RE must be a RegExp");
  assert.equal(core.SLUG_RE.source, "^[a-z0-9]+(-[a-z0-9]+)*$");
  // A /g or /y flag makes `.test()` keep `lastIndex`, so the same slug would
  // alternate between true and false across calls.
  assert.equal(core.SLUG_RE.flags, "", "SLUG_RE must not be global/sticky");
  assert.equal(core.SLUG_RE.test("alpha"), true);
  assert.equal(core.SLUG_RE.test("alpha"), true, "second test() must give the same answer");
});

test("isValidSlug accepts every legal shape", () => {
  const valid = [
    "a",
    "z9",
    "ab",
    "a-b",
    "skill-1",
    "a1-b2-c3",
    "x".repeat(64),
    `${"a".repeat(32)}-${"b".repeat(31)}`,
  ];
  for (const slug of valid) {
    assert.equal(core.isValidSlug(slug), true, `"${slug}" (len ${slug.length}) must be valid`);
  }
});

test("isValidSlug rejects uppercase, underscores, spaces, dots and bad dashes", () => {
  const invalid = ["", "-a", "a-", "a--b", "A", "aB", "a_b", "a.b", "a b", " x", "x ", "a\nb", "a/b", "a:b"];
  for (const slug of invalid) {
    assert.equal(core.isValidSlug(slug), false, `"${slug}" must be invalid`);
  }
});

test("isValidSlug caps the length at 64 characters", () => {
  assert.equal(core.isValidSlug("x".repeat(64)), true, "64 chars is still valid");
  assert.equal(core.isValidSlug("x".repeat(65)), false, "65 chars is too long");
  assert.equal(core.LIMITS.slugChars, 64, "LIMITS.slugChars carries the same bound");
});

test("isValidSlug is false for non-strings instead of throwing", () => {
  for (const value of [null, undefined, 0, 42, true, {}, [], ["a"]]) {
    assert.equal(core.isValidSlug(value), false, `${JSON.stringify(value)} must be invalid`);
  }
});

/* ---------------------------------------------------------------- LIMITS */

test("LIMITS carries the documented numbers", () => {
  assert.equal(core.LIMITS.slugChars, 64);
  assert.equal(core.LIMITS.descriptionChars, 1024);
  assert.equal(core.LIMITS.frontmatterLines, 600);
  assert.equal(core.LIMITS.fileBytes, 2 * 1024 * 1024);
  assert.equal(core.LIMITS.treeDepth, 5);
  assert.equal(core.LIMITS.treeNodes, 500);
  assert.equal(core.LIMITS.agentSkills, 8);
  assert.equal(core.LIMITS.sectionChars, 1500);
  // The named aliases must agree with LIMITS (they used to be five copies).
  assert.equal(core.MAX_DESCRIPTION_CHARS, core.LIMITS.descriptionChars);
  assert.equal(core.MAX_FRONTMATTER_LINES, core.LIMITS.frontmatterLines);
  assert.equal(core.MAX_FILE_BYTES, core.LIMITS.fileBytes);
  assert.equal(core.MAX_TREE_DEPTH, core.LIMITS.treeDepth);
  assert.equal(core.MAX_TREE_NODES, core.LIMITS.treeNodes);
  assert.equal(core.MAX_AGENT_SKILLS, core.LIMITS.agentSkills);
  assert.equal(core.MAX_SECTION_CHARS, core.LIMITS.sectionChars);
});

/* ---------------------------------------------------------------- parser */

test("parseSkillMarkdown reads a normal frontmatter block", () => {
  const text = markdown(
    [
      "name: demo-skill",
      "description: Does one thing well.",
      "license: MIT",
      "compatibility: any",
      "allowed-tools: [read_file, grep]",
      "metadata:",
      "  author: Someone",
      "  site: https://example.com",
    ],
    "# Demo\n\nBody text.\n"
  );
  const parsed = core.parseSkillMarkdown(text);
  assert.deepEqual(parsed.errors, [], "a well-formed file has no parser errors");
  assert.equal(parsed.frontmatter.name, "demo-skill");
  assert.equal(parsed.frontmatter.description, "Does one thing well.");
  assert.equal(parsed.frontmatter.license, "MIT");
  assert.equal(parsed.frontmatter.compatibility, "any");
  assert.deepEqual(parsed.frontmatter.allowedTools, ["read_file", "grep"]);
  assert.deepEqual(parsed.frontmatter.metadata, { author: "Someone", site: "https://example.com" });
  assert.ok(parsed.body.startsWith("# Demo"), "body starts after the closing fence");
  assert.ok(!parsed.body.includes("name: demo-skill"), "frontmatter is not part of the body");
});

test("parseSkillMarkdown handles quotes, comments, block scalars and allowedTools aliases", () => {
  const quoted = core.parseSkillMarkdown(
    markdown(['name: quoted', 'description: "Line one: with colon"', "license: MIT # trailing comment"])
  );
  assert.equal(quoted.frontmatter.description, "Line one: with colon", "quoted scalar keeps the colon");
  assert.equal(quoted.frontmatter.license, "MIT", "trailing comment is dropped");

  const folded = core.parseSkillMarkdown(markdown(["name: folded", "description: >", "  line one", "  line two"]));
  assert.equal(folded.frontmatter.description, "line one line two", "folded block scalar");

  const literal = core.parseSkillMarkdown(markdown(["name: literal", "description: |", "  line one", "  line two"]));
  assert.equal(literal.frontmatter.description, "line one\nline two", "literal block scalar keeps newlines");

  const commaList = core.parseSkillMarkdown(markdown(["name: tools", "allowedTools: read_file, grep"]));
  assert.deepEqual(commaList.frontmatter.allowedTools, ["read_file", "grep"]);

  const snake = core.parseSkillMarkdown(markdown(["name: tools", "allowed_tools:", "  - read_file", "  - grep"]));
  assert.deepEqual(snake.frontmatter.allowedTools, ["read_file", "grep"]);
});

test("parseSkillMarkdown without a frontmatter fence reports an error and keeps the text as body", () => {
  const parsed = core.parseSkillMarkdown("# Just markdown\n\nNo frontmatter here.\n");
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0], /Frontmatter не найден/);
  assert.equal(parsed.frontmatter.name, "");
  assert.ok(parsed.body.includes("No frontmatter here"));
});

test("parseSkillMarkdown with an unclosed fence reports an error instead of throwing", () => {
  const parsed = core.parseSkillMarkdown("---\nname: demo\ndescription: never closed\n");
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0], /не закрыт/);
  assert.equal(parsed.frontmatter.name, "", "nothing is trusted from an unclosed block");
});

test("parseSkillMarkdown survives broken YAML (duplicate keys, stray lines, list at top level)", () => {
  const broken = markdown([
    "name: demo",
    "name: again",
    "::: broken",
    "- list item",
    "description: still readable",
  ]);
  let parsed;
  assert.doesNotThrow(() => {
    parsed = core.parseSkillMarkdown(broken);
  }, "the parser never throws");
  assert.ok(parsed.errors.length >= 3, `expected several parser errors, got ${JSON.stringify(parsed.errors)}`);
  assert.ok(
    parsed.errors.some((message) => message.includes("Повторяющийся ключ")),
    "duplicate key is reported"
  );
  assert.ok(
    parsed.errors.some((message) => message.includes("Не удалось разобрать строку")),
    "an unparsable line is reported"
  );
  assert.ok(
    parsed.errors.some((message) => message.includes("Ожидался ключ")),
    "a list item where a key was expected is reported"
  );
  assert.equal(parsed.frontmatter.description.trim(), "still readable", "readable keys are still returned");
});

test("parseSkillMarkdown accepts a 600-line frontmatter and rejects 601", () => {
  const frontmatterOfLines = (count) => {
    const lines = ["name: long-block"];
    for (let index = 1; index < count; index += 1) lines.push(`k${index}: v${index}`);
    assert.equal(lines.length, count, "test fixture really has the requested number of lines");
    return lines;
  };

  const atLimit = core.parseSkillMarkdown(markdown(frontmatterOfLines(600)));
  assert.equal(
    atLimit.errors.filter((message) => /слишком длинный/.test(message)).length,
    0,
    "600 lines is still inside the limit"
  );
  assert.equal(atLimit.frontmatter.name, "long-block");

  const overLimit = core.parseSkillMarkdown(markdown(frontmatterOfLines(601)));
  assert.ok(
    overLimit.errors.some((message) => /слишком длинный/.test(message)),
    `601 lines must report the limit, got ${JSON.stringify(overLimit.errors)}`
  );
});

test("parseSkillMarkdown on an empty / whitespace-only file reports it as empty", () => {
  for (const text of ["", "   ", "\n\n", " \t \n"]) {
    const parsed = core.parseSkillMarkdown(text);
    assert.deepEqual(parsed.errors, ["SKILL.md пуст"], `"${JSON.stringify(text)}" reads as empty`);
    assert.equal(parsed.body, "");
    assert.equal(parsed.frontmatter.name, "");
    assert.equal(parsed.frontmatter.description, "");
  }
});

test("parseSkillMarkdown on a non-text value reports an error instead of throwing", () => {
  for (const value of [42, {}, [], Buffer.from("---\nname: demo\n---\n")]) {
    let parsed;
    assert.doesNotThrow(() => {
      parsed = core.parseSkillMarkdown(value);
    });
    assert.ok(parsed.errors.length >= 1, `${typeof value} must produce an error`);
    assert.equal(typeof parsed.body, "string");
  }
});

test("parseSkillMarkdown normalizes CRLF before parsing", () => {
  const crlf = "---\r\nname: demo\r\ndescription: Hello world\r\n---\r\nBody line\r\n";
  const parsed = core.parseSkillMarkdown(crlf);
  assert.deepEqual(parsed.errors, [], "CRLF is not a parse error");
  assert.equal(parsed.frontmatter.name, "demo");
  assert.equal(parsed.frontmatter.description, "Hello world");
  assert.ok(!parsed.body.includes("\r"), "no carriage return survives in the body");
  assert.ok(parsed.body.includes("Body line"));
});

/* ------------------------------------------------------------- validator */

test("validateSkill accepts name == slug with a short description", () => {
  const result = core.validateSkill({ slug: "demo", frontmatter: { name: "demo", description: "ok" } });
  assert.deepEqual(result, { valid: true, errors: [] });
});

test("validateSkill reports NAME_MISMATCH when frontmatter.name differs from the slug", () => {
  const result = core.validateSkill({ slug: "demo", frontmatter: { name: "other", description: "ok" } });
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors, [{ code: "NAME_MISMATCH", field: "name", value: "other", expected: "demo" }]);
});

test("validateSkill reports NAME_MISMATCH for a missing name", () => {
  const result = core.validateSkill({ slug: "demo", frontmatter: { description: "ok" } });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, "NAME_MISMATCH");
  assert.equal(result.errors[0].value, "");
  assert.equal(result.errors[0].expected, "demo");
});

test("validateSkill accepts a 1024-char description and rejects 1025", () => {
  const ok = core.validateSkill({
    slug: "demo",
    frontmatter: { name: "demo", description: "x".repeat(1024) },
  });
  assert.equal(ok.valid, true, "1024 chars is the allowed maximum");

  const tooLong = core.validateSkill({
    slug: "demo",
    frontmatter: { name: "demo", description: "x".repeat(1025) },
  });
  assert.equal(tooLong.valid, false);
  assert.deepEqual(tooLong.errors, [
    { code: "INVALID_DESCRIPTION", field: "description", value: 1025, expected: 1024 },
  ]);
  assert.equal(typeof tooLong.errors[0].value, "number", "value is the length, not the 1025-char body");
});

test("validateSkill reports INVALID_SLUG for a bad folder name", () => {
  const result = core.validateSkill({ slug: "Bad Slug", frontmatter: { name: "Bad Slug", description: "ok" } });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, "INVALID_SLUG");
  assert.equal(result.errors[0].field, "slug");
  assert.equal(result.errors[0].value, "Bad Slug");
  assert.match(String(result.errors[0].expected), /1…64 chars/);
});

test("validateSkill error order is fixed: slug → name → description", () => {
  const result = core.validateSkill({
    slug: "Bad Slug",
    frontmatter: { name: "other", description: "x".repeat(1025) },
  });
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ["INVALID_SLUG", "NAME_MISMATCH", "INVALID_DESCRIPTION"]
  );
});

test("validateSkill does not throw on garbage input", () => {
  for (const input of [null, undefined, 42, "demo", [], {}]) {
    const result = core.validateSkill(input);
    assert.equal(result.valid, false, `${JSON.stringify(input)} is not a valid skill`);
    assert.ok(Array.isArray(result.errors));
    assert.ok(result.errors.every((error) => typeof error.code === "string"));
  }
});

/* ------------------------------------------------------------------ hash */

test("hashContent is sha256 hex of the trimmed text", () => {
  assert.equal(core.hashContent("abc"), sha256("abc"), "matches a plain sha256 of the text");
  assert.match(core.hashContent("abc"), /^[0-9a-f]{64}$/);
});

test("hashContent is deterministic", () => {
  const text = "---\nname: demo\n---\nbody\n";
  assert.equal(core.hashContent(text), core.hashContent(text));
  assert.equal(core.hashContent(text), sha256(text.trim()));
});

test("hashContent trims surrounding whitespace but not inner whitespace", () => {
  assert.equal(core.hashContent("  demo\n"), core.hashContent("demo"), "an editor's trailing newline is not a change");
  assert.equal(core.hashContent("\n\tdemo  \n\n"), core.hashContent("demo"));
  assert.notEqual(core.hashContent("demo one"), core.hashContent("demo  one"), "inner spacing still matters");
  assert.notEqual(core.hashContent("demo"), core.hashContent("Demo"), "hash is case sensitive");
});

test("hashContent treats null/undefined as the empty string", () => {
  assert.equal(core.hashContent(null), sha256(""));
  assert.equal(core.hashContent(undefined), sha256(""));
  assert.equal(core.hashContent(""), sha256(""));
});

/* -------------------------------------------------------------------- A1 */

test("A1: skillsCore does not own or re-export the catalog builders", () => {
  assert.equal(core.buildSkillsCatalog, undefined, "buildSkillsCatalog belongs to catalog.cjs");
  assert.equal(core.buildSkillsUsage, undefined, "buildSkillsUsage belongs to catalog.cjs");
  const exported = Object.keys(core);
  assert.ok(!exported.includes("buildSkillsCatalog"), `exports: ${exported.join(", ")}`);
  assert.ok(!exported.includes("buildSkillsUsage"), `exports: ${exported.join(", ")}`);
});

test("A1: skillsCore is a pure library (no fs, no path, no electron)", () => {
  const source = fs.readFileSync(CORE_FILE, "utf8");
  for (const forbidden of ['require("fs")', "require('fs')", 'require("node:fs")', 'require("path")', 'require("node:path")', 'require("electron")']) {
    assert.equal(source.includes(forbidden), false, `skillsCore must not ${forbidden}`);
  }
  assert.ok(core.LIMITS && core.isValidSlug && core.parseSkillMarkdown && core.validateSkill && core.hashContent);
});

test("A1/D6: the contract slug regex is declared only in skillsCore (plus slugRule.ts re-use)", () => {
  // A *definition* is a regex literal (`/^…$/`) or a `new RegExp("^…")`, not a
  // message string that happens to quote the pattern. Comments are skipped for
  // the same reason.
  const regexLiteral = "/^[a-z0-9]+(-[a-z0-9]+)*$/";
  const bareLiteral = "/[a-z0-9]+(-[a-z0-9]+)*/";
  const patternText = "[a-z0-9]+(-[a-z0-9]+)*";
  // skillsCore owns the rule; skillTool.cjs has a deliberately softer end-user pattern (documented
  // exception) and is listed only so a future edit there does not surprise us.
  const allowed = new Set([
    path.join("electron", "skills", "skillsCore.cjs"),
    path.join("electron", "tools", "skillTool.cjs"),
  ]);
  const skipDirs = new Set(["node_modules", "dist", "build", "release", ".git", ".backup"]);
  const offenders = [];

  const definesRule = (line) =>
    line.includes(regexLiteral) || line.includes(bareLiteral) || (line.includes("RegExp") && line.includes(patternText));

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skipDirs.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!/\.(cjs|mjs|js|ts|tsx)$/.test(entry.name)) continue;
      const rel = path.relative(PROJECT_ROOT, abs);
      if (allowed.has(rel)) continue;
      const lines = fs.readFileSync(abs, "utf8").split("\n");
      lines.forEach((line, index) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
        if (definesRule(line)) offenders.push(`${rel}:${index + 1}: ${trimmed.slice(0, 120)}`);
      });
    }
  };

  walk(path.join(PROJECT_ROOT, "electron"));
  walk(path.join(PROJECT_ROOT, "src"));

  assert.deepEqual(offenders, [], `second slug-rule definition(s) found:\n  ${offenders.join("\n  ")}`);
});
