const fs = require("fs");
const path = require("path");

/** profile.json — ник, ссылки на ассеты, флаги, метаданные картинок.
 * Неизвестные поля проходят нормализацию и patch без потерь. Запись атомарная
 * (tmp → fsync → rename), предыдущая версия → .bak. Битый JSON не перезаписываем:
 * read() отдаёт readOnly, patch/set* — ошибку. */

const SCHEMA_VERSION = 1;
const FILE_NAME = "profile.json";
const NICK_RE = /^[A-Za-zА-Яа-яЁё0-9_]{1,24}$/;
const NICK_ERROR = "Только буквы, цифры и _, до 24 символов";
const CORRUPT_ERROR = "Файл повреждён, изменения не сохраняются";
const SAVE_ERROR = "Не удалось сохранить профиль";
const QUOTE_MAX = 160;
const QUOTE_ERROR = `Цитата — до ${QUOTE_MAX} символов в одну строку`;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const KINDS = ["avatar", "banner"];
const DEFAULT_FLAGS = { snow: true, reducedMotionOverride: false };
const DEFAULT_UI = { calendarPreset: "90d", defaultRangeDays: 7 };

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const toNumber = (value, fallback) =>
  Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;

const normalizeAssetId = (value) =>
  typeof value === "string" && ASSET_ID_RE.test(value) ? value : null;

function normalizeAssetMeta(assetId, raw) {
  if (!normalizeAssetId(assetId) || !isObject(raw) || !KINDS.includes(raw.kind)) return null;
  const ext = typeof raw.ext === "string" ? raw.ext.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const mime = typeof raw.mime === "string" ? raw.mime.trim() : "";
  if (!ext || !mime) return null;
  return {
    ...raw,
    kind: raw.kind,
    ext,
    mime,
    bytes: Math.round(toNumber(raw.bytes, 0)),
    width: Math.round(toNumber(raw.width, 0)),
    height: Math.round(toNumber(raw.height, 0)),
    frames: Math.max(1, Math.round(toNumber(raw.frames, 1))),
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : null,
  };
}

/** Полная нормализация документа: известные поля чинятся, неизвестные живут. */
function normalize(raw) {
  const source = isObject(raw) ? raw : {};
  const out = { ...source };
  out.schemaVersion = SCHEMA_VERSION;
  const nick = typeof source.nick === "string" ? source.nick.trim() : "";
  out.nick = NICK_RE.test(nick) ? nick : null;
  // Цитата под ником: одна строка, пробелы схлопнуты, пустая → null (в UI не рисуется).
  const quote = typeof source.quote === "string" ? source.quote.replace(/\s+/g, " ").trim() : "";
  out.quote = quote ? quote.slice(0, QUOTE_MAX) : null;
  out.avatarAssetId = normalizeAssetId(source.avatarAssetId);
  out.bannerAssetId = normalizeAssetId(source.bannerAssetId);

  const flags = isObject(source.flags) ? source.flags : {};
  out.flags = { ...flags };
  for (const key of Object.keys(DEFAULT_FLAGS)) {
    out.flags[key] = typeof flags[key] === "boolean" ? flags[key] : DEFAULT_FLAGS[key];
  }

  const ui = isObject(source.ui) ? source.ui : {};
  const preset =
    typeof ui.calendarPreset === "string" && ui.calendarPreset.trim()
      ? ui.calendarPreset.trim()
      : DEFAULT_UI.calendarPreset;
  const days = Math.round(toNumber(ui.defaultRangeDays, DEFAULT_UI.defaultRangeDays));
  out.ui = { ...ui, calendarPreset: preset, defaultRangeDays: days };

  const assets = isObject(source.assets) ? source.assets : {};
  out.assets = {};
  for (const id of Object.keys(assets)) {
    const meta = normalizeAssetMeta(id, assets[id]);
    if (meta) out.assets[id] = meta;
  }

  out.updatedAt = typeof source.updatedAt === "string" && source.updatedAt ? source.updatedAt : null;
  delete out.configured;
  return out;
}

const publicProfile = (doc) => ({ ...doc, configured: Boolean(doc.nick || doc.avatarAssetId || doc.bannerAssetId) });

function createProfileStore({ userDataPath } = {}) {
  const root = typeof userDataPath === "string" && userDataPath ? userDataPath : process.cwd();
  const file = path.join(root, FILE_NAME);
  const backup = `${file}.bak`;

  function parseStrict(target) {
    const doc = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!isObject(doc)) throw new Error("bad-shape");
    return doc;
  }

  /** основной → .bak → null; битый основной файл помечается readOnly. */
  function load() {
    const tryParse = (target) => {
      try { return parseStrict(target); } catch { return null; }
    };
    if (!fs.existsSync(file)) return { raw: tryParse(backup), readOnly: false };
    const main = tryParse(file);
    return { raw: main || tryParse(backup), readOnly: !main };
  }

  function read() {
    const loaded = load();
    return { profile: publicProfile(normalize(loaded.raw)), readOnly: loaded.readOnly };
  }

  function persist(doc) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      parseStrict(file);
      fs.copyFileSync(file, backup); // предыдущая версия → .bak
    } catch {
      /* файла нет или он битый: годный .bak не затираем */
    }
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeSync(fd, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    try {
      const dirFd = fs.openSync(path.dirname(file), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
    } catch {
      /* fsync каталога разрешён не везде */
    }
  }

  function patch(patchDoc) {
    const loaded = load();
    if (loaded.readOnly) return { ok: false, error: CORRUPT_ERROR };
    const source = isObject(patchDoc) ? patchDoc : {};
    const current = isObject(loaded.raw) ? loaded.raw : {};
    if ("nick" in source && source.nick != null) {
      const value = typeof source.nick === "string" ? source.nick.trim() : "";
      if (typeof source.nick !== "string" || (value && !NICK_RE.test(value))) {
        return { ok: false, error: NICK_ERROR };
      }
    }
    if ("quote" in source && source.quote != null) {
      if (typeof source.quote !== "string" || source.quote.replace(/\s+/g, " ").trim().length > QUOTE_MAX) {
        return { ok: false, error: QUOTE_ERROR };
      }
    }
    const merged = { ...current };
    for (const key of Object.keys(source)) {
      if (key === "schemaVersion" || key === "updatedAt" || key === "configured") continue;
      const value = source[key];
      if (key === "assets") merged.assets = isObject(value) ? value : {}; // замена: иначе не удалить
      else if (key === "flags" || key === "ui") {
        merged[key] = { ...(isObject(current[key]) ? current[key] : {}), ...(isObject(value) ? value : {}) };
      } else merged[key] = value;
    }
    merged.schemaVersion = SCHEMA_VERSION;
    merged.updatedAt = new Date().toISOString();
    const next = normalize(merged);
    try { persist(next); } catch { return { ok: false, error: SAVE_ERROR }; }
    return { ok: true, profile: publicProfile(next) };
  }

  function setNick(nick) {
    const value = typeof nick === "string" ? nick.trim() : nick === null ? "" : null;
    if (value === null) return { ok: false, error: NICK_ERROR };
    return patch({ nick: value || null });
  }

  function setFlags(flags) {
    const source = isObject(flags) ? flags : {};
    const next = { ...read().profile.flags };
    for (const key of Object.keys(source)) if (typeof source[key] === "boolean") next[key] = source[key];
    return patch({ flags: next });
  }

  /** Ассеты без записей указанного типа: на каждый тип хранится одна картинка. */
  function assetsWithout(assets, kind) {
    const out = {};
    for (const id of Object.keys(assets)) if (assets[id].kind !== kind) out[id] = assets[id];
    return out;
  }

  function setAssetRef(kind, assetId, meta) {
    if (!KINDS.includes(kind)) return { ok: false, error: "Неизвестный тип изображения" };
    if (!normalizeAssetId(assetId)) return { ok: false, error: "Некорректный идентификатор файла" };
    const asset = normalizeAssetMeta(assetId, { ...(isObject(meta) ? meta : {}), kind });
    if (!asset) return { ok: false, error: "Некорректные данные изображения" };
    const assets = { ...assetsWithout(read().profile.assets, kind), [assetId]: asset };
    const refKey = kind === "avatar" ? "avatarAssetId" : "bannerAssetId";
    return patch({ [refKey]: assetId, assets });
  }

  function clearAsset(kind) {
    if (!KINDS.includes(kind)) return { ok: false, error: "Неизвестный тип изображения" };
    const refKey = kind === "avatar" ? "avatarAssetId" : "bannerAssetId";
    return patch({ [refKey]: null, assets: assetsWithout(read().profile.assets, kind) });
  }

  return { read, patch, setNick, setFlags, setAssetRef, clearAsset };
}

module.exports = { createProfileStore, SCHEMA_VERSION, FILE_NAME, NICK_RE, KINDS };
