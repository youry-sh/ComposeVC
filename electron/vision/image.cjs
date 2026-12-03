const fs = require("fs");
const path = require("path");

/**
 * Image helpers for the vision tool and tool-result attachments.
 *
 * Electron's nativeImage downscales PNG/JPEG before sending to a provider, so a
 * 1600×1000 render does not consume 32 MiB of base64 context. When
 * nativeImage is unavailable (plain Node diagnostics), the raw file is used.
 */

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

// Return the MIME type from the file signature (the real format), not the name.
function sniffMime(buffer) {
  if (!buffer || buffer.length < 4) return "";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  if (buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (buffer.subarray(0, 2).toString("latin1") === "BM") return "image/bmp";
  if (buffer.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("latin1");
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  if ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a) || (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[3] === 0x2a)) {
    return "image/tiff";
  }
  return "";
}

function mimeFor(filePath, buffer) {
  // Bytes win over the extension: a renamed/unknown file must not be sent as PNG.
  return sniffMime(buffer) || MIME_BY_EXT[path.extname(String(filePath || "")).toLowerCase()] || "image/png";
}

function toDataUrl(buffer, mimeType) {
  return `data:${mimeType || "image/png"};base64,${buffer.toString("base64")}`;
}

async function fileToDataUrl(filePath, { maxSize = 1280, maxBytes = 40 * 1024 * 1024 } = {}) {
  const target = String(filePath || "").trim();
  if (!target) throw new Error("Не указан путь к изображению.");
  const stat = await fs.promises.stat(target).catch(() => null);
  if (!stat || !stat.isFile()) throw new Error(`Изображение не найдено: ${target}`);
  if (stat.size > maxBytes) throw new Error(`Изображение слишком большое (${Math.round(stat.size / 1048576)} МБ).`);

  try {
    const { nativeImage } = require("electron");
    if (nativeImage) {
      let image = nativeImage.createFromPath(target);
      if (image && !image.isEmpty()) {
        const size = image.getSize();
        const original = { width: size.width, height: size.height };
        const limit = Math.max(320, Math.min(4096, Number(maxSize) || 1280));
        if (Math.max(size.width, size.height) > limit) {
          const scale = limit / Math.max(size.width, size.height);
          image = image.resize({
            width: Math.max(1, Math.round(size.width * scale)),
            height: Math.max(1, Math.round(size.height * scale)),
            quality: "good",
          });
        }
        let buffer = image.toPNG();
        let mimeType = "image/png";
        if (buffer.length > 2_600_000) {
          buffer = image.toJPEG(82);
          mimeType = "image/jpeg";
        }
        const scaled = image.getSize();
        return {
          dataUrl: toDataUrl(buffer, mimeType),
          mimeType,
          bytes: buffer.length,
          width: scaled.width,
          height: scaled.height,
          originalWidth: original.width,
          originalHeight: original.height,
          path: target,
        };
      }
    }
  } catch {
    /* Electron is unavailable (tests) or the file cannot be decoded. */
  }

  const buffer = await fs.promises.readFile(target);
  const mimeType = mimeFor(target, buffer);
  return {
    dataUrl: toDataUrl(buffer, mimeType),
    mimeType,
    bytes: buffer.length,
    width: 0,
    height: 0,
    path: target,
  };
}

const TILE_NAMES = ["лево-верх", "право-верх", "лево-низ", "право-низ"];

/**
 * "Magnifier" crops for detail inspection: the full-resolution image is cut into a
 * grid×grid set of overlapping tiles, each downscaled to maxSize. A 4K screenshot
 * downscaled to 2048 loses 1–2px misalignments and small text; the tiles keep
 * them at (close to) native resolution. Returns [] when nativeImage is unavailable
 * or the image is too small for tiling to add anything.
 */
async function fileToTiles(filePath, { grid = 2, maxSize = 1600, overlap = 0.08, minSide = 1000 } = {}) {
  try {
    const { nativeImage } = require("electron");
    if (!nativeImage) return [];
    const image = nativeImage.createFromPath(String(filePath || ""));
    if (!image || image.isEmpty()) return [];
    const { width, height } = image.getSize();
    if (Math.max(width, height) < minSide) return [];
    const n = Math.max(2, Math.min(3, Math.round(grid) || 2));
    const cellW = width / n;
    const cellH = height / n;
    const padW = Math.round(cellW * overlap);
    const padH = Math.round(cellH * overlap);
    const tiles = [];
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) {
        const x = Math.max(0, Math.round(col * cellW) - padW);
        const y = Math.max(0, Math.round(row * cellH) - padH);
        const right = Math.min(width, Math.round((col + 1) * cellW) + padW);
        const bottom = Math.min(height, Math.round((row + 1) * cellH) + padH);
        let tile = image.crop({ x, y, width: right - x, height: bottom - y });
        const side = Math.max(right - x, bottom - y);
        if (side > maxSize) {
          const scale = maxSize / side;
          tile = tile.resize({
            width: Math.max(1, Math.round((right - x) * scale)),
            height: Math.max(1, Math.round((bottom - y) * scale)),
            quality: "best",
          });
        }
        let buffer = tile.toPNG();
        let mimeType = "image/png";
        if (buffer.length > 2_600_000) {
          buffer = tile.toJPEG(88);
          mimeType = "image/jpeg";
        }
        const label = n === 2 ? TILE_NAMES[row * 2 + col] : `ряд ${row + 1}, столбец ${col + 1}`;
        tiles.push({
          dataUrl: toDataUrl(buffer, mimeType),
          mimeType,
          bytes: buffer.length,
          label,
          // Region of the ORIGINAL image in percent, so findings map back to the full frame.
          region: {
            left: Math.round((x / width) * 100),
            top: Math.round((y / height) * 100),
            right: Math.round((right / width) * 100),
            bottom: Math.round((bottom / height) * 100),
          },
        });
      }
    }
    return tiles;
  } catch {
    return [];
  }
}

module.exports = {
  MIME_BY_EXT,
  fileToTiles,
  mimeFor,
  toDataUrl,
  fileToDataUrl,
};
