"use strict";

/**
 * tests/skills/search.test.cjs — the shared skill search engine.
 * Run: node tests/skills/search.test.cjs
 */

const assert = require("node:assert/strict");
const test = require("node:test");

const { searchDocs, skillDoc, stem, editDistance } = require("../../electron/skills/search.cjs");

const docs = [
  ["react-testing", "React Testing", "Write unit tests for React components with Testing Library"],
  ["pptx", "PowerPoint", "Create and edit presentation slide decks"],
  ["webapp-testing", "Web app testing", "Playwright browser e2e testing of local web apps"],
  ["frontend-design", "Frontend design", "Distinctive UI design, CSS, colors, typography, buttons"],
  ["security-audit", "Security audit", "Find vulnerabilities in code"],
  ["docx", "Word documents", "Create docx files"],
].map(([slug, name, description]) => skillDoc({ slug, name, description }));

const ids = (query) => searchDocs(docs, query).map((hit) => hit.id);

test("exact words rank the right skill first", () => {
  assert.equal(ids("playwright e2e")[0], "webapp-testing");
  assert.equal(ids("word")[0], "docx");
});

test("prefix of a word still finds the skill (typing in the @ picker)", () => {
  assert.equal(ids("reac")[0], "react-testing");
  assert.equal(ids("secur")[0], "security-audit");
});

test("typos are tolerated", () => {
  assert.equal(ids("secruity")[0], "security-audit");
  assert.equal(ids("presentaton")[0], "pptx");
});

test("russian requests reach english skills", () => {
  assert.equal(ids("тесты для реакт компонентов")[0], "react-testing");
  assert.equal(ids("презентация")[0], "pptx");
  assert.equal(ids("дизайн кнопки")[0], "frontend-design");
  assert.equal(ids("безопасность")[0], "security-audit");
});

test("a skill covering every query word beats a partial match", () => {
  assert.equal(ids("react unit tests")[0], "react-testing");
});

test("non-matching skills are not returned and empty queries return nothing", () => {
  assert.deepEqual(ids("kubernetes helm"), []);
  assert.deepEqual(ids("   "), []);
});

test("tags and body text are searchable", () => {
  const extra = [
    ...docs,
    skillDoc({ slug: "alpha", name: "Alpha", description: "Misc", frontmatter: { tags: ["kubernetes"] } }),
    skillDoc({ slug: "beta", name: "Beta", description: "Misc" }, "## Helm charts\nRelease with helm upgrade."),
  ];
  assert.equal(searchDocs(extra, "kubernetes")[0].id, "alpha");
  assert.equal(searchDocs(extra, "helm")[0].id, "beta");
});

test("300 skills: the right one is first", () => {
  const big = [];
  for (let i = 0; i < 300; i += 1) {
    big.push(skillDoc({ slug: `skill-${i}`, name: `Skill ${i}`, description: `Generic helper number ${i} for workflows` }));
  }
  big.push(skillDoc({ slug: "stripe-billing", name: "Stripe billing", description: "Subscriptions, invoices and webhooks with Stripe" }));
  assert.equal(searchDocs(big, "stripe invoice webhook")[0].id, "stripe-billing");
  assert.equal(searchDocs(big, "strpe")[0].id, "stripe-billing");
});

test("helpers", () => {
  assert.equal(stem("testing"), "test");
  assert.equal(stem("тестов"), "тест");
  assert.equal(editDistance("secruity", "security", 2), 1);
  assert.equal(editDistance("abc", "xyz", 1), 2);
});
