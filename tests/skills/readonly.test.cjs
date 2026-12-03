/**
 * Read-only index unit tests (spec M5 / M6, A7, A42).
 *
 * A `skills.json` with a version this build does not know (here 99) opens the
 * store read-only: every mutating channel — `skills:remove`, `skills:addToIndex`,
 * `skills:removeRecord`, `skills:toggle` and `skills:installCommit` — refuses
 * with `READ_ONLY details.reason='unknown-version'`, `skills:list` reports an
 * empty reconcile report, and the index file is not rewritten (hash before/after).
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./harness.cjs");

const { installer } = h.loadSkills();

const pass = { count: 0 };

function ok(name) {
  pass.count += 1;
  console.log(`  ok ${pass.count} - ${name}`);
}

const SLUG = "skill-x";
const KEPT = "keep-me";
const READ_ONLY_REASON = "unknown-version";

/** A tmp profile whose index carries an unknown version (99) and one record. */
function makeReadOnlyProfile() {
  const ud = h.tmpUserData();
  h.writeSkill(ud, SLUG);
  h.writeSkill(ud, KEPT);
  h.writeRawIndex(ud, { version: 99, entries: { [KEPT]: h.indexEntry({ enabled: false }) } });
  return { ud, indexHash: h.hashFile(h.indexFile(ud)) };
}

/** The index must still be byte-identical and free of repair artefacts. */
function assertIndexUntouched({ ud, indexHash }) {
  assert.strictEqual(h.hashFile(h.indexFile(ud)), indexHash, "A42: the index file is unchanged");
  const names = h.listNames(h.skillsDir(ud));
  assert.ok(
    !names.some((name) => name.startsWith("skills.json.")),
    `no .bak-v1 / .corrupt / .tmp files: ${names.join(", ")}`
  );
}

/** A folder that can be imported and then (attempted to be) committed. */
function makeImportFolder(slug) {
  const dir = h.tmpDir("skills-ro-import-");
  fs.writeFileSync(path.join(dir, h.SKILL_FILE), h.skillMarkdown({ name: slug }), "utf8");
  return dir;
}

(async () => {
  // 1. skills:list reports read-only + an empty reconcile report, file untouched
  {
    const profile = makeReadOnlyProfile();
    const service = h.openService(profile.ud);

    const listed = await h.call("skills:list", h.event(1));
    assert.strictEqual(listed.ok, true, JSON.stringify(listed));
    assert.strictEqual(listed.readOnly, true, "A7: read-only is reported, not hidden");
    assert.strictEqual(listed.readOnlyReason, READ_ONLY_REASON);
    assert.deepStrictEqual(
      listed.reconcile,
      { missing: [], hidden: [], changed: [] },
      "A42: no reconcile pass runs under READ_ONLY"
    );
    assert.deepStrictEqual(Object.keys(listed.entries), [KEPT], "the records are still readable");
    assert.strictEqual(listed.entries[KEPT].enabled, false);

    assertIndexUntouched(profile);
    service.dispose();
    ok("skills:list under READ_ONLY → reason='unknown-version', empty reconcile, file intact");
  }

  // 2. skills:remove refuses with READ_ONLY and moves nothing
  {
    const profile = makeReadOnlyProfile();
    const service = h.openService(profile.ud);

    const removed = await h.call("skills:remove", h.event(1), { slug: SLUG });
    assert.strictEqual(removed.ok, false);
    assert.strictEqual(removed.error.code, "READ_ONLY");
    assert.strictEqual(removed.error.details.reason, READ_ONLY_REASON);
    assert.strictEqual(removed.error.details.field, "skills.json");
    assert.ok(h.exists(path.join(h.skillDir(profile.ud, SLUG), h.SKILL_FILE)), "the folder stays");
    assert.ok(!h.exists(h.trashRoot(profile.ud)), "nothing was moved to the trash");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(profile.ud)), [KEPT], "records unchanged");

    assertIndexUntouched(profile);
    service.dispose();
    ok("skills:remove under READ_ONLY → READ_ONLY, folder and index intact");
  }

  // 3. skills:addToIndex refuses with READ_ONLY
  {
    const profile = makeReadOnlyProfile();
    const service = h.openService(profile.ud);

    const added = await h.call("skills:addToIndex", h.event(1), { slug: SLUG });
    assert.strictEqual(added.ok, false);
    assert.strictEqual(added.error.code, "READ_ONLY");
    assert.strictEqual(added.error.details.reason, READ_ONLY_REASON);

    assert.deepStrictEqual(Object.keys(h.readIndexEntries(profile.ud)), [KEPT], "no record was added");
    assertIndexUntouched(profile);
    service.dispose();
    ok("skills:addToIndex under READ_ONLY → READ_ONLY, no record written");
  }

  // 4. skills:removeRecord refuses with READ_ONLY
  {
    const profile = makeReadOnlyProfile();
    const service = h.openService(profile.ud);

    const dropped = await h.call("skills:removeRecord", h.event(1), { slug: KEPT });
    assert.strictEqual(dropped.ok, false);
    assert.strictEqual(dropped.error.code, "READ_ONLY");
    assert.strictEqual(dropped.error.details.reason, READ_ONLY_REASON);

    assert.deepStrictEqual(Object.keys(h.readIndexEntries(profile.ud)), [KEPT], "the record stays");
    assertIndexUntouched(profile);
    service.dispose();
    ok("skills:removeRecord under READ_ONLY → READ_ONLY, record kept");
  }

  // 5. skills:toggle refuses with READ_ONLY (flat reply, typed details)
  {
    const profile = makeReadOnlyProfile();
    const service = h.openService(profile.ud);

    const toggled = await h.call("skills:toggle", h.event(1), { slug: KEPT, enabled: true });
    assert.strictEqual(toggled.ok, false);
    assert.strictEqual(toggled.code, "READ_ONLY", "the flat `code` stays for the old reader");
    assert.strictEqual(toggled.details.reason, READ_ONLY_REASON);
    assert.strictEqual(toggled.details.field, "skills.json");

    assert.strictEqual(h.readIndexEntries(profile.ud)[KEPT].enabled, false, "enabled was not flipped");
    assertIndexUntouched(profile);
    service.dispose();
    ok("skills:toggle under READ_ONLY → READ_ONLY, enabled unchanged");
  }

  // 6. skills:installCommit refuses with READ_ONLY before the folder moves
  {
    const profile = makeReadOnlyProfile();
    const service = h.openService(profile.ud);
    const imported = await installer.importFolder({
      userDataPath: profile.ud,
      folderPath: makeImportFolder("fresh-skill"),
      jobId: "job-ro-commit",
    });
    assert.strictEqual(imported.ok, true, JSON.stringify(imported));
    assert.strictEqual(imported.data.candidate.slug, "fresh-skill");
    const quarantined = path.join(h.quarantineJobDir(profile.ud, "job-ro-commit"), "fresh-skill");

    const committed = await h.call("skills:installCommit", h.event(1), {
      jobId: "job-ro-commit",
      enable: true,
    });
    assert.strictEqual(committed.ok, false);
    assert.strictEqual(committed.error.code, "READ_ONLY");
    assert.strictEqual(committed.error.details.reason, READ_ONLY_REASON);
    assert.strictEqual(committed.error.details.field, "skills.json");
    assert.ok(
      !h.exists(h.skillDir(profile.ud, "fresh-skill")),
      "A42: the folder is not moved into skills/ under READ_ONLY"
    );
    assert.ok(h.exists(path.join(quarantined, h.SKILL_FILE)), "the quarantine copy stays");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(profile.ud)), [KEPT], "no record was added");

    assertIndexUntouched(profile);

    // The job was not consumed: it can be cancelled normally afterwards.
    const cancelled = await installer.cancel("job-ro-commit");
    assert.strictEqual(cancelled.ok, true, JSON.stringify(cancelled));
    service.dispose();
    ok("skills:installCommit under READ_ONLY → READ_ONLY, folder stays in the quarantine");
  }

  // 7. A v2 index is writable — the refusal is about the version, not about files
  {
    const ud = h.tmpUserData();
    h.writeSkill(ud, SLUG);
    h.writeIndex(ud, {});
    const service = h.openService(ud);
    const listed = await h.call("skills:list", h.event(1));
    assert.strictEqual(listed.readOnly, false, "a v2 index stays writable");
    assert.strictEqual(listed.readOnlyReason, undefined);
    assert.deepStrictEqual(listed.reconcile.hidden, [SLUG], "a folder without a record is 'hidden'");

    const added = await h.call("skills:addToIndex", h.event(1), { slug: SLUG });
    assert.strictEqual(added.ok, true, JSON.stringify(added));
    service.dispose();
    ok("a v2 index is writable: readOnly=false and addToIndex succeeds");
  }

  console.log(`\nskills/readonly: ${pass.count} tests passed`);
})().catch((error) => {
  console.error("\nskills/readonly test failed:", error);
  process.exit(1);
});
