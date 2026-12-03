"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "../../scripts/release-notes.mjs")).href);

test("one-line notes with section markers become headed lists", async () => {
  const { formatNotes } = await load();
  const out = formatNotes("**Изменения для будущего релиза** **Добавлено:** - Добавлена A - Добавлена B **Исправлено:** - Исправлена C");
  assert.equal(out, "### Добавлено\n- Добавлена A\n- Добавлена B\n\n### Исправлено\n- Исправлена C");
});

test("plain sentences are grouped by their first word", async () => {
  const { formatNotes } = await load();
  const out = formatNotes("Улучшен список: шире. Добавлена установка. Это удобно. Исправлена ошибка.");
  assert.equal(out, "### Добавлено\n- Добавлена установка. Это удобно.\n\n### Исправлено\n- Исправлена ошибка.\n\n### Улучшено\n- Улучшен список: шире.");
});

test("literal \\n and real multi-line text are kept as written", async () => {
  const { formatNotes } = await load();
  assert.equal(formatNotes("Первая строка\\n- пункт"), "Первая строка\n- пункт");
  assert.equal(formatNotes("a\r\nb"), "a\nb");
  assert.equal(formatNotes("   "), "");
});

test("text without known sections stays as paragraphs", async () => {
  const { formatNotes } = await load();
  assert.equal(formatNotes("Просто релиз. Без разделов."), "Просто релиз.\n\nБез разделов.");
});

test("a committed notes file wins over the input", async () => {
  const { readNotes } = await load();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "notes-"));
  fs.mkdirSync(path.join(root, ".github", "release-notes"), { recursive: true });
  fs.writeFileSync(path.join(root, ".github", "release-notes", "v1.2.3.md"), "### Добавлено\n- X\n");
  assert.equal(readNotes("1.2.3", "Исправлена Y.", root), "### Добавлено\n- X");
  assert.equal(readNotes("1.2.4", "Исправлена Y.", root), "### Исправлено\n- Исправлена Y.");
});

test("release workflow builds the body through the notes script", () => {
  const yml = fs.readFileSync(path.join(__dirname, "../../.github/workflows/release.yml"), "utf8");
  assert.match(yml, /node scripts\/release-notes\.mjs "\$VERSION"/);
  assert.match(yml, /sparse-checkout:[\s\S]*scripts\/release-notes\.mjs/);
});
