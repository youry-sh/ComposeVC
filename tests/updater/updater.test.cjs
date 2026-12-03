// Auto-updater state machine: a fake electron-updater drives every path.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createUpdater, helpers } = require("../../electron/system/updater.cjs");

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

const tick = () => new Promise((r) => setImmediate(r));

/** Fake autoUpdater: each call runs the scripted behaviour and emits events like the real one. */
function fakeUpdater(script = {}) {
  const u = new EventEmitter();
  u.calls = { check: 0, download: 0, install: [], feed: [] };
  u.setFeedURL = (feed) => u.calls.feed.push(feed);
  u.checkForUpdates = async () => {
    u.calls.check += 1;
    u.emit("checking-for-update");
    const r = typeof script.check === "function" ? await script.check(u.calls.check) : script.check;
    if (r instanceof Error) throw r;
    if (r && r.version) u.emit("update-available", r);
    else u.emit("update-not-available", {});
    return r;
  };
  u.downloadUpdate = async () => {
    u.calls.download += 1;
    const r = typeof script.download === "function" ? await script.download(u.calls.download) : script.download;
    if (r instanceof Error) throw r;
    u.emit("download-progress", { percent: 42.4, transferred: 42, total: 100, bytesPerSecond: 7 });
    u.emit("update-downloaded", { version: r?.version || "1.0.1" });
  };
  u.quitAndInstall = (silent, runAfter) => u.calls.install.push([silent, runAfter]);
  return u;
}

function make(script, extra = {}) {
  const autoUpdater = fakeUpdater(script);
  const sent = [];
  const removed = [];
  const updater = createUpdater({
    autoUpdater,
    appVersion: "1.0.0",
    isPackaged: true,
    platform: "win32",
    env: { LOCALAPPDATA: "C:/Users/u/AppData/Local" },
    homedir: "/home/u",
    send: (s) => sent.push(s),
    defer: (fn) => fn(),
    rmDir: (dir) => removed.push(dir),
    setIntervalFn: () => ({ unref() {} }),
    clearIntervalFn: () => {},
    ...extra,
  });
  return { updater, autoUpdater, sent, removed };
}

(async () => {
  await test("dev build never touches the network", async () => {
    const { updater, autoUpdater } = make({ check: { version: "2.0.0" } }, { isPackaged: false });
    assert.equal(updater.status().status, "dev");
    await updater.check();
    await updater.download({ install: true });
    assert.equal(autoUpdater.calls.check, 0);
    assert.equal(autoUpdater.calls.download, 0);
    assert.equal(updater.status().status, "dev");
  });

  await test("feed points at the public repo, no token", async () => {
    const { updater, autoUpdater } = make({ check: null });
    await updater.check();
    assert.deepEqual(autoUpdater.calls.feed.at(-1), { provider: "github", owner: "youry-sh", repo: "ComposeVC" });
    assert.equal(updater.status().repo, "youry-sh/ComposeVC");
    assert.equal(updater.status().releasesUrl, "https://github.com/youry-sh/ComposeVC/releases");
    assert.equal("hasToken" in updater.status(), false);
    assert.equal(autoUpdater.autoDownload, false);
    assert.equal(autoUpdater.autoInstallOnAppQuit, false);
  });

  await test("check → up-to-date, then a release appears → available with notes", async () => {
    let next = null;
    const { updater, sent } = make({ check: () => next });
    await updater.check();
    assert.equal(updater.status().status, "up-to-date");
    next = { version: "1.0.1", releaseNotes: "<p>Новое: <b>хаб</b></p><ul><li>фикс</li></ul>", releaseDate: "2026-12-03" };
    await updater.check();
    const s = updater.status();
    assert.equal(s.status, "available");
    assert.equal(s.version, "1.0.1");
    assert.match(s.releaseNotes, /Новое: хаб/);
    assert.doesNotMatch(s.releaseNotes, /</);
    assert.ok(sent.some((x) => x.status === "available"), "renderer was notified");
  });

  await test("click Обновить: download with progress, install, restart flags", async () => {
    const { updater, autoUpdater, sent } = make({ check: { version: "1.0.1" }, download: { version: "1.0.1" } });
    await updater.check();
    await updater.download({ install: true });
    assert.ok(sent.some((x) => x.status === "downloading" && x.percent === 42), "progress reached the UI");
    assert.deepEqual(autoUpdater.calls.install, [[true, true]], "silent install + run after");
    assert.equal(updater.status().status, "installing");
  });

  await test("download without install stops at downloaded; install() later applies it", async () => {
    const { updater, autoUpdater } = make({ check: { version: "1.0.1" }, download: { version: "1.0.1" } });
    await updater.check();
    await updater.download();
    assert.equal(updater.status().status, "downloaded");
    assert.equal(autoUpdater.calls.install.length, 0);
    assert.deepEqual(updater.install(), { ok: true });
    assert.equal(autoUpdater.calls.install.length, 1);
  });

  await test("install refuses before the download", async () => {
    const { updater, autoUpdater } = make({ check: { version: "1.0.1" } });
    await updater.check();
    assert.equal(updater.install().ok, false);
    assert.equal(autoUpdater.calls.install.length, 0);
  });

  await test("background poll failure keeps the announced update", async () => {
    let fail = false;
    const { updater } = make({ check: () => (fail ? new Error("net::ERR_INTERNET_DISCONNECTED") : { version: "1.0.1" }) });
    await updater.check();
    fail = true;
    await updater.check({ silent: true });
    assert.equal(updater.status().status, "available");
    assert.equal(updater.status().version, "1.0.1");
    assert.equal(updater.status().error, null);
  });

  await test("background poll failure without an update stays quiet", async () => {
    const { updater } = make({ check: new Error("getaddrinfo ENOTFOUND api.github.com") });
    await updater.check({ silent: true });
    assert.notEqual(updater.status().status, "error");
    assert.equal(updater.status().error, null);
  });

  await test("manual check failure shows a short Russian reason", async () => {
    const { updater } = make({ check: new Error("getaddrinfo ENOTFOUND api.github.com") });
    await updater.check();
    assert.equal(updater.status().status, "error");
    assert.equal(updater.status().error, "Нет связи с GitHub — проверьте интернет");
  });

  await test("silent poll never flashes 'checking' over the UI", async () => {
    const { updater, sent } = make({ check: null });
    await updater.check({ silent: true });
    assert.equal(sent.filter((x) => x.status === "checking").length, 0);
  });

  await test("checks never overlap", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const { updater, autoUpdater } = make({ check: async () => (await gate, null) });
    const a = updater.check();
    const b = updater.check();
    release();
    await Promise.all([a, b]);
    assert.equal(autoUpdater.calls.check, 1);
  });

  await test("broken cache: wipe pending dir, retry once, succeed", async () => {
    const { updater, autoUpdater, removed } = make({
      check: { version: "1.0.1" },
      download: (n) => (n === 1 ? new Error("sha512 checksum mismatch, expected abc") : { version: "1.0.1" }),
    });
    await updater.check();
    await updater.download({ install: true });
    assert.equal(autoUpdater.calls.download, 2);
    assert.deepEqual(removed, [path.join("C:/Users/u/AppData/Local", "composevc-updater", "pending")]);
    assert.equal(autoUpdater.calls.install.length, 1);
  });

  await test("download network failure returns to available with a reason, no install", async () => {
    const { updater, autoUpdater } = make({ check: { version: "1.0.1" }, download: new Error("socket hang up") });
    await updater.check();
    await updater.download({ install: true });
    assert.equal(updater.status().status, "available");
    assert.match(updater.status().error, /Нет связи/);
    assert.equal(autoUpdater.calls.install.length, 0);
    assert.equal(autoUpdater.calls.download, 1, "network errors are not cache errors");
  });

  await test("double click on Обновить downloads once", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const { updater, autoUpdater } = make({ check: { version: "1.0.1" }, download: async () => (await gate, { version: "1.0.1" }) });
    await updater.check();
    const a = updater.download({ install: true });
    const b = updater.download({ install: true });
    release();
    await Promise.all([a, b]);
    assert.equal(autoUpdater.calls.download, 1);
    assert.equal(autoUpdater.calls.install.length, 1);
  });

  await test("a poll during the download does not reset progress", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const { updater, autoUpdater } = make({ check: { version: "1.0.1" }, download: async () => (await gate, { version: "1.0.1" }) });
    await updater.check();
    const d = updater.download();
    await updater.check({ silent: true });
    assert.equal(autoUpdater.calls.check, 1);
    assert.equal(updater.status().status, "downloading");
    release();
    await d;
    assert.equal(updater.status().status, "downloaded");
  });

  await test("Linux AppImage installs itself; other Linux installs are manual", async () => {
    const appimage = make({ check: { version: "1.0.1" }, download: {} }, { platform: "linux", env: { APPIMAGE: "/opt/ComposeVC.AppImage" } });
    await appimage.updater.check();
    await appimage.updater.download({ install: true });
    assert.equal(appimage.autoUpdater.calls.install.length, 1);

    const deb = make({ check: { version: "1.0.1" }, download: {} }, { platform: "linux", env: {} });
    await deb.updater.check();
    assert.equal(deb.updater.status().status, "available", "still announced");
    assert.equal(deb.updater.status().canInstall, false);
    assert.equal(deb.updater.status().installMode, "manual");
    await deb.updater.download({ install: true });
    assert.equal(deb.autoUpdater.calls.download, 0);
    assert.equal(deb.autoUpdater.calls.install.length, 0);
  });

  await test("focus re-check is throttled to 2 minutes", async () => {
    let t = 1_000_000;
    const { updater, autoUpdater } = make({ check: null }, { now: () => t });
    updater.start();
    await tick();
    assert.equal(autoUpdater.calls.check, 1, "check on launch");
    t += 30_000;
    updater.onFocus();
    await tick();
    assert.equal(autoUpdater.calls.check, 1);
    t += 120_000;
    updater.onFocus();
    await tick();
    assert.equal(autoUpdater.calls.check, 2);
  });

  await test("start schedules the 5-minute poll; autoCheck off stops it", async () => {
    const timers = [];
    let cleared = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-upd-"));
    const { updater } = make(
      { check: null },
      { userDataPath: dir, setIntervalFn: (fn, ms) => (timers.push(ms), { unref() {} }), clearIntervalFn: () => (cleared += 1) }
    );
    updater.start();
    assert.deepEqual(timers, [5 * 60 * 1000]);
    updater.setConfig({ autoCheck: false, channel: "beta" });
    assert.equal(cleared, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "updater.json"), "utf8"));
    assert.deepEqual(saved, { channel: "beta", autoCheck: false });
    assert.equal(updater.status().channel, "beta");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await test("release page link points at the exact tag", async () => {
    const opened = [];
    const { updater } = make({ check: { version: "1.2.3" } }, { openExternal: (u) => opened.push(u) });
    await updater.check();
    updater.openReleasePage();
    assert.deepEqual(opened, ["https://github.com/youry-sh/ComposeVC/releases/tag/v1.2.3"]);
  });

  await test("helpers", async () => {
    const { describeError, isCacheError, safeNotes, updaterCacheDir, installSupport, readConfig } = helpers;
    assert.match(describeError(new Error("Cannot find latest-linux.yml in the latest release")), /нет опубликованного релиза/);
    assert.match(describeError(new Error("HttpError: 403 rate limit exceeded")), /ограничил/);
    assert.match(describeError(new Error("ENOSPC: no space left")), /места/);
    assert.equal(describeError(new Error("x\nstack line")), "x");
    assert.ok(isCacheError(new Error("sha512 checksum mismatch")));
    assert.ok(!isCacheError(new Error("ETIMEDOUT")));
    assert.equal(safeNotes(null), "");
    assert.equal(safeNotes([{ note: "a" }, { note: "b" }]), "a\nb");
    assert.equal(safeNotes("x".repeat(5000)).length, 1500);
    assert.equal(updaterCacheDir({ platform: "linux", env: {}, homedir: "/home/u" }), "/home/u/.cache/composevc-updater");
    assert.equal(updaterCacheDir({ platform: "linux", env: { XDG_CACHE_HOME: "/c" }, homedir: "/h" }), "/c/composevc-updater");
    assert.deepEqual(installSupport({ isPackaged: true, platform: "win32", env: {} }), { ok: true, mode: "auto" });
    assert.equal(installSupport({ isPackaged: false, platform: "win32", env: {} }).mode, "dev");
    assert.deepEqual(readConfig("/nonexistent/updater.json"), { channel: "latest", autoCheck: true });
  });

  console.log(`updater: ${passed} passed`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
