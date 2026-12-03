/**
 * IPC вкладки «Profile»: снапшот, ник, изображения, флаги, состояние вкладок.
 * Ответы всегда { ok: true, ... } | { ok: false, error }; исключения наружу не
 * уходят, после изменений рассылается "profile:changed".
 * usage:getSnapshot отдаёт ТОТ ЖЕ ответ, что profile:getSnapshot.
 */
"use strict";
const ASSET_KINDS = new Set(["avatar", "banner"]);
const NICK_RE = /^[A-Za-zА-Яа-яЁё0-9_]{1,24}$/;
const NICK_ERROR = "Только буквы, цифры и _, до 24 символов";
const TAB_ID_RE = /^[a-z0-9_-]{1,64}$/i;
const CHANGED = "profile:changed";
/** Запасной список, если main не передал validTabIds из src/app/titlebar/tabs.ts. */
const FALLBACK_TAB_IDS = ["multiide", "omniscout", "webengine", "proxy", "runner", "prompts", "history", "profile", "kernel"];
const FALLBACK_DEFAULT_TAB = "multiide";
const obj = (value) => (value && typeof value === "object" ? value : {});
const fail = (error, fallback) => ({ ok: false, error: String(error || fallback || "Не удалось выполнить действие") });

function loadModule(name) {
  try {
    return require(name);
  } catch {
    throw new Error(`Профиль недоступен: модуль ${name} не загрузился`);
  }
}
/** Один рантайм профиля на каталог данных: main и IPC видят одни и те же счётчики. */
const RUNTIMES = new Map();
function getProfileRuntime(options = {}) {
  const opts = obj(options);
  let extra = {};
  try {
    extra = typeof opts.getRuntimeDeps === "function" ? obj(opts.getRuntimeDeps()) : {};
  } catch {
    extra = {};
  }
  const dir = typeof extra.userDataPath === "string" && extra.userDataPath ? extra.userDataPath : typeof opts.userDataPath === "string" && opts.userDataPath ? opts.userDataPath : opts.app && typeof opts.app.getPath === "function" ? opts.app.getPath("userData") : null;
  if (!dir) throw new Error("Не удалось определить папку данных приложения");
  if (!RUNTIMES.has(dir)) {
    const profileStore = extra.profileStore || loadModule("./profileStore.cjs").createProfileStore({ userDataPath: dir });
    const profileAssets = extra.profileAssets || loadModule("./profileAssets.cjs").createProfileAssets({ userDataPath: dir, profileStore });
    const uiState = extra.uiState || loadModule("../storage/uiState.cjs").createUiStateStore({ userDataPath: dir });
    const activityStore = extra.activityStore || loadModule("../storage/activityStore.cjs").createActivityStore({ userDataPath: dir, log: console });
    const cvcActivity = extra.cvcActivity || loadModule("../system/cvcActivity.cjs").createCvcActivity({ userDataPath: dir, log: console });
    const profileSnapshot = extra.profileSnapshot || loadModule("./profileSnapshot.cjs").createProfileSnapshot({ userDataPath: dir, profileStore, profileAssets, activityStore, cvcActivity });
    const tabIds = Array.isArray(extra.validTabIds) && extra.validTabIds.length ? extra.validTabIds : FALLBACK_TAB_IDS;
    RUNTIMES.set(dir, { dir, profileStore, profileAssets, uiState, activityStore, cvcActivity, profileSnapshot, tabIds });
  }
  return RUNTIMES.get(dir);
}

function registerProfileHandlers(ipcMain, deps = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function") throw new Error("Не удалось зарегистрировать IPC профиля: нет ipcMain");
  const app = deps.app;
  const getRuntimeDeps = deps.getRuntimeDeps;
  /** Старые читатели usage-панели ждут поля usage/runtime — отдаём надмножество. */
  const getLegacyUsage = typeof deps.getLegacyUsage === "function" ? deps.getLegacyUsage : null;
  const warn = (...args) => {
    try { console.warn("[profile]", ...args); } catch { /* лог не должен ломать IPC */ }
  };
  const store = () => getProfileRuntime({ app, getRuntimeDeps });
  /** usage.daily нужен только для toolCalls по дням; его отсутствие не ошибка. */
  function usageDaily() {
    try {
      const usage = require("../storage/usageStore.cjs");
      return usage && typeof usage.snapshot === "function" ? usage.snapshot().daily : null;
    } catch {
      return null;
    }
  }
  function broadcast(payload) {
    try {
      const { BrowserWindow } = require("electron");
      for (const win of BrowserWindow.getAllWindows()) {
        try { win.webContents.send(CHANGED, payload || { type: "changed" }); } catch { /* окно могло закрыться */ }
      }
    } catch { /* нет GUI — рассылать некому */ }
  }
  function senderWindow(event) {
    try {
      const { BrowserWindow } = require("electron");
      return event && event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    } catch {
      return null;
    }
  }
  function handle(channel, fn) {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        return await fn(obj(payload), event, payload);
      } catch (error) {
        warn(channel, (error && error.message) || error);
        return fail((error && error.message) || error);
      }
    });
  }
  function inlineAssetDataUrl(deps, asset) {
    if (!asset || !asset.assetId) return asset;
    try {
      const resolved = deps.profileAssets.resolvePath(asset.assetId);
      if (!resolved || !resolved.absPath) return asset;
      const fs = require("fs");
      if (!fs.existsSync(resolved.absPath)) return asset;
      const buf = fs.readFileSync(resolved.absPath);
      const mime = (resolved.meta && resolved.meta.mime) || asset.mime || "image/png";
      return {
        ...asset,
        available: true,
        url: `data:${mime};base64,${buf.toString("base64")}`,
      };
    } catch {
      return asset;
    }
  }

  async function snapshotHandler(payload = {}, _event, raw) {
    const request = typeof raw === "string" ? { range: raw } : payload;
    const deps = store();
    const daily = usageDaily();
    if (daily && typeof deps.activityStore.backfillToolCalls === "function") {
      try { await deps.activityStore.backfillToolCalls(daily); } catch (error) { warn("backfill:", (error && error.message) || error); }
    }
    const snapshot = await deps.profileSnapshot.getSnapshot({ range: request.range === undefined ? null : request.range });
    if (snapshot && typeof snapshot === "object" && snapshot.profile) {
      snapshot.profile = {
        ...snapshot.profile,
        avatar: inlineAssetDataUrl(deps, snapshot.profile.avatar),
        banner: inlineAssetDataUrl(deps, snapshot.profile.banner),
      };
    }
    return snapshot && typeof snapshot === "object" ? snapshot : fail("Не удалось загрузить статистику");
  }
  handle("profile:getSnapshot", snapshotHandler);
  handle("usage:getSnapshot", async (payload, event, raw) => {
    const snapshot = await snapshotHandler(payload, event, raw);
    let legacy = null;
    try {
      legacy = getLegacyUsage ? getLegacyUsage() : null;
    } catch {
      legacy = null;
    }
    if (!legacy || typeof legacy !== "object") return snapshot;
    // Один handler на оба канала: снапшот профиля + старые поля usage/runtime.
    return { ...snapshot, usage: legacy.usage || null, runtime: legacy.runtime || null };
  });
  handle("profile:setNick", async (payload) => {
    const raw = payload.nick;
    const nick = raw === null || raw === undefined ? null : String(raw).trim() || null; // пустой ввод = сброс
    if (nick !== null && !NICK_RE.test(nick)) return fail(NICK_ERROR);
    const result = await store().profileStore.setNick(nick);
    if (result && result.ok === false) return fail(result.error, "Не удалось сохранить ник");
    broadcast({ type: "nick" });
    return { ok: true, profile: (result && result.profile) || null };
  });
  handle("profile:setAsset", async (payload, event) => {
    const kind = String(payload.kind || "");
    if (!ASSET_KINDS.has(kind)) return fail("Неизвестный тип изображения");
    const deps = store();
    const result = await deps.profileAssets.pickAndSave({ kind, win: senderWindow(event) });
    if (!result || result.ok !== true) return fail(result && result.error, "Не удалось загрузить изображение");
    const asset = inlineAssetDataUrl(deps, result.asset || null);
    broadcast({ type: "asset", kind });
    return { ok: true, asset, profile: result.profile || null };
  });
  handle("profile:clearAsset", async (payload) => {
    const kind = String(payload.kind || "");
    if (!ASSET_KINDS.has(kind)) return fail("Неизвестный тип изображения");
    const deps = store();
    const result = typeof deps.profileAssets.clear === "function" ? await deps.profileAssets.clear(kind) : await deps.profileStore.clearAsset(kind);
    if (result && result.ok === false) return fail(result.error, "Не удалось удалить изображение");
    broadcast({ type: "asset", kind });
    return { ok: true, profile: (result && result.profile) || null };
  });
  handle("profile:setFlags", async (payload) => {
    const source = obj(payload.flags || payload);
    const patch = {};
    if (typeof source.snow === "boolean") patch.snow = source.snow;
    if (typeof source.reducedMotionOverride === "boolean") patch.reducedMotionOverride = source.reducedMotionOverride;
    if (Object.keys(patch).length === 0) return fail("Нет флагов для сохранения");
    const result = await store().profileStore.setFlags(patch);
    if (result && result.ok === false) return fail(result.error, "Не удалось сохранить настройки");
    broadcast({ type: "flags", flags: patch });
    return { ok: true, profile: (result && result.profile) || null, flags: patch };
  });
  handle("profile:getUiState", async () => {
    const state = obj(await store().uiState.read());
    return {
      ok: true,
      activeTabId: typeof state.activeTabId === "string" ? state.activeTabId : null,
      migrated: Boolean(obj(state.migration).fromLocalStorage),
      uiState: state,
    };
  });
  handle("profile:setUiState", async (payload) => {
    const activeTabId = String(payload.activeTabId || "").trim();
    if (!TAB_ID_RE.test(activeTabId)) return fail("Некорректная вкладка");
    const state = obj(await store().uiState.write({ activeTabId }));
    if (state.ok === false) return fail(state.error, "Не удалось сохранить вкладку");
    broadcast({ type: "ui" });
    return { ok: true, activeTabId: typeof state.activeTabId === "string" ? state.activeTabId : activeTabId, uiState: state };
  });
  handle("profile:initUiState", async (payload) => {
    const deps = store();
    const legacyActivePanel = typeof payload.legacyActivePanel === "string" && payload.legacyActivePanel ? payload.legacyActivePanel : null;
    const state = obj(await deps.uiState.init({ legacyActivePanel, validIds: deps.tabIds, defaultId: FALLBACK_DEFAULT_TAB }));
    if (state.ok === false) return fail(state.error, "Не удалось инициализировать вкладки");
    return {
      ok: true,
      activeTabId: typeof state.activeTabId === "string" ? state.activeTabId : FALLBACK_DEFAULT_TAB,
      migrated: Boolean(state.migrated),
      notifiedInvalidTab: Boolean(state.notifiedInvalidTab),
      uiState: state,
    };
  });
}

module.exports = { registerProfileHandlers, getProfileRuntime };
