/**
 * Preview-lease unit tests (spec M7 / A29 / A45).
 *
 * `skills:previewLock` is an advisory 120 s lease per slug:
 *   • `open` takes or refreshes it for the calling renderer (`event.sender.id`);
 *   • `close` releases only the owner's lease — anyone else gets
 *     `CONFLICT details.reason='preview-owner'`;
 *   • `skills:remove` refuses with `CONFLICT details.reason='preview-open'`
 *     while any lease is alive, so the UI closes and retries exactly once;
 *   • an expired lease blocks nothing (it is dropped on the next read).
 */

const assert = require("assert");

const h = require("./harness.cjs");

const { index } = h.loadSkills();

const pass = { count: 0 };

function ok(name) {
  pass.count += 1;
  console.log(`  ok ${pass.count} - ${name}`);
}

const SLUG = "leased-skill";
const OTHER = "other-skill";

/** A tmp profile with two installed skills and index records for both. */
function makeProfile() {
  const ud = h.tmpUserData();
  h.writeSkill(ud, SLUG);
  h.writeSkill(ud, OTHER);
  h.writeIndex(ud, { [SLUG]: h.indexEntry(), [OTHER]: h.indexEntry() });
  return ud;
}

(async () => {
  // 1. open → owner's lease of 120 s, close → released
  {
    const ud = makeProfile();
    const service = h.openService(ud);
    // Frozen clock: `expiresAt` must be exactly now + 120 000, not "about that".
    const realNow = Date.now;
    // Frozen at the real "now" (not a fixed past stamp): the lease must stay
    // live for the calls below, which run on the real clock again.
    const first = Date.now();
    let opened;
    let refreshed;
    try {
      Date.now = () => first;
      opened = await h.call("skills:previewLock", h.event(1), { action: "open", slug: SLUG });
      Date.now = () => first + 1_000;
      refreshed = await h.call("skills:previewLock", h.event(1), { action: "open", slug: SLUG });
    } finally {
      Date.now = realNow;
    }

    assert.strictEqual(index.PREVIEW_LEASE_MS, 120 * 1000, "M7: the lease lives 120 s");
    assert.strictEqual(opened.ok, true, JSON.stringify(opened));
    assert.strictEqual(opened.data.slug, SLUG);
    assert.strictEqual(opened.data.owner, "1", "the lease belongs to the calling renderer");
    assert.strictEqual(
      opened.data.expiresAt,
      first + index.PREVIEW_LEASE_MS,
      "expiresAt = now + 120 s"
    );
    assert.strictEqual(service.previewLeases.get(SLUG).owner, "1", "one live lease in the map");

    // Re-opening refreshes the same lease for the same owner.
    assert.strictEqual(refreshed.ok, true);
    assert.strictEqual(refreshed.data.owner, "1");
    assert.strictEqual(
      refreshed.data.expiresAt,
      first + 1_000 + index.PREVIEW_LEASE_MS,
      "open refreshes expiresAt"
    );
    assert.strictEqual(service.previewLeases.size, 1, "refreshing does not stack leases");

    const closed = await h.call("skills:previewLock", h.event(1), { action: "close", slug: SLUG });
    assert.strictEqual(closed.ok, true, JSON.stringify(closed));
    assert.strictEqual(closed.data.released, true);
    assert.strictEqual(closed.data.expiresAt, 0);
    assert.strictEqual(service.previewLeases.has(SLUG), false, "the lease is gone");

    const closedAgain = await h.call("skills:previewLock", h.event(1), { action: "close", slug: SLUG });
    assert.strictEqual(closedAgain.ok, true);
    assert.strictEqual(closedAgain.data.released, false, "closing a non-existent lease is a no-op");

    service.dispose();
    ok("previewLock open/close by its owner, 120 s lease, idempotent close");
  }

  // 2. a foreign close → CONFLICT preview-owner, the lease survives
  {
    const ud = makeProfile();
    const service = h.openService(ud);

    const opened = await h.call("skills:previewLock", h.event(1), { action: "open", slug: SLUG });
    assert.strictEqual(opened.ok, true);

    const foreign = await h.call("skills:previewLock", h.event(2), { action: "close", slug: SLUG });
    assert.strictEqual(foreign.ok, false, "another window cannot release the lease");
    assert.strictEqual(foreign.error.code, "CONFLICT");
    assert.strictEqual(foreign.error.details.reason, "preview-owner");
    assert.strictEqual(foreign.error.details.owner, "1", "the real owner travels in details");
    assert.strictEqual(foreign.error.details.field, "slug");
    assert.strictEqual(foreign.error.details.value, SLUG);
    assert.strictEqual(service.previewLeases.has(SLUG), true, "the owner's lease is untouched");

    const own = await h.call("skills:previewLock", h.event(1), { action: "close", slug: SLUG });
    assert.strictEqual(own.ok, true);
    assert.strictEqual(own.data.released, true);

    service.dispose();
    ok("foreign close → CONFLICT reason='preview-owner', owner's lease kept");
  }

  // 3. remove while the lease is alive → CONFLICT preview-open; after close it works
  {
    const ud = makeProfile();
    const service = h.openService(ud);

    await h.call("skills:previewLock", h.event(1), { action: "open", slug: SLUG });

    const blocked = await h.call("skills:remove", h.event(2), { slug: SLUG });
    assert.strictEqual(blocked.ok, false, "A29: delete is refused while the preview is open");
    assert.strictEqual(blocked.error.code, "CONFLICT");
    assert.strictEqual(blocked.error.details.reason, "preview-open");
    assert.strictEqual(blocked.error.details.step, "lease");
    assert.strictEqual(blocked.error.details.owner, "1");
    assert.strictEqual(blocked.error.details.own, false, "a different window asks");
    assert.ok(h.exists(h.skillDir(ud, SLUG)), "step 0 refuses before anything moves");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)).sort(), [OTHER, SLUG].sort(), "index intact");

    // The owning window is not exempt either — it must close first.
    const ownAttempt = await h.call("skills:remove", h.event(1), { slug: SLUG });
    assert.strictEqual(ownAttempt.ok, false);
    assert.strictEqual(ownAttempt.error.details.reason, "preview-open");
    assert.strictEqual(ownAttempt.error.details.own, true);

    const closed = await h.call("skills:previewLock", h.event(1), { action: "close", slug: SLUG });
    assert.strictEqual(closed.ok, true);
    assert.strictEqual(closed.data.released, true);

    // Exactly one retry after close (A29) succeeds, and the lease is dropped.
    const retried = await h.call("skills:remove", h.event(1), { slug: SLUG });
    assert.strictEqual(retried.ok, true, JSON.stringify(retried));
    assert.strictEqual(retried.removed, true);
    assert.ok(!h.exists(h.skillDir(ud, SLUG)), "the skill is gone");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)), [OTHER], "the record is gone");
    assert.strictEqual(service.previewLeases.has(SLUG), false, "remove drops the lease entry");

    service.dispose();
    ok("remove with a live lease → CONFLICT reason='preview-open', retry after close succeeds");
  }

  // 4. an expired lease blocks nothing (fake clock, A45)
  {
    const ud = makeProfile();
    const service = h.openService(ud);

    await h.call("skills:previewLock", h.event(1), { action: "open", slug: SLUG });
    assert.strictEqual(service.previewLeases.has(SLUG), true);

    const removed = await h.withFakeNow(120 * 1000 + 1, () =>
      h.call("skills:remove", h.event(2), { slug: SLUG })
    );
    assert.strictEqual(removed.ok, true, "an expired lease does not block the delete");
    assert.strictEqual(removed.removed, true);

    service.dispose();
    ok("an expired (120 s + 1) lease does not block remove");
  }

  // 4b. close on an expired lease reports released:false and drops it
  {
    const ud = makeProfile();
    const service = h.openService(ud);

    await h.call("skills:previewLock", h.event(1), { action: "open", slug: SLUG });
    const stale = await h.withFakeNow(120 * 1000 + 1, () =>
      h.call("skills:previewLock", h.event(1), { action: "close", slug: SLUG })
    );
    assert.strictEqual(stale.ok, true);
    assert.strictEqual(stale.data.released, false, "an expired lease is not a live lease");
    assert.strictEqual(service.previewLeases.has(SLUG), false, "the stale entry is dropped");

    service.dispose();
    ok("close on an expired lease → released:false, entry dropped");
  }

  // 5. the lease is per slug: another skill is not affected
  {
    const ud = makeProfile();
    const service = h.openService(ud);

    await h.call("skills:previewLock", h.event(1), { action: "open", slug: OTHER });
    const removed = await h.call("skills:remove", h.event(1), { slug: SLUG });
    assert.strictEqual(removed.ok, true, "a lease on another slug does not block this one");
    assert.strictEqual(service.previewLeases.has(OTHER), true, "the other lease is untouched");
    assert.ok(h.exists(h.skillDir(ud, OTHER)), "the leased skill is still on disk");

    await h.call("skills:previewLock", h.event(1), { action: "close", slug: OTHER });
    service.dispose();
    ok("leases are per slug — a lease on another skill does not block remove");
  }

  // 6. a missing/invalid slug is INVALID_SLUG, not a crash
  {
    const ud = makeProfile();
    const service = h.openService(ud);

    const empty = await h.call("skills:previewLock", h.event(1), { action: "open" });
    assert.strictEqual(empty.ok, false);
    assert.strictEqual(empty.error.code, "INVALID_SLUG");

    const invalid = await h.call("skills:previewLock", h.event(1), { action: "open", slug: "Bad Slug!" });
    assert.strictEqual(invalid.ok, false);
    assert.strictEqual(invalid.error.code, "INVALID_SLUG");
    assert.strictEqual(service.previewLeases.size, 0, "nothing was stored");

    service.dispose();
    ok("previewLock guards: missing / invalid slug → INVALID_SLUG");
  }

  console.log(`\nskills/lease: ${pass.count} tests passed`);
})().catch((error) => {
  console.error("\nskills/lease test failed:", error);
  process.exit(1);
});
