const { path, store } = require("./00-requires.cjs");
const { errorResult, activeJobs, skillError, fsp, MAX_FILE_BYTES, okResult, errorFromException } = require("./fsp.cjs");
const { realDirOrThrow, assertInsideRoot, lstatOrNull } = require("./require-user-data.cjs");
const { normalizeJobId } = require("./acquire-slug-lock.cjs");
const { safeSubpath } = require("./is-insecure-http-url.cjs");


/* ------------------------------------------------------------ preview file */

/** `skills:previewFile` — full text of one quarantine file (≤ 2 MB, M7/M10). */
async function previewFile(input = {}) {
  const options = input && typeof input === "object" ? input : {};
  const jobId = normalizeJobId(options.jobId);
  if (!jobId) {
    return errorResult("NOT_FOUND", "Не указан jobId установки", {
      field: "jobId",
      value: String(options.jobId == null ? "" : options.jobId),
      reason: "invalid-job-id",
    });
  }
  const job = activeJobs.get(jobId);
  if (!job) {
    return errorResult("NOT_FOUND", `Задача установки "${jobId}" не найдена`, {
      field: "jobId",
      value: jobId,
      reason: "unknown-job",
    });
  }
  if (!job.skillDir) {
    return errorResult("NOT_FOUND", "Навык ещё не подготовлен", {
      field: "jobId",
      value: jobId,
      reason: "not-ready",
    });
  }

  const safe = safeSubpath(options.relPath);
  if (!safe.ok || !safe.rel) {
    return errorResult(
      "INVALID_PATH",
      safe.ok ? "Укажите файл внутри навыка" : safe.error || "Недопустимый путь файла",
      {
        field: "relPath",
        value: String(options.relPath == null ? "" : options.relPath),
        expected: "относительный путь к файлу внутри навыка",
      }
    );
  }

  try {
    const rootReal = await realDirOrThrow(job.skillDir, "Папка навыка не найдена");
    const abs = path.resolve(rootReal, ...safe.rel.split("/"));
    if (abs === rootReal) throw skillError("INVALID_PATH", "Нужен файл, а не корень навыка", {
      field: "relPath",
      value: safe.rel,
    });
    assertInsideRoot(rootReal, abs, { field: "relPath", value: safe.rel });

    const stats = await lstatOrNull(abs);
    if (!stats) {
      throw skillError("NOT_FOUND", `Файл не найден: ${safe.rel}`, {
        field: "relPath",
        value: safe.rel,
      });
    }
    if (stats.isSymbolicLink()) {
      throw skillError("INVALID_PATH", `Символическая ссылка запрещена: ${safe.rel}`, {
        field: "relPath",
        value: safe.rel,
        expected: "обычный файл",
      });
    }
    if (!stats.isFile()) {
      throw skillError("INVALID_PATH", `Ожидался файл: ${safe.rel}`, {
        field: "relPath",
        value: safe.rel,
        expected: "файл",
      });
    }
    // A symlinked parent must not smuggle the read outside the skill folder.
    const real = await fsp.realpath(abs);
    assertInsideRoot(rootReal, real, { field: "relPath", value: safe.rel });
    if (stats.size > MAX_FILE_BYTES) {
      throw skillError("TOO_BIG", `Файл больше ${store.formatBytes(MAX_FILE_BYTES)}`, {
        field: "relPath",
        value: stats.size,
        expected: MAX_FILE_BYTES,
      });
    }

    const text = await fsp.readFile(real, "utf8");
    return okResult({ text, totalChars: text.length, truncated: false });
  } catch (error) {
    return errorFromException(error, "IO_ERROR");
  }
}


/* ------------------------------------------------------------------ sweep */

function defaultSweepLog(line) {
  try {
    console.log(line);
  } catch {
    /* logging must never break the startup sweep */
  }
}
module.exports = { previewFile, defaultSweepLog };
