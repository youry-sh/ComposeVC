const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

/** Ассеты профиля (аватар/баннер): выбор файла, тип по magic-bytes, лимиты, ресайз и метаданные.
 * Файлы: <userData>/profile/assets/<assetId>.<ext>; наружу — только assetId и lopster-asset://<assetId>.
 * Запись: temp → rename, старый файл удаляется после успешного сохранения профиля. */

const KINDS = ["avatar", "banner"];
const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 МБ
const BANNER_MAX_BYTES = 8 * 1024 * 1024; // 8 МБ
const GIF_MAX_BYTES = 8 * 1024 * 1024; // 8 МиБ
const AVATAR_MAX_SIDE = 512;
const BANNER_MAX_SIDE = 1920;
const GIF_MAX_PAGES = 300, GIF_MAX_PIXELS = 40 * 1000 * 1000, GIF_MAX_FPS = 15;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const EXT = { png: "png", jpeg: "jpg", webp: "webp", gif: "gif" };

/** Тип по magic-bytes: расширению файла не доверяем. */
function detectType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  const head6 = buf.toString("ascii", 0, 6);
  if (head6 === "GIF87a" || head6 === "GIF89a") return "gif";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

let sharpModule; // sharp грузим лениво: без нативной сборки main не должен падать.
function getSharp() {
  if (sharpModule !== undefined) return sharpModule;
  try { sharpModule = require("sharp"); } catch { sharpModule = null; }
  return sharpModule;
}

/** electron.dialog; вне Electron (тесты) — null, без исключения. */
const getDialog = () => {
  try { return require("electron").dialog || null; } catch { return null; }
};

/** Красивый uuid; hex — запас для сборок без crypto.randomUUID. */
function newAssetId() {
  try { return crypto.randomUUID(); } catch { return crypto.randomBytes(16).toString("hex"); }
}

const toPublicAsset = (assetId, meta) => ({ url: `lopster-asset://${assetId}`, assetId,
  available: true, width: meta.width, height: meta.height, bytes: meta.bytes, mime: meta.mime });

/** PNG/JPEG/WebP: перекодирование без withMetadata вырезает EXIF/GPS. */
async function prepareStill(sharp, buffer, type, kind) {
  const meta = await sharp(buffer).metadata().catch(() => null);
  const width = Math.round(Number(meta && meta.width) || 0), height = Math.round(Number(meta && meta.height) || 0);
  if (!width || !height) return { ok: false, error: "Файл повреждён" };
  const limit = kind === "avatar" ? AVATAR_MAX_SIDE : BANNER_MAX_SIDE;
  let pipeline = sharp(buffer).rotate(); // rotate() применяет EXIF-ориентацию
  if (width > limit || height > limit) {
    pipeline = pipeline.resize({ width: limit, height: limit, fit: "inside", withoutEnlargement: true });
  }
  if (type === "png") pipeline = pipeline.png({ compressionLevel: 9 });
  else if (type === "webp") pipeline = pipeline.webp({ quality: 90 });
  else pipeline = pipeline.jpeg({ quality: 90, chromaSubsampling: "4:4:4" });
  const out = await pipeline.toBuffer({ resolveWithObject: true }).catch(() => null);
  const info = out && out.info;
  if (!info || !info.width || !info.height) return { ok: false, error: "Файл повреждён" };
  return { ok: true, data: out.data, ext: EXT[type], mime: MIME[type], width: info.width,
    height: info.height, frames: 1 };
}

/** GIF сохраняем как есть (перекодирование ломает тайминги, EXIF/GPS в GIF нет). */
async function prepareGif(sharp, buffer) {
  if (buffer.length > GIF_MAX_BYTES) return { ok: false, error: "Файл больше 8 МБ" };
  const meta = await sharp(buffer, { animated: true }).metadata().catch(() => null);
  const width = Math.round(Number(meta && meta.width) || 0), height = Math.round(Number(meta && meta.pageHeight) || Number(meta && meta.height) || 0);
  const pages = Math.max(1, Math.round(Number(meta && meta.pages) || 1));
  if (!width || !height) return { ok: false, error: "Файл повреждён" };
  if (width > BANNER_MAX_SIDE || height > BANNER_MAX_SIDE) return { ok: false, error: "Изображение больше 1920 px" };
  if (pages > GIF_MAX_PAGES) return { ok: false, error: "GIF больше 300 кадров" };
  // Суммарные пиксели: других текстов контракт не даёт, берём текст про 1920 px.
  if (width * height * pages > GIF_MAX_PIXELS) return { ok: false, error: "Изображение больше 1920 px" };
  const raw = meta && meta.delay;
  const delays = (Array.isArray(raw) ? raw : typeof raw === "number" ? [raw] : []).map(Number).filter((d) => d > 0);
  if (delays.length && 1000 / Math.min(...delays) > GIF_MAX_FPS) return { ok: false, error: "GIF быстрее 15 fps" };
  return { ok: true, data: buffer, ext: "gif", mime: "image/gif", width, height, frames: pages };
}

function createProfileAssets({ userDataPath, profileStore } = {}) {
  const root = typeof userDataPath === "string" && userDataPath ? userDataPath : process.cwd();
  const dir = path.join(root, "profile", "assets");
  const refKeyOf = (kind) => (kind === "avatar" ? "avatarAssetId" : "bannerAssetId");
  const ready = () => Boolean(profileStore && typeof profileStore.read === "function");
  const assetIdOf = (kind) => {
    const doc = ready() ? profileStore.read() : null;
    return doc && doc.profile ? doc.profile[refKeyOf(kind)] : null;
  };

  /** Внутренний резолв файла; наружу не отдаётся вместе с профилем. */
  function resolvePath(assetId) {
    if (typeof assetId !== "string" || !ASSET_ID_RE.test(assetId) || !ready()) return null;
    const doc = profileStore.read();
    const meta = doc && doc.profile && doc.profile.assets ? doc.profile.assets[assetId] : null;
    const ext = meta && typeof meta.ext === "string" ? meta.ext.toLowerCase() : "";
    if (!/^[a-z0-9]{2,5}$/.test(ext)) return null;
    const absPath = path.join(dir, `${assetId}.${ext}`);
    return fs.existsSync(absPath) ? { absPath, meta } : null;
  }

  /** Ошибка удаления старого файла только логируется: профиль уже сохранён. */
  async function removeQuietly(absPath) {
    if (!absPath) return;
    try { await fs.promises.rm(absPath, { force: true }); } catch (err) {
      console.error("[profileAssets] не удалить файл:", (err && err.message) || err);
    }
  }

  /** temp → fsync → rename, чтобы не оставить полузаписанный файл. */
  async function writeTempRename(absPath, data) {
    const tmp = path.join(dir, `.${path.basename(absPath)}.tmp-${crypto.randomBytes(4).toString("hex")}`);
    const handle = await fs.promises.open(tmp, "w");
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    try { await fs.promises.rename(tmp, absPath); } catch (err) {
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  async function pickAndSave({ kind, win } = {}) {
    if (!KINDS.includes(kind)) return { ok: false, error: "Неизвестный тип изображения" };
    if (!ready()) return { ok: false, error: "Хранилище профиля недоступно" };
    const dialog = getDialog();
    if (!dialog) return { ok: false, error: "Не удалось открыть диалог выбора файла" };
    const filters = [{ name: "Изображения", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }];
    const options = { title: kind === "avatar" ? "Выбрать аватар" : "Выбрать баннер", properties: ["openFile"], filters };
    let picked = null;
    try {
      picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    } catch {
      picked = await dialog.showOpenDialog(options).catch(() => null);
    }
    if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths.length) {
      return { ok: false, error: "cancelled" };
    }
    const file = picked.filePaths[0];
    const maxBytes = kind === "avatar" ? AVATAR_MAX_BYTES : BANNER_MAX_BYTES;
    const tooBig = kind === "avatar" ? "Аватар больше 2 МБ" : "Файл больше 8 МБ";
    let buffer = null;
    try {
      const stat = await fs.promises.stat(file);
      if (stat.size > maxBytes) return { ok: false, error: tooBig };
      buffer = await fs.promises.readFile(file);
    } catch { return { ok: false, error: "Файл не найден" }; }
    if (buffer.length > maxBytes) return { ok: false, error: tooBig };
    const type = detectType(buffer);
    if (!type) return { ok: false, error: "Файл не является изображением" };
    const sharp = getSharp();
    if (!sharp) return { ok: false, error: "Обработка изображений недоступна" };
    const prepared = type === "gif"
      ? await prepareGif(sharp, buffer)
      : await prepareStill(sharp, buffer, type, kind);
    if (!prepared.ok) return prepared;
    const assetId = newAssetId();
    const target = path.join(dir, `${assetId}.${prepared.ext}`);
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await writeTempRename(target, prepared.data);
    } catch {
      await fs.promises.rm(target, { force: true }).catch(() => {});
      return { ok: false, error: "Не удалось сохранить файл" };
    }
    const previousId = assetIdOf(kind);
    const previousFile = previousId ? resolvePath(previousId) : null; // до setAssetRef: он чистит мету
    const meta = { kind, ext: prepared.ext, mime: prepared.mime, bytes: prepared.data.length,
      width: prepared.width, height: prepared.height, frames: prepared.frames,
      createdAt: new Date().toISOString() };
    const saved = profileStore.setAssetRef(kind, assetId, meta);
    if (!saved || !saved.ok) {
      await removeQuietly(target);
      return { ok: false, error: (saved && saved.error) || "Не удалось сохранить профиль" };
    }
    if (previousId && previousId !== assetId) await removeQuietly(previousFile && previousFile.absPath);
    return { ok: true, asset: toPublicAsset(assetId, meta), profile: saved.profile };
  }

  async function clear(kind) {
    if (!KINDS.includes(kind)) return { ok: false, error: "Неизвестный тип изображения" };
    if (!ready()) return { ok: false, error: "Хранилище профиля недоступно" };
    const assetId = assetIdOf(kind);
    const found = assetId ? resolvePath(assetId) : null; // до clearAsset: мета ещё на месте
    const cleared = profileStore.clearAsset(kind);
    if (!cleared || !cleared.ok) {
      return { ok: false, error: (cleared && cleared.error) || "Не удалось сохранить профиль" };
    }
    if (found) await removeQuietly(found.absPath);
    return { ok: true, profile: cleared.profile };
  }
  return { pickAndSave, clear, resolvePath };
}

module.exports = { createProfileAssets, detectType, KINDS, ASSET_ID_RE };
