// Main and subagent system prompts: English-only, fixed block order, size budget,
// and no promises about features that no longer exist.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildSystemPrompt } = require("../../electron/agent/context.cjs");
const { assembleSubagentPrompt } = require("../../electron/agent/prompts/assembler.cjs");
const { THINKING_MAX_PROMPT } = require("../../electron/agent/thinkingMaxPrompt.cjs");

const CYRILLIC = /[А-Яа-яЁё]/;
const MAIN_BLOCKS = [
  "# ROLE",
  "# OPERATING PRINCIPLES",
  "# HOW YOU WORK",
  "# WHEN THINGS FAIL",
  "# ENGINEERING STANDARD",
  "# MEMORY",
  "# SUBAGENTS",
  "# FINAL REPORT",
];

async function withUserData(fn) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "cvc-prompt-"));
  try {
    return await fn(dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

test("main prompt has every block, in order, English only", async () => {
  await withUserData(async (userDataPath) => {
    const prompt = await buildSystemPrompt({ rootPath: null, projectName: "t", userDataPath });
    let last = -1;
    for (const block of MAIN_BLOCKS) {
      const at = prompt.indexOf(block);
      assert.ok(at > last, `${block} missing or out of order`);
      last = at;
    }
    assert.doesNotMatch(prompt, CYRILLIC);
    assert.match(prompt, /No project folder is currently open\./);
    assert.ok(prompt.length < 60000, `system prompt grew to ${prompt.length} chars (budget 60000)`);
    assert.match(prompt, /OPERATING MANUAL/);
    assert.match(prompt, /# ENVIRONMENT/);
    assert.match(prompt, /real shell on this machine/);
  });
});

test("project context lines are English", async () => {
  await withUserData(async (userDataPath) => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "cvc-project-"));
    await fs.promises.writeFile(path.join(root, "index.js"), "console.log(1);\n");
    const prompt = await buildSystemPrompt({ rootPath: root, projectName: "ComposeVC", userDataPath });
    assert.match(prompt, /Open project: ComposeVC \(/);
    assert.doesNotMatch(prompt, CYRILLIC);
    await fs.promises.rm(root, { recursive: true, force: true });
  });
});

test("subagent prompts are English only", () => {
  for (const mode of ["explore", "plan", "general"]) {
    const prompt = assembleSubagentPrompt({ mode, rootPath: null, projectName: null });
    assert.ok(prompt.length > 200, `${mode} prompt is empty`);
    assert.doesNotMatch(prompt, CYRILLIC, `${mode} prompt has Cyrillic`);
  }
});

test("removed features are never promised", async () => {
  await withUserData(async (userDataPath) => {
    const prompt = await buildSystemPrompt({ rootPath: null, projectName: "t", userDataPath });
    const removed = /LAB-IN|FoRtani|`knowledge`|knowledge tool|shared memory/i;
    assert.doesNotMatch(prompt, removed);
    assert.doesNotMatch(THINKING_MAX_PROMPT, removed);
    assert.match(THINKING_MAX_PROMPT, /COHERENT EDIT PASSES/);
  });
});
