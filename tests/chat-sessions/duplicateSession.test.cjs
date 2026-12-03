/**
 * Regression tests for chat-session duplication in electron/agent/memory.cjs.
 *
 * Protects the duplicateSession contract:
 *   { ok: true, session } | { ok: false, code: "missing_id" | "invalid_id" | "not_found" | "write_failed" }
 * plus the legacy pasteSession return shape and the "Copy of ..." title guard.
 *
 * Run with:
 *   node tests/chat-sessions/duplicateSession.test.cjs
 *   (or) npm run test:chat-sessions
 *
 * Isolation: every case gets its own mkdtemp userData directory; nothing is written
 * to the real userData, no network, no wall-clock assertions.
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const memory = require("../../electron/agent/memory.cjs");

const SESSION_ID_RE = /^[a-f0-9-]{36}$/i;

// Synthetic agent nudge that must never reach a duplicated transcript.
const INTERNAL_NUDGE =
  "Continue exactly where you left off. Keep working autonomously until the task is fully complete, then give the final answer.";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEnv() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-dup-"));
  // tmp is the fake userData; appData lives next to it inside the same sandbox so
  // memory.cjs's legacy-history scan can never escape into the real machine state.
  fs.mkdirSync(path.join(tmp, "appData"), { recursive: true });
  const app = {
    getPath: (key) => (key === "userData" ? tmp : path.join(tmp, "appData")),
  };
  return {
    tmp,
    app,
    cleanup() {
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

// Mirrors the on-disk layout of memory.cjs (projectKey = sha1(rootPath)[0..16]),
// which is the public shape of the data directory we assert against.
function projectKey(rootPath) {
  return crypto.createHash("sha1").update(rootPath || "no-project").digest("hex").slice(0, 16);
}

function projectDir(env, rootPath) {
  return path.join(env.tmp, "lopster_history", projectKey(rootPath));
}

function sessionsDir(env, rootPath) {
  return path.join(projectDir(env, rootPath), "sessions");
}

function sessionFile(env, rootPath, sessionId) {
  return path.join(sessionsDir(env, rootPath), `${sessionId}.json`);
}

function activeFile(env, rootPath) {
  return path.join(projectDir(env, rootPath), "active.json");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/** Every file/dir path (relative) under root — used to prove "nothing was written". */
function listTree(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      out.push(path.relative(root, full));
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
  return out.sort();
}

function readActiveSessionId(env, rootPath) {
  try {
    return JSON.parse(fs.readFileSync(activeFile(env, rootPath), "utf8")).activeSessionId || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// a) happy path copy
// ---------------------------------------------------------------------------

test("duplicateSession clones the transcript, inherits oneShot and makes the copy active", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-main");
    const source = await memory.createSession(env.app, rootPath, { title: "Hello world" });
    const messages = [
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi! How can I help?" },
    ];
    await memory.saveSession(env.app, rootPath, source.sessionId, messages, { contextTokens: 42 });

    const sourceBefore = readJson(sessionFile(env, rootPath, source.sessionId));
    assert.deepEqual(sourceBefore.messages, messages, "fixture: source must be on disk");

    const result = await memory.duplicateSession(env.app, rootPath, source.sessionId);
    assert.equal(result.ok, true, `expected ok:true, got ${JSON.stringify(result)}`);
    assert.equal(typeof result.session, "object");

    const copy = result.session;
    assert.notEqual(copy.sessionId, source.sessionId, "copy must get a brand-new session id");
    assert.match(copy.sessionId, SESSION_ID_RE);
    assert.equal(copy.title, "Copy of Hello world");
    assert.deepEqual(copy.messages, messages, "copy must carry the whole transcript");
    assert.equal(copy.messages.length, messages.length);
    assert.equal(copy.oneShot, false);
    assert.ok(Number.isFinite(copy.createdAt), "createdAt must be a timestamp");
    assert.ok(Number.isFinite(copy.updatedAt), "updatedAt must be a timestamp");

    // Persisted copy (not just the in-memory payload).
    const copyOnDisk = readJson(sessionFile(env, rootPath, copy.sessionId));
    assert.equal(copyOnDisk.sessionId, copy.sessionId);
    assert.equal(copyOnDisk.title, "Copy of Hello world");
    assert.deepEqual(copyOnDisk.messages, messages);

    // Active pointer now follows the copy.
    assert.equal(readActiveSessionId(env, rootPath), copy.sessionId);

    // Source file is untouched (messages + title + id).
    const sourceAfter = readJson(sessionFile(env, rootPath, source.sessionId));
    assert.deepEqual(sourceAfter.messages, sourceBefore.messages);
    assert.equal(sourceAfter.sessionId, source.sessionId);
    assert.equal(sourceAfter.title, "Hello world");
  } finally {
    env.cleanup();
  }
});

test("duplicateSession inherits oneShot=true and extra session metadata", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-oneshot");
    const source = await memory.createSession(env.app, rootPath, { title: "One shot chat", oneShot: true });
    await memory.saveSession(
      env.app,
      rootPath,
      source.sessionId,
      [{ role: "user", content: "do it in one turn" }],
      { contextTokens: 123 }
    );

    const result = await memory.duplicateSession(env.app, rootPath, source.sessionId);
    assert.equal(result.ok, true);
    assert.equal(result.session.oneShot, true, "oneShot must be inherited by the copy");
    assert.equal(result.session.contextTokens, 123, "contextTokens must be carried over");
    assert.equal(readJson(sessionFile(env, rootPath, result.session.sessionId)).oneShot, true);
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// b) title guard
// ---------------------------------------------------------------------------

test("copy title never stacks 'Copy of' and keeps 'New chat' unchanged", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-titles");
    const nested = await memory.createSession(env.app, rootPath, { title: "Copy of Copy of Hello" });
    const nestedCopy = await memory.duplicateSession(env.app, rootPath, nested.sessionId);
    assert.equal(nestedCopy.ok, true);
    assert.equal(nestedCopy.session.title, "Copy of Hello");

    // A second duplication of an already-copied chat stays at one "Copy of".
    const again = await memory.duplicateSession(env.app, rootPath, nestedCopy.session.sessionId);
    assert.equal(again.ok, true);
    assert.equal(again.session.title, "Copy of Hello");

    const rootPath2 = path.join(env.tmp, "project-new-chat");
    const fresh = await memory.createSession(env.app, rootPath2, {});
    assert.equal(fresh.title, "New chat", "fixture: default title");
    const freshCopy = await memory.duplicateSession(env.app, rootPath2, fresh.sessionId);
    assert.equal(freshCopy.ok, true);
    assert.equal(freshCopy.session.title, "New chat", "an untitled chat must not become 'Copy of New chat'");
    assert.deepEqual(freshCopy.session.messages, [], "empty transcript must stay empty");
  } finally {
    env.cleanup();
  }
});

test("copy title is clamped to 120 chars and ends with an ellipsis", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-long-title");
    const longTitle = "L".repeat(200);
    const source = await memory.createSession(env.app, rootPath, { title: longTitle });
    assert.equal(source.title, longTitle, "fixture: long title is stored as-is");

    const result = await memory.duplicateSession(env.app, rootPath, source.sessionId);
    assert.equal(result.ok, true);
    const title = result.session.title;
    assert.ok(title.length <= 120, `copy title must be <= 120 chars, got ${title.length}`);
    assert.ok(title.startsWith("Copy of "), `copy title must keep the prefix, got "${title.slice(0, 20)}"`);
    assert.ok(title.endsWith("…"), "truncated copy title must end with an ellipsis");
    assert.equal(readJson(sessionFile(env, rootPath, result.session.sessionId)).title, title);
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// c) invalid / missing id
// ---------------------------------------------------------------------------

test("duplicateSession rejects path traversal and malformed ids with invalid_id, writing nothing", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-invalid");
    // Create one session so the sessions directory exists and can be compared.
    await memory.createSession(env.app, rootPath, { title: "Existing" });
    const before = listTree(env.tmp);
    const sessionsBefore = listDir(sessionsDir(env, rootPath));
    assert.equal(sessionsBefore.length, 1, "fixture: exactly one session on disk");

    const badIds = [
      "../../etc/passwd",
      "../../../home/user/.bashrc",
      "not-a-uuid",
      "0123456789abcdef0123456789abcde", // 31 chars — right alphabet, wrong length
      "0123456789abcdef0123456789abcdef/..",
    ];
    for (const badId of badIds) {
      const result = await memory.duplicateSession(env.app, rootPath, badId);
      assert.equal(result.ok, false, `"${badId}" must not duplicate`);
      assert.equal(result.code, "invalid_id", `"${badId}" must be invalid_id`);
      assert.equal(typeof result.error, "string");
      assert.ok(result.error.length > 0);
      assert.equal(result.session, undefined, "failures carry no session payload");
    }

    assert.deepEqual(listTree(env.tmp), before, "invalid ids must not create any file");
    assert.deepEqual(
      listDir(sessionsDir(env, rootPath)),
      sessionsBefore,
      "sessions directory must not grow"
    );
  } finally {
    env.cleanup();
  }
});

test("duplicateSession reports missing_id for empty, blank and null ids", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-missing");
    const before = listTree(env.tmp);

    for (const missingId of ["", "   ", null, undefined]) {
      const result = await memory.duplicateSession(env.app, rootPath, missingId);
      assert.equal(result.ok, false, `"${String(missingId)}" must not duplicate`);
      assert.equal(result.code, "missing_id", `"${String(missingId)}" must be missing_id`);
      assert.equal(typeof result.error, "string");
    }

    assert.deepEqual(listTree(env.tmp), before, "missing ids must not touch the disk");
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// d) unknown but well-formed id
// ---------------------------------------------------------------------------

test("duplicateSession reports not_found for a well-formed id that does not exist", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-not-found");
    await memory.createSession(env.app, rootPath, { title: "Existing" });
    const before = listDir(sessionsDir(env, rootPath));

    const unknownId = crypto.randomUUID();
    const result = await memory.duplicateSession(env.app, rootPath, unknownId);
    assert.equal(result.ok, false);
    assert.equal(result.code, "not_found");
    assert.equal(typeof result.error, "string");
    assert.deepEqual(listDir(sessionsDir(env, rootPath)), before, "no copy may be written");
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// e) cross-project duplication
// ---------------------------------------------------------------------------

test("duplicateSession writes the copy into the requested project bucket", async () => {
  const env = makeEnv();
  try {
    const rootA = path.join(env.tmp, "project-a");
    const rootB = path.join(env.tmp, "project-b");
    const messages = [
      { role: "user", content: "message from project A" },
      { role: "assistant", content: "answer from project A" },
    ];
    const source = await memory.createSession(env.app, rootA, { title: "Project A chat" });
    await memory.saveSession(env.app, rootA, source.sessionId, messages);

    const result = await memory.duplicateSession(env.app, rootB, source.sessionId);
    assert.equal(result.ok, true, "a session from another bucket must be copyable");
    const copyId = result.session.sessionId;

    assert.ok(fs.existsSync(sessionFile(env, rootB, copyId)), "copy must live in bucket B");
    assert.ok(!fs.existsSync(sessionFile(env, rootA, copyId)), "copy must not land in bucket A");
    assert.ok(fs.existsSync(sessionFile(env, rootA, source.sessionId)), "source must stay in bucket A");

    assert.deepEqual(readJson(sessionFile(env, rootB, copyId)).messages, messages);
    assert.equal(readJson(sessionFile(env, rootB, copyId)).title, "Copy of Project A chat");
    assert.equal(readActiveSessionId(env, rootB), copyId, "bucket B active pointer follows the copy");
    assert.equal(
      readActiveSessionId(env, rootA),
      source.sessionId,
      "bucket A active pointer must not change"
    );
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// f) throttled save must be flushed before copying
// ---------------------------------------------------------------------------

test("duplicateSession flushes a throttled in-flight save before copying", async () => {
  const env = makeEnv();
  let pendingWrite = null;
  try {
    const rootPath = path.join(env.tmp, "project-throttle");
    const source = await memory.createSession(env.app, rootPath, { title: "Throttled chat" });
    const firstMessages = [{ role: "user", content: "first message" }];
    // Baseline non-throttled save: records the throttle timestamp.
    await memory.saveSession(env.app, rootPath, source.sessionId, firstMessages);

    const latestMessages = [
      ...firstMessages,
      { role: "assistant", content: "old reply" },
      { role: "user", content: "latest message" },
    ];
    // Queued behind SAVE_THROTTLE_MS — the file still holds the baseline transcript.
    pendingWrite = memory.saveSession(env.app, rootPath, source.sessionId, latestMessages, {
      throttle: true,
    });

    const result = await memory.duplicateSession(env.app, rootPath, source.sessionId);
    await pendingWrite;
    pendingWrite = null;

    assert.equal(result.ok, true);
    assert.equal(
      result.session.messages.length,
      latestMessages.length,
      "the copy must include the message that was still queued for save"
    );
    assert.deepEqual(result.session.messages, latestMessages);
    assert.equal(result.session.messages.at(-1).content, "latest message");
    assert.deepEqual(
      readJson(sessionFile(env, rootPath, result.session.sessionId)).messages,
      latestMessages,
      "the flushed transcript must also be persisted in the copy"
    );
    assert.deepEqual(
      readJson(sessionFile(env, rootPath, source.sessionId)).messages,
      latestMessages,
      "flush must also persist the newest transcript for the source"
    );
  } finally {
    if (pendingWrite) {
      await new Promise((resolve) => {
        const done = () => resolve();
        pendingWrite.then(done, done);
      });
    }
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// g) setActive: false
// ---------------------------------------------------------------------------

test("duplicateSession with setActive:false leaves active.json untouched", async () => {
  const env = makeEnv();
  try {
    // Case 1: active.json exists and points at the source — content must not change.
    const rootKeep = path.join(env.tmp, "project-ui");
    const sourceKeep = await memory.createSession(env.app, rootKeep, { title: "UI chat" });
    const activeBefore = fs.readFileSync(activeFile(env, rootKeep), "utf8");
    assert.equal(JSON.parse(activeBefore).activeSessionId, sourceKeep.sessionId);

    const kept = await memory.duplicateSession(env.app, rootKeep, sourceKeep.sessionId, {
      setActive: false,
    });
    assert.equal(kept.ok, true, "the copy is still written when it must not become active");
    assert.ok(fs.existsSync(sessionFile(env, rootKeep, kept.session.sessionId)));
    assert.equal(
      fs.readFileSync(activeFile(env, rootKeep), "utf8"),
      activeBefore,
      "active.json must be byte-identical after a background copy"
    );
    assert.equal(readActiveSessionId(env, rootKeep), sourceKeep.sessionId);

    // Case 2: no active.json at all — it must not be created.
    const rootFresh = path.join(env.tmp, "project-no-active");
    const sourceFresh = await memory.createSession(env.app, rootFresh, { title: "Headless chat" });
    fs.rmSync(activeFile(env, rootFresh), { force: true });
    assert.equal(fs.existsSync(activeFile(env, rootFresh)), false);

    const silent = await memory.duplicateSession(env.app, rootFresh, sourceFresh.sessionId, {
      setActive: false,
    });
    assert.equal(silent.ok, true);
    assert.equal(
      fs.existsSync(activeFile(env, rootFresh)),
      false,
      "setActive:false must not create active.json"
    );
    assert.ok(fs.existsSync(sessionFile(env, rootFresh, silent.session.sessionId)));
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// h) legacy pasteSession return shape
// ---------------------------------------------------------------------------

test("pasteSession still returns the session payload (not the {ok} result) and null on failure", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-paste");
    const messages = [
      { role: "user", content: "paste me" },
      { role: "assistant", content: "pasted" },
    ];
    const source = await memory.createSession(env.app, rootPath, { title: "Paste me" });
    await memory.saveSession(env.app, rootPath, source.sessionId, messages);

    const pasted = await memory.pasteSession(env.app, rootPath, source.sessionId);
    assert.ok(pasted && typeof pasted === "object", "pasteSession must return a payload object");
    assert.equal(pasted.ok, undefined, "pasteSession must not leak the discriminated result");
    assert.equal(typeof pasted.sessionId, "string");
    assert.notEqual(pasted.sessionId, source.sessionId);
    assert.match(pasted.sessionId, SESSION_ID_RE);
    assert.equal(pasted.title, "Copy of Paste me");
    assert.deepEqual(pasted.messages, messages);
    assert.ok(fs.existsSync(sessionFile(env, rootPath, pasted.sessionId)));
    assert.equal(
      readActiveSessionId(env, rootPath),
      pasted.sessionId,
      "pasteSession keeps the legacy behaviour of activating the paste"
    );

    assert.equal(await memory.pasteSession(env.app, rootPath, crypto.randomUUID()), null, "unknown id → null");
    assert.equal(await memory.pasteSession(env.app, rootPath, "not-a-uuid"), null, "malformed id → null");
    assert.equal(await memory.pasteSession(env.app, rootPath, null), null, "missing id → null");
    assert.equal(await memory.pasteSession(env.app, rootPath, ""), null, "empty id → null");
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// extra: legacy transcript with internal nudges on disk
// ---------------------------------------------------------------------------

test("duplicateSession drops internal agent nudges from the copy but keeps the source intact", async () => {
  const env = makeEnv();
  try {
    const rootPath = path.join(env.tmp, "project-nudge");
    const source = await memory.createSession(env.app, rootPath, { title: "Nudged chat", oneShot: true });

    // Simulates a legacy session file that still contains synthetic user nudges.
    const legacy = readJson(sessionFile(env, rootPath, source.sessionId));
    legacy.messages = [
      { role: "user", content: "Please fix the failing test" },
      { role: "user", content: INTERNAL_NUDGE },
      { role: "assistant", content: "Done, tests pass." },
    ];
    legacy.oneShot = true;
    legacy.contextTokens = 777;
    fs.writeFileSync(sessionFile(env, rootPath, source.sessionId), JSON.stringify(legacy), "utf8");

    const result = await memory.duplicateSession(env.app, rootPath, source.sessionId);
    assert.equal(result.ok, true);
    assert.equal(result.session.messages.length, 2, "the internal nudge must not be copied");
    assert.deepEqual(
      result.session.messages.map((message) => message.content),
      ["Please fix the failing test", "Done, tests pass."]
    );
    assert.equal(result.session.oneShot, true);
    assert.equal(result.session.contextTokens, 777);

    const sourceAfter = readJson(sessionFile(env, rootPath, source.sessionId));
    assert.equal(sourceAfter.messages.length, 3, "the source transcript must not be rewritten");
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// i) export surface + write_failed
// ---------------------------------------------------------------------------

test("duplicateSession is exported and reports write_failed instead of throwing", async () => {
  assert.equal(typeof memory.duplicateSession, "function", "duplicateSession must be exported");
  assert.equal(typeof memory.pasteSession, "function", "pasteSession must stay exported");

  const env = makeEnv();
  try {
    const rootSource = path.join(env.tmp, "project-source-bucket");
    const source = await memory.createSession(env.app, rootSource, { title: "Blocked target" });

    // Make the *target* bucket unusable: the project dir path is a regular file, so
    // mkdir(<bucket>/sessions) fails with ENOTDIR while the source stays readable.
    const rootBlocked = path.join(env.tmp, "project-blocked");
    const blockedProjectDir = projectDir(env, rootBlocked);
    fs.mkdirSync(path.dirname(blockedProjectDir), { recursive: true });
    fs.writeFileSync(blockedProjectDir, "not a directory", "utf8");

    const result = await memory.duplicateSession(env.app, rootBlocked, source.sessionId);
    assert.equal(result.ok, false, "an unwritable destination must not throw or claim success");
    assert.equal(result.code, "write_failed");
    assert.equal(typeof result.error, "string");
    assert.ok(result.error.length > 0, "write_failed must carry the underlying error message");
    assert.equal(result.session, undefined);
    assert.equal(
      readActiveSessionId(env, rootBlocked),
      null,
      "active.json must not be written when the copy failed"
    );
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// j) an unwritable active pointer must not fail an already-written copy
// ---------------------------------------------------------------------------

test("duplicateSession still returns ok when the active pointer cannot be written", async () => {
  const env = makeEnv();
  const rootPath = path.join(env.tmp, "project-pointer-blocked");
  try {
    const messages = [
      { role: "user", content: "copy me even if the pointer is unwritable" },
      { role: "assistant", content: "the transcript must survive" },
    ];
    const source = await memory.createSession(env.app, rootPath, { title: "Pointer blocked" });
    await memory.saveSession(env.app, rootPath, source.sessionId, messages);

    const pointerPath = activeFile(env, rootPath);
    assert.equal(readActiveSessionId(env, rootPath), source.sessionId, "fixture: source is active");

    // Turn active.json into a DIRECTORY: the pointer write inside duplicateSession then
    // fails with EISDIR, the same shape of failure as EACCES/EROFS/ENOSPC in production.
    fs.rmSync(pointerPath, { force: true });
    fs.mkdirSync(pointerPath, { recursive: true });
    assert.equal(
      fs.statSync(pointerPath).isDirectory(),
      true,
      "fixture: the pointer path must be an unwritable directory"
    );

    // The copy file is already on disk when the pointer is written, so a failed
    // best-effort pointer update must be swallowed, not reject the whole operation.
    const res = await memory.duplicateSession(env.app, rootPath, source.sessionId, { setActive: true });

    assert.equal(
      res.ok,
      true,
      `a failed active-pointer write must not fail the copy: ${JSON.stringify(res)}`
    );
    assert.equal(typeof res.session, "object");
    const copyId = res.session.sessionId;
    assert.match(copyId, SESSION_ID_RE, "the copy must still get a valid uuid");
    assert.notEqual(copyId, source.sessionId, "the copy must not reuse the source id");
    assert.equal(res.session.title, "Copy of Pointer blocked");
    assert.deepEqual(res.session.messages, messages, "the returned payload must be complete");

    // The copy really landed on disk — exactly one new file next to the source.
    assert.ok(fs.existsSync(sessionFile(env, rootPath, copyId)), "the copy file must be written");
    const copyOnDisk = readJson(sessionFile(env, rootPath, copyId));
    assert.deepEqual(copyOnDisk.messages, messages);
    assert.equal(copyOnDisk.sessionId, copyId);
    assert.deepEqual(
      listDir(sessionsDir(env, rootPath)),
      [`${source.sessionId}.json`, `${copyId}.json`].sort(),
      "only the source and one copy may be on disk"
    );

    // The pointer write genuinely failed: the stub directory was never replaced.
    assert.equal(
      fs.statSync(pointerPath).isDirectory(),
      true,
      "the active.json stub must still be a directory (proves the pointer write failed)"
    );
  } finally {
    // Drop the stub directory before the recursive temp cleanup.
    fs.rmSync(activeFile(env, rootPath), { recursive: true, force: true });
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// k) setActive:false must put the user's pointer back after the pre-copy flush
// ---------------------------------------------------------------------------

test("duplicateSession with setActive:false restores the pointer after a throttled flush", async () => {
  const env = makeEnv();
  let pendingWrite = null;
  try {
    const rootPath = path.join(env.tmp, "project-pointer-restore");
    const source = await memory.createSession(env.app, rootPath, { title: "Background copy source" });
    const other = await memory.createSession(env.app, rootPath, { title: "Chat the user is reading" });

    const baselineMessages = [{ role: "user", content: "baseline message" }];
    // Non-throttled save first: it stamps lastSaveAt so the next save is really queued.
    await memory.saveSession(env.app, rootPath, source.sessionId, baselineMessages);
    // The user is now looking at OTHER; a background duplicate must not move the pointer.
    await memory.setActiveSessionId(env.app, rootPath, other.sessionId);

    const activeBefore = fs.readFileSync(activeFile(env, rootPath), "utf8");
    assert.equal(JSON.parse(activeBefore).activeSessionId, other.sessionId, "fixture: OTHER is active");

    const latestMessages = [
      ...baselineMessages,
      { role: "assistant", content: "working on it" },
      { role: "user", content: "latest message" },
    ];
    pendingWrite = memory.saveSession(env.app, rootPath, source.sessionId, latestMessages, {
      throttle: true,
    });

    // Fixture: the newest transcript is still queued, so only the flush inside
    // duplicateSession can move the pointer to the source — which must be undone.
    assert.deepEqual(
      readJson(sessionFile(env, rootPath, source.sessionId)).messages,
      baselineMessages,
      "fixture: the throttled save must still be queued, not written yet"
    );
    assert.equal(fs.readFileSync(activeFile(env, rootPath), "utf8"), activeBefore);

    const res = await memory.duplicateSession(env.app, rootPath, source.sessionId, { setActive: false });
    await pendingWrite;
    pendingWrite = null;

    assert.equal(res.ok, true, `expected ok:true, got ${JSON.stringify(res)}`);
    const copyId = res.session.sessionId;
    assert.match(copyId, SESSION_ID_RE);
    assert.notEqual(copyId, source.sessionId);
    assert.deepEqual(res.session.messages, latestMessages, "the queued transcript must reach the copy");
    assert.ok(fs.existsSync(sessionFile(env, rootPath, copyId)), "the copy must be written");

    // Regression: the flush marked SOURCE active; setActive:false must put OTHER back.
    assert.equal(
      readActiveSessionId(env, rootPath),
      other.sessionId,
      "the pointer must be restored to OTHER after a background copy"
    );
    assert.notEqual(
      readActiveSessionId(env, rootPath),
      source.sessionId,
      "the internal flush must not leave the source active"
    );
    assert.notEqual(
      readActiveSessionId(env, rootPath),
      copyId,
      "a background copy must not become the active session"
    );
    assert.equal(
      fs.readFileSync(activeFile(env, rootPath), "utf8"),
      activeBefore,
      "active.json must be byte-identical to its pre-call content"
    );

    // Sub-case: there was no active pointer at all — it must not be created.
    const rootFresh = path.join(env.tmp, "project-pointer-absent");
    const fresh = await memory.createSession(env.app, rootFresh, { title: "No pointer here" });
    const freshBaseline = [{ role: "user", content: "fresh baseline" }];
    await memory.saveSession(env.app, rootFresh, fresh.sessionId, freshBaseline);
    // Same state the app produces after deleting the last chat: file gone, no id.
    await memory.setActiveSessionId(env.app, rootFresh, null);
    assert.equal(fs.existsSync(activeFile(env, rootFresh)), false, "fixture: no active.json");

    const freshMessages = [
      ...freshBaseline,
      { role: "user", content: "queued in a pointer-less bucket" },
    ];
    const freshPending = memory.saveSession(env.app, rootFresh, fresh.sessionId, freshMessages, {
      throttle: true,
    });
    pendingWrite = freshPending;
    assert.deepEqual(
      readJson(sessionFile(env, rootFresh, fresh.sessionId)).messages,
      freshBaseline,
      "fixture: the throttled save must still be queued, not written yet"
    );
    assert.equal(fs.existsSync(activeFile(env, rootFresh)), false, "fixture: still no active.json");

    const freshRes = await memory.duplicateSession(env.app, rootFresh, fresh.sessionId, {
      setActive: false,
    });
    await freshPending;
    pendingWrite = null;

    assert.equal(freshRes.ok, true, `expected ok:true, got ${JSON.stringify(freshRes)}`);
    assert.ok(
      fs.existsSync(sessionFile(env, rootFresh, freshRes.session.sessionId)),
      "the copy must be written"
    );
    assert.equal(
      fs.existsSync(activeFile(env, rootFresh)),
      false,
      "a missing active pointer must stay missing after a background duplicate"
    );
    assert.equal(readActiveSessionId(env, rootFresh), null);
  } finally {
    if (pendingWrite) {
      await new Promise((resolve) => {
        const done = () => resolve();
        pendingWrite.then(done, done);
      });
    }
    env.cleanup();
  }
});
