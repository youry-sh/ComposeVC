/**
 * Transactional delete unit tests (spec M11, A9).
 *
 * The real `electron/skills/index.cjs` handler is driven through a stubbed
 * ipcMain (see ./harness.cjs); `skillsStore` and the filesystem are the real
 * implementations working on a `fs.mkdtemp` "userData" folder.
 * Step 0 (the preview lease) is covered by `lease.test.cjs`.
 *
 * Covered:
 *   • happy path order — folder → index → prompt cache → trash, and the trash
 *     folder is gone afterwards;
 *   • a failure on steps 1–3 rolls everything back (folder back in skills/,
 *     index record restored) and answers IO_ERROR with `details.step`;
 *   • a failure on the last step is logged and does NOT undo the deletion.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./harness.cjs");

const { store } = h.loadSkills();

const pass = { count: 0 };

function ok(name) {
  pass.count += 1;
  console.log(`  ok ${pass.count} - ${name}`);
}

const SLUG = "skill-x";
const KEPT = "keep-me";

/** A tmp profile with one installed skill and an index. */
function makeProfile() {
  const ud = h.tmpUserData();
  h.writeSkill(ud, SLUG, { body: "# Skill x\n\nDoes one thing.\n" });
  h.writeSkill(ud, KEPT);
  h.writeIndex(ud, {
    [SLUG]: h.indexEntry({ enabled: true, contentHash: "b".repeat(64), installKind: "git" }),
    [KEPT]: h.indexEntry({ enabled: false }),
  });
  return ud;
}

function trashOf(ud) {
  return h.listNames(h.trashRoot(ud));
}

/**
 * Instrument the observable steps of M11 and return the trace + undo.
 * Renames are tagged by direction: into skills-trash = step 1, back out = rollback.
 */
function traceTransaction() {
  const order = [];
  const undo = [];
  const trashMarker = `${path.sep}skills-trash${path.sep}`;
  undo.push(
    h.patch(fs.promises, "rename", (original) => async (from, to) => {
      if (String(to).includes(trashMarker)) order.push("move-to-trash");
      if (String(from).includes(trashMarker)) order.push("rename-back");
      return original(from, to);
    })
  );
  undo.push(
    h.patch(store, "writeMeta", (original) => (...args) => {
      order.push("index");
      return original(...args);
    })
  );
  undo.push(
    h.patch(fs.promises, "rm", (original) => async (target, options) => {
      if (String(target).includes(trashMarker)) order.push("trash");
      return original(target, options);
    })
  );
  h.contextFake.reset();
  h.contextFake.hook = () => order.push("cache");
  const restore = () => {
    while (undo.length) undo.pop()();
    // Keep `calls` for the assertions that follow; only detach the per-test hooks.
    h.contextFake.hook = null;
    h.contextFake.failure = null;
  };
  return { order, restore };
}

(async () => {
  // 1. happy path: all four steps run in order and the folder is gone
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    const { order, restore } = traceTransaction();
    let result;
    try {
      result = await h.call("skills:remove", h.event(1), { slug: SLUG });
    } finally {
      restore();
    }

    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(result.slug, SLUG);
    assert.strictEqual(result.removed, true);
    assert.deepStrictEqual(result.usedBy, [], "no agents to unbind");

    assert.deepStrictEqual(
      order,
      ["move-to-trash", "index", "cache", "trash"],
      "M11: folder → index → prompt cache → trash"
    );
    assert.ok(!h.exists(h.skillDir(ud, SLUG)), "step 1: the folder left skills/");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)), [KEPT], "step 2: record removed");
    assert.strictEqual(h.contextFake.calls, 1, "step 3: the prompt cache was invalidated once");
    assert.deepStrictEqual(trashOf(ud), [], "step 4: the trash folder is deleted");
    assert.ok(h.exists(h.skillDir(ud, KEPT)), "an unrelated skill is untouched");
    assert.strictEqual(h.readIndexEntries(ud)[KEPT].enabled, false, "unrelated record unchanged");

    service.dispose();
    ok("delete transaction: order folder → index → cache → trash, trash cleaned");
  }

  // 2. step 1 fails (rename into skills-trash) → nothing changed, IO_ERROR step=move
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    const indexHashBefore = h.hashFile(h.indexFile(ud));
    const undo = h.patch(fs.promises, "rename", () => async () => {
      const error = new Error("simulated rename failure");
      error.code = "EACCES";
      throw error;
    });
    let result;
    try {
      result = await h.call("skills:remove", h.event(1), { slug: SLUG });
    } finally {
      undo();
    }

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error.code, "IO_ERROR");
    assert.strictEqual(result.error.details.step, "move");
    assert.strictEqual(result.error.details.reason, "EACCES");
    assert.ok(h.exists(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE)), "the folder never moved");
    assert.strictEqual(h.hashFile(h.indexFile(ud)), indexHashBefore, "the index was never written");

    service.dispose();
    ok("step 1 failure → IO_ERROR step=move, folder/index untouched");
  }

  // 3. step 2 fails (index write) → the folder is restored
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    const entriesBefore = h.readIndexEntries(ud);
    const { order, restore } = traceTransaction();
    const undoWrite = h.patch(store, "writeMeta", () => () => {
      const error = new Error("simulated index write failure");
      error.code = "EACCES";
      throw error;
    });
    let result;
    try {
      result = await h.call("skills:remove", h.event(1), { slug: SLUG });
    } finally {
      undoWrite();
      restore();
    }

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error.code, "IO_ERROR");
    assert.strictEqual(result.error.details.step, "index");
    assert.strictEqual(result.error.details.reason, "index-write-failed");
    assert.strictEqual(result.error.details.rolledBack, true);
    assert.ok(order.includes("rename-back"), `rollback rename expected: ${order.join(",")}`);
    assert.ok(h.exists(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE)), "the folder came back");
    assert.deepStrictEqual(trashOf(ud), [], "the trash folder is empty again");
    assert.deepStrictEqual(h.readIndexEntries(ud), entriesBefore, "the record was restored");

    service.dispose();
    ok("step 2 failure → folder + record restored, IO_ERROR step=index");
  }

  // 4. step 3 fails (prompt cache) → everything is rolled back
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    const entriesBefore = h.readIndexEntries(ud);
    const { order, restore } = traceTransaction();
    h.contextFake.failure = new Error("simulated cache invalidation failure");
    let result;
    try {
      result = await h.call("skills:remove", h.event(1), { slug: SLUG });
    } finally {
      restore();
    }

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error.code, "IO_ERROR");
    assert.strictEqual(result.error.details.step, "invalidate-cache");
    assert.strictEqual(result.error.details.reason, "cache-invalidate-failed");
    assert.strictEqual(result.error.details.rolledBack, true);
    assert.ok(order.includes("rename-back"), `rollback rename expected: ${order.join(",")}`);
    assert.ok(h.exists(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE)), "the folder came back");
    assert.deepStrictEqual(h.readIndexEntries(ud), entriesBefore, "the record was restored");
    assert.deepStrictEqual(trashOf(ud), [], "the trash folder is empty again");

    service.dispose();
    ok("step 3 failure → full rollback (folder, record), IO_ERROR step=invalidate-cache");
  }

  // 5. step 4 fails (trash cleanup) → logged only, the delete stays successful
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    const errors = [];
    const realError = console.error;
    const undoRm = h.patch(fs.promises, "rm", (original) => async (target, options) => {
      if (String(target).includes(`${path.sep}skills-trash`)) {
        const error = new Error("simulated trash cleanup failure");
        error.code = "EACCES";
        throw error;
      }
      return original(target, options);
    });
    let result;
    try {
      console.error = (...args) => errors.push(args.map(String).join(" "));
      result = await h.call("skills:remove", h.event(1), { slug: SLUG });
    } finally {
      console.error = realError;
      undoRm();
    }

    assert.strictEqual(result.ok, true, "A9: a trash failure must not fail the delete");
    assert.strictEqual(result.removed, true);
    assert.ok(!h.exists(h.skillDir(ud, SLUG)), "the skill is gone from skills/");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)), [KEPT], "the record is gone");
    assert.strictEqual(trashOf(ud).length, 1, "the trash folder survived the failed cleanup");
    assert.ok(
      errors.some((line) => line.includes("skills-trash")),
      `A9: the failure is logged (${errors.join(" | ")})`
    );

    service.dispose();
    ok("step 5 failure → logged only, deletion stays successful");
  }

  // 6. NOT_FOUND / INVALID_SLUG guards before any mutation
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    const indexHashBefore = h.hashFile(h.indexFile(ud));

    const missing = await h.call("skills:remove", h.event(1), { slug: "ghost-skill" });
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.error.code, "NOT_FOUND");

    const invalid = await h.call("skills:remove", h.event(1), { slug: "Bad Slug!" });
    assert.strictEqual(invalid.ok, false);
    assert.strictEqual(invalid.error.code, "INVALID_SLUG");

    assert.strictEqual(h.hashFile(h.indexFile(ud)), indexHashBefore, "the index was never written");
    assert.ok(h.exists(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE)), "the skill is untouched");

    service.dispose();
    ok("skills:remove guards: NOT_FOUND / INVALID_SLUG, index untouched");
  }

  console.log(`\nskills/delete: ${pass.count} tests passed`);
})().catch((error) => {
  console.error("\nskills/delete test failed:", error);
  process.exit(1);
});
