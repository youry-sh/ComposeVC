const fs = require("fs");
const path = require("path");

/**
 * ui-state.json — активная вкладка, порядок вкладок, маркеры разовой миграции
 * из localStorage (legacyActivePanel).
 * Запись атомарная (tmp → fsync → rename), предыдущая читаемая версия → .bak.
 * Чтение: основной файл → .bak → значения по умолчанию. init() идемпотентен:
 * migration.at не даёт повторно затянуть legacy, notifiedInvalidTab гасит
 * повторные уведомления о неизвестной вкладке.
 */

const SCHEMA_VERSION = 1;
const FILE_NAME = "ui-state.json";
const FALLBACK_TAB_ID = "multiide";
const LEGACY_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

const nowIso = () => new Date().toISOString();
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Приводит произвольный JSON к схеме ui-state.json. */
function normalize(raw, defaultTabId) {
  const source = isObject(raw) ? raw : {};
  const migration = isObject(source.migration) ? source.migration : {};
  const activeTabId =
    typeof source.activeTabId === "string" && source.activeTabId.trim()
      ? source.activeTabId.trim()
      : defaultTabId;
  return {
    schemaVersion: SCHEMA_VERSION,
    activeTabId,
    tabOrder: Array.isArray(source.tabOrder)
      ? source.tabOrder.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim())
      : [],
    migration: {
      fromLocalStorage: migration.fromLocalStorage === true,
      at: typeof migration.at === "string" && migration.at ? migration.at : null,
    },
    notifiedInvalidTab: source.notifiedInvalidTab === true,
  };
}

/** legacyActivePanel: строка вида "multiide" (или объект с id). */
function sanitizeLegacy(value, validIds) {
  const raw =
    typeof value === "string" ? value : isObject(value) && typeof value.id === "string" ? value.id : "";
  const id = raw.trim();
  if (!id || !LEGACY_ID_RE.test(id)) return null;
  if (validIds && validIds.length && !validIds.includes(id)) return null;
  return id;
}

function createUiStateStore({ userDataPath, defaultId } = {}) {
  const root = typeof userDataPath === "string" && userDataPath ? userDataPath : process.cwd();
  const storeDefaultId =
    typeof defaultId === "string" && defaultId.trim() ? defaultId.trim() : FALLBACK_TAB_ID;
  const file = path.join(root, FILE_NAME);
  const backup = `${file}.bak`;
  // Известные id вкладок запоминаем из init — write() не пропустит мусор.
  let knownIds = null;

  function parseStrict(target) {
    const doc = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("bad-shape");
    return doc;
  }

  const tryParse = (target) => {
    try {
      return parseStrict(target);
    } catch {
      return null;
    }
  };

  /** основной → .bak → значения по умолчанию. */
  function load() {
    if (fs.existsSync(file)) {
      const main = tryParse(file);
      if (main) return { state: normalize(main, storeDefaultId), corrupt: false };
      return { state: normalize(tryParse(backup), storeDefaultId), corrupt: true };
    }
    return { state: normalize(tryParse(backup), storeDefaultId), corrupt: false };
  }

  function persist(state) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.existsSync(file)) {
        parseStrict(file);
        fs.copyFileSync(file, backup); // предыдущая версия → .bak
      }
    } catch {
      // Битый основной файл не затираем: сохраняем отдельной копией.
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* нечего */ }
    }
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeSync(fd, `${JSON.stringify(state, null, 2)}\n`, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    try {
      // Best-effort: fsync каталога, чтобы rename пережил потерю питания.
      const dirFd = fs.openSync(path.dirname(file), "r");
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      /* не все платформы разрешают fsync каталога */
    }
  }

  const read = () => load().state;

  function write(patch) {
    const source = isObject(patch) ? patch : {};
    const current = load().state;
    const nextId =
      typeof source.activeTabId === "string" ? source.activeTabId.trim() : current.activeTabId;
    if (!nextId) return { ok: false, error: "Не указана вкладка" };
    if (knownIds && !knownIds.includes(nextId)) return { ok: false, error: "Неизвестная вкладка" };
    const next = normalize(
      {
        ...current,
        activeTabId: nextId,
        tabOrder: Array.isArray(source.tabOrder) ? source.tabOrder : current.tabOrder,
        migration: isObject(source.migration)
          ? { ...current.migration, ...source.migration }
          : current.migration,
        notifiedInvalidTab:
          typeof source.notifiedInvalidTab === "boolean"
            ? source.notifiedInvalidTab
            : current.notifiedInvalidTab,
      },
      storeDefaultId
    );
    try {
      persist(next);
    } catch {
      return { ok: false, error: "Не удалось сохранить состояние вкладок" };
    }
    return { ok: true, activeTabId: next.activeTabId, state: next };
  }

  /** Идемпотентно: разовая миграция legacy, затем неизвестный id → defaultId. */
  function init(options = {}) {
    const source = isObject(options) ? options : {};
    const validIds = Array.isArray(source.validIds)
      ? source.validIds.filter((id) => typeof id === "string" && id.trim())
      : null;
    if (validIds && validIds.length) knownIds = validIds;
    const fallbackId =
      typeof source.defaultId === "string" && source.defaultId.trim()
        ? source.defaultId.trim()
        : storeDefaultId;

    const state = load().state;
    let migrated = false;
    let notifiedInvalidTab = false;
    let changed = false;

    if (!state.migration.at) {
      const legacy = sanitizeLegacy(source.legacyActivePanel, validIds);
      if (legacy) {
        state.activeTabId = legacy;
        migrated = true;
      }
      state.migration = { fromLocalStorage: migrated, at: nowIso() };
      changed = true;
    }
    if (validIds && validIds.length && !validIds.includes(state.activeTabId)) {
      state.activeTabId = validIds.includes(fallbackId) ? fallbackId : validIds[0];
      if (!state.notifiedInvalidTab) {
        state.notifiedInvalidTab = true;
        notifiedInvalidTab = true;
      }
      changed = true;
    }
    if (changed) {
      try {
        persist(state);
      } catch {
        // Ответ отдаём даже без записи: интерфейс должен открыться.
      }
    }
    return { ok: true, activeTabId: state.activeTabId, migrated, notifiedInvalidTab };
  }

  return { read, write, init };
}

module.exports = { createUiStateStore, SCHEMA_VERSION, FILE_NAME };
