const fs = require("node:fs");
const path = require("node:path");

const MAX_RANGE_CHUNK = 2 * 1024 * 1024; // 2 MiB per 206 chunk for reliable Chromium streaming

const MIME_BY_EXT = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".ts": "video/mp2t",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

function studioMediaUrlFromPath(filePath) {
  const normalized = path.resolve(String(filePath || ""));
  return `studio-media://local/?path=${encodeURIComponent(normalized)}`;
}

async function readChunkBuffer(filePath, start, length) {
  const fh = await fs.promises.open(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return bytesRead === length ? buf : buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

function registerStudioMediaProtocol(protocol) {
  if (!protocol || typeof protocol.handle !== "function") return;

  protocol.handle("studio-media", async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get("path");
      if (!rawPath) {
        return new Response("Missing path", { status: 400 });
      }
      const filePath = path.resolve(rawPath);
      if (!fs.existsSync(filePath)) {
        return new Response("Not found", { status: 404 });
      }
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        return new Response("Not a file", { status: 400 });
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_BY_EXT[ext] || "application/octet-stream";
      const fileSize = stat.size;
      const rangeHeader = request.headers.get("range");

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        if (!match) {
          return new Response("Invalid Range", {
            status: 416,
            headers: { "Content-Range": `bytes */${fileSize}` },
          });
        }
        const start = match[1] ? Number(match[1]) : 0;
        const requestedEnd = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
        const end = Math.min(requestedEnd, start + MAX_RANGE_CHUNK - 1, fileSize - 1);

        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
          return new Response("Range Not Satisfiable", {
            status: 416,
            headers: { "Content-Range": `bytes */${fileSize}` },
          });
        }

        const chunkSize = end - start + 1;
        const buf = await readChunkBuffer(filePath, start, chunkSize);
        return new Response(buf, {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(buf.length),
            "Content-Range": `bytes ${start}-${start + buf.length - 1}/${fileSize}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
          },
        });
      }

      // Non-range request: serve small files directly, or cap/stream safely
      if (fileSize <= MAX_RANGE_CHUNK * 4) {
        const buf = await fs.promises.readFile(filePath);
        return new Response(buf, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(buf.length),
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
          },
        });
      }

      const buf = await readChunkBuffer(filePath, 0, Math.min(MAX_RANGE_CHUNK, fileSize));
      return new Response(buf, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(buf.length),
          "Content-Range": `bytes 0-${buf.length - 1}/${fileSize}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      return new Response(err?.message || "Media error", { status: 500 });
    }
  });
}

module.exports = {
  studioMediaUrlFromPath,
  registerStudioMediaProtocol,
};
