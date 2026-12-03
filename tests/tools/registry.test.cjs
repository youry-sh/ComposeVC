// Agent tool registry: every tool has a usable schema, names are unique, the tool
// descriptions are English, and tools the prompts point the agent to are registered.
const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../../electron/tools/registry.cjs");
const { getToolDescription } = require("../../electron/agent/prompts/toolSpecs.cjs");

const CYRILLIC = /[А-Яа-яЁё]/;

test("tool names are unique and schemas are well formed", () => {
  const schemas = registry.getToolSchemas({ toolContext: {} });
  assert.ok(schemas.length >= 30, `only ${schemas.length} tools registered`);
  const names = schemas.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, "duplicate tool names");
  for (const s of schemas) {
    assert.match(s.name, /^[a-z][a-z0-9_]*$/, `bad tool name ${s.name}`);
    assert.equal(typeof s.description, "string");
    assert.ok(s.description.length > 10, `${s.name} has no description`);
    assert.ok(s.inputSchema && s.inputSchema.type === "object", `${s.name} has no object schema`);
  }
});

test("restore_backup is registered (edit/create results tell the agent to call it)", () => {
  const names = registry.getToolSchemas({ toolContext: {} }).map((s) => s.name);
  assert.ok(names.includes("restore_backup"));
});

test("tool descriptions are English only", () => {
  for (const s of registry.getToolSchemas({ toolContext: {} })) {
    assert.doesNotMatch(s.description, CYRILLIC, `${s.name} description has Cyrillic`);
  }
});

test("getToolDescription falls back for unknown tools", () => {
  assert.equal(getToolDescription("__nope__", "fallback"), "fallback");
});
