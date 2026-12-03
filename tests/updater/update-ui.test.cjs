// Update UI: pure view model + server-rendered Hub pill, panel and toast.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "../..");
const cache = new Map();
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const localRequire = (id) => {
    if (id.endsWith(".css")) return {};
    if (!id.startsWith(".")) return require(id);
    const base = path.resolve(path.dirname(file), id);
    const source = [base, `${base}.ts`, `${base}.tsx`].find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (!source) throw new Error(`Unresolved import ${id} in ${file}`);
    return load(source);
  };
  new Function("require", "module", "exports", output)(localRequire, module, module.exports);
  return module.exports;
}

// Minimal window for the store (localStorage + preload bridge).
const storage = new Map();
let pushed = null;
let status = { status: "idle", currentVersion: "1.0.0" };
const calls = [];
global.window = {
  localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
  lopster: {
    updateStatus: async () => status,
    onUpdateStatus: (cb) => ((pushed = cb), () => {}),
    updateCheck: async () => calls.push("check"),
    updateDownload: async (o) => calls.push(["download", o]),
    updateInstall: async () => calls.push("install"),
    updateOpenRelease: async () => calls.push("open"),
  },
  setTimeout,
  clearTimeout,
  addEventListener() {},
  removeEventListener() {},
};

const dir = path.join(root, "src/features/updates");
const model = load(path.join(dir, "updateModel.ts"));
const store = load(path.join(dir, "updateStore.ts"));
const UpdatePanel = load(path.join(dir, "UpdatePanel.tsx")).default;
const UpdateHubButton = load(path.join(dir, "UpdateHubButton.tsx")).default;

const s = (patch) => ({ currentVersion: "1.0.0", ...patch });

test("compareVersions", () => {
  const { compareVersions: c } = model;
  assert.equal(c("1.0.1", "1.0.0"), 1);
  assert.equal(c("1.0.0", "1.0.1"), -1);
  assert.equal(c("v2.0.0", "2.0.0"), 0);
  assert.equal(c("1.10.0", "1.9.9"), 1);
  assert.equal(c("1.0.0", "1.0.0-beta.1"), 1);
  assert.equal(c("1.0.0-beta.2", "1.0.0-beta.1"), 1);
  assert.equal(c("1.2", "1.2.0"), 0);
  assert.equal(c(null, "0.0.0"), 0);
});

test("formatBytes / formatSpeed", () => {
  assert.equal(model.formatBytes(0), "0 КБ");
  assert.equal(model.formatBytes(512 * 1024), "512 КБ");
  assert.equal(model.formatBytes(5.5 * 1024 * 1024), "5.5 МБ");
  assert.equal(model.formatBytes(150 * 1024 * 1024), "150 МБ");
  assert.equal(model.formatSpeed(0), "");
  assert.equal(model.formatSpeed(2 * 1024 * 1024), "2.0 МБ/с");
});

test("view for every status", () => {
  const v = model.updateView;
  assert.equal(v(null).primary.action, "check");
  assert.equal(v(s({ status: "idle" })).badge, "v1.0.0");
  assert.deepEqual(
    [v(s({ status: "available", version: "1.1.0" })).tone, v(s({ status: "available", version: "1.1.0" })).primary.action],
    ["available", "update"]
  );
  assert.equal(v(s({ status: "available", version: "1.1.0" })).attention, true);
  const dl = v(s({ status: "downloading", version: "1.1.0", percent: 41.6, transferred: 10 * 1048576, total: 40 * 1048576 }));
  assert.equal(dl.badge, "42%");
  assert.equal(dl.progress, 42);
  assert.equal(dl.primary.disabled, true);
  assert.match(dl.detail, /10\.0 МБ из 40\.0 МБ/);
  assert.equal(v(s({ status: "downloading", percent: 250 })).progress, 100, "clamped");
  assert.equal(v(s({ status: "downloaded", version: "1.1.0" })).primary.action, "install");
  assert.equal(v(s({ status: "installing" })).primary.disabled, true);
  assert.equal(v(s({ status: "error", error: "Нет связи" })).detail, "Нет связи");
  assert.equal(v(s({ status: "error" })).primary.action, "check");
  assert.equal(v(s({ status: "dev" })).primary.disabled, true);
  assert.equal(v(s({ status: "up-to-date" })).attention, false);
  assert.equal(v(s({ status: "checking" })).primary.disabled, true);
});

test("manual install (non-AppImage Linux) offers the GitHub download", () => {
  const view = model.updateView(s({ status: "available", version: "1.1.0", installMode: "manual", manualReason: "AppImage only" }));
  assert.equal(view.tone, "manual");
  assert.equal(view.primary.action, "open");
  assert.equal(view.detail, "AppImage only");
});

test("toast rules", () => {
  const t = model.shouldShowToast;
  assert.equal(t(null, null), false);
  assert.equal(t(s({ status: "up-to-date" }), null), false);
  assert.equal(t(s({ status: "available", version: "1.1.0" }), null), true);
  assert.equal(t(s({ status: "available", version: "1.1.0" }), "1.1.0"), false, "waved off");
  assert.equal(t(s({ status: "available", version: "1.2.0" }), "1.1.0"), true, "newer release shows again");
  assert.equal(t(s({ status: "downloading" }), "9.9.9"), true, "progress always visible");
  assert.equal(t(s({ status: "installing" }), "9.9.9"), true);
  assert.equal(t(s({ status: "available" }), null), false, "needs a version");
});

test("store: dismiss persists, actions reach the preload bridge", async () => {
  store.updateActions.dismiss("1.1.0");
  assert.equal(storage.get(model.DISMISS_KEY), "1.1.0");
  store.updateActions.dismiss(null);
  assert.equal(storage.get(model.DISMISS_KEY), "1.1.0");
  store.runUpdateAction("check");
  store.runUpdateAction("update");
  store.runUpdateAction("install");
  store.runUpdateAction("open");
  store.runUpdateAction("none");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, ["check", ["download", { install: true }], "install", "open"]);
});

test("panel renders headline, version jump, notes, progress and actions", () => {
  const html = renderToStaticMarkup(
    React.createElement(UpdatePanel, {
      state: s({ status: "available", version: "1.1.0", releaseNotes: "Новый хаб" }),
      onLater: () => {},
    })
  );
  assert.match(html, /Доступна версия 1\.1\.0/);
  assert.match(html, /v1\.0\.0.*v1\.1\.0/);
  assert.match(html, /Новый хаб/);
  assert.match(html, />Обновить</);
  assert.match(html, />Позже</);
  assert.match(html, /Что нового/);

  const dl = renderToStaticMarkup(
    React.createElement(UpdatePanel, { state: s({ status: "downloading", version: "1.1.0", percent: 30, bytesPerSecond: 1048576 }) })
  );
  assert.match(dl, /role="progressbar"/);
  assert.match(dl, /width:30%/);
  assert.match(dl, /1\.0 МБ\/с/);
  assert.match(dl, /disabled/);

  const compact = renderToStaticMarkup(
    React.createElement(UpdatePanel, { state: s({ status: "available", version: "1.1.0", releaseNotes: "secret notes" }), compact: true })
  );
  assert.doesNotMatch(compact, /secret notes/, "toast keeps it short");
});

test("hub pill renders closed with the current version", () => {
  const html = renderToStaticMarkup(React.createElement(UpdateHubButton));
  assert.match(html, /cvu-pill/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /cvu-pop/);
});

test("old title-bar badge is gone and the Hub hosts the new one", () => {
  assert.equal(fs.existsSync(path.join(root, "src/features/hub/UpdateBadge.tsx")), false);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "src/app/titlebar/TitleBar.tsx"), "utf8"), /UpdateBadge/);
  assert.match(fs.readFileSync(path.join(root, "src/features/hub/MultitoolHub.tsx"), "utf8"), /<UpdateHubButton \/>/);
  assert.match(fs.readFileSync(path.join(root, "src/app/AppShell.tsx"), "utf8"), /<UpdateToast \/>/);
});

test("preload exposes the update bridge with the install flag", () => {
  const preload = fs.readFileSync(path.join(root, "electron/preload.cjs"), "utf8");
  for (const channel of ["update:status", "update:check", "update:download", "update:install", "update:open-release"]) {
    assert.ok(preload.includes(`"${channel}"`), channel);
  }
  assert.match(preload, /updateDownload: \(options\) => ipcRenderer\.invoke\("update:download", options \|\| \{\}\)/);
  void pushed;
});
