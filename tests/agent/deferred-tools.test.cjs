"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const {
  LOAD_TOOLS,
  CORE_TOOLS,
  createDeferredTools,
  loadToolsOutcome,
  summarize,
} = require(path.join(__dirname, "../../electron/agent/loop/deferredTools.cjs"));
const { getToolSchemas } = require(path.join(__dirname, "../../electron/tools/registry.cjs"));

const tool = (name, description = `${name} does things. More text.`) => ({ name, description, inputSchema: { type: "object" } });
const names = (list) => list.map((t) => t.name);

test("only core tools and load_tools are sent at start", () => {
  const d = createDeferredTools();
  d.setAll([tool("read_file"), tool("bash"), tool("shodan"), tool("runner")]);
  const sent = d.visible();
  assert.deepEqual(names(sent), ["read_file", "bash", LOAD_TOOLS]);
  const catalog = sent.find((t) => t.name === LOAD_TOOLS).description;
  assert.match(catalog, /- shodan: shodan does things\./);
  assert.match(catalog, /- runner: runner does things\./);
  assert.ok(!catalog.includes("More text"), "catalog keeps only the first sentence");
});

test("load_tools adds the schema from the next step and drops load_tools when nothing is left", () => {
  const d = createDeferredTools();
  d.setAll([tool("read_file"), tool("shodan")]);
  const out = loadToolsOutcome(d, { names: ["shodan", "nope"] });
  assert.equal(out.ok, true);
  assert.match(out.data, /Loaded: shodan/);
  assert.match(out.data, /Unknown: nope/);
  assert.deepEqual(names(d.visible()), ["read_file", "shodan"]);
  assert.equal(d.isDeferred("shodan"), false);
});

test("load_tools with only unknown or core names", () => {
  const d = createDeferredTools();
  d.setAll([tool("read_file"), tool("shodan")]);
  assert.equal(loadToolsOutcome(d, { names: ["zzz"] }).ok, false);
  assert.equal(loadToolsOutcome(d, {}).ok, false);
  const core = loadToolsOutcome(d, { names: ["read_file"] });
  assert.equal(core.ok, true);
  assert.match(core.data, /Already available: read_file/);
});

test("MCP tools are never deferred; think stays visible under Thinking-max", () => {
  const plain = createDeferredTools();
  plain.setAll([tool("mcp__srv__do"), tool("think")]);
  assert.deepEqual(names(plain.visible()), ["mcp__srv__do", LOAD_TOOLS]);
  const max = createDeferredTools({ thinkingMax: true });
  max.setAll([tool("mcp__srv__do"), tool("think")]);
  assert.deepEqual(names(max.visible()), ["mcp__srv__do", "think"]);
});

test("tools used earlier in the chat stay loaded", () => {
  const d = createDeferredTools({ history: [{ role: "assistant", toolCalls: [{ name: "runner" }, { name: LOAD_TOOLS }] }] });
  d.setAll([tool("read_file"), tool("runner"), tool("shodan")]);
  assert.deepEqual(names(d.visible()), ["read_file", "runner", LOAD_TOOLS]);
});

test("every core tool exists in the registry", () => {
  const registry = new Set(getToolSchemas({}).map((t) => t.name));
  for (const name of CORE_TOOLS) assert.ok(registry.has(name), `core tool ${name} is not registered`);
});

test("summarize trims long first lines", () => {
  const s = summarize(`${"word ".repeat(60)}\nsecond line`);
  assert.ok(s.length <= 110);
  assert.ok(s.endsWith("…"));
});
