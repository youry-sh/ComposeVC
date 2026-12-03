import type { RunnerReport } from "../../types";
import { formatDuration, formatWhen, statusLabel } from "./lib/runnerFormat";
import { numberOrNull } from "./runnerViewHelpers";

/** M10: сколько символов текста отчёта показывает первый экран. */
export const REPORT_PREVIEW_CHARS = 20_000;
/** M10: размер чанка при рендере полного текста. */
const REPORT_CHUNK_CHARS = 25_000;
/** M10: больше 250 шагов инструментов не показываем (и не хранят в отчёте). */
export const REPORT_STEPS_MAX = 250;
/** M10: сколько строк запроса видно до «Развернуть». */
export const PROMPT_LINES = 4;

/** Последний сегмент пути — им заменяются абсолютные пути в `.txt` (M14/A10). */
function baseNameOf(pathLike: string): string {
  const cleaned = String(pathLike).replace(/[.,;:]+$/, "");
  const parts = cleaned.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : cleaned;
}

/**
 * M14/A10 — только для скачиваемого `.txt`: секреты → `***`,
 * абсолютные пути (`/home/...`, `C:\...`, `userData/...`) → basename.
 */
export function sanitizeReportText(raw: string): string {
  let out = String(raw ?? "");
  out = out.replace(/sk-[A-Za-z0-9_\-]{8,}/g, "***");
  out = out.replace(
    /((?:token|password|passwd|secret|api[_-]?key|apikey)["']?\s*[:=]\s*)(["']?)([^\s"',;}]+)/gi,
    (_match, prefix: string, quote: string) => `${prefix}${quote}***`
  );
  // userData-относительные пути и абсолютные пути Windows.
  out = out.replace(/\buserData[\\/][^\s"'`;,)]+/g, (match) => baseNameOf(match));
  out = out.replace(/\b[A-Za-z]:[\\/][^\s"'`;,)]+/g, (match) => baseNameOf(match));
  // POSIX-пути от известных корней.
  out = out.replace(
    /\/(?:home|Users|root|tmp|var|etc|opt|mnt|media|srv|private|usr)\/[^\s"'`;,)]+/g,
    (match) => baseNameOf(match)
  );
  return out;
}

/** Текст чанками: один inline-фрагмент на чанк вместо одного текстового узла на 150 000 символов (M10). */
export function chunkText(text: string, size = REPORT_CHUNK_CHARS): string[] {
  const value = String(text ?? "");
  if (!value) return [];
  const step = Math.max(1, Math.floor(size));
  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += step) {
    chunks.push(value.slice(index, index + step));
  }
  return chunks;
}

/**
 * Сколько символов в тексте отчёта. Main может отдать превью и явную длину
 * (`textLength`/`textTotal` — аддитивные поля), иначе считаем по самому тексту.
 */
export function reportTextTotal(report: RunnerReport | null): number {
  if (!report) return 0;
  const loose = report as RunnerReport & { textLength?: unknown; textTotal?: unknown };
  const declared = numberOrNull(loose.textLength) ?? numberOrNull(loose.textTotal) ?? 0;
  const length = String(report.text ?? "").length;
  return Math.max(declared, length);
}

/** `runner-report-<имя>-<дата>.txt`; в имени нет абсолютных путей (A10). */
export function reportFileName(report: RunnerReport): string {
  const slug = String(report.runnerName || report.runnerId || "report")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  let stamp = "report";
  if (report.startedAt) {
    try {
      stamp = new Date(report.startedAt).toISOString().slice(0, 10);
    } catch {
      stamp = "report";
    }
  }
  return `runner-report-${slug || "report"}-${stamp}.txt`;
}

/** Содержимое `.txt`: вердикт, запрос, сводка, ошибка, текст (M14). */
export function buildReportFile(report: RunnerReport, text: string): string {
  const attempt = numberOrNull(report.attempt) ?? 1;
  const steps = Array.isArray(report.toolSteps) ? report.toolSteps.length : 0;
  const toolCount = numberOrNull(report.toolCount) ?? steps;
  const duration =
    report.finishedAt && report.startedAt
      ? formatDuration(report.finishedAt - report.startedAt)
      : numberOrNull(report.durationMs) != null
        ? formatDuration(Number(report.durationMs))
        : "—";
  const lines: string[] = [
    `Ранер: ${report.runnerName || report.runnerId || "—"}`,
    `Отчёт: ${report.id}`,
    `Статус: ${statusLabel(report.status)}`,
    `Начало: ${formatWhen(report.startedAt)}`,
    `Конец: ${formatWhen(report.finishedAt)}`,
    `Длительность: ${duration}`,
    `Модель: ${report.modelName || report.modelId || "—"}`,
    `Попытка: ${attempt}`,
    `Инструментов: ${toolCount}`,
  ];
  if (report.error) lines.push("", "=== Ошибка ===", String(report.error));
  if (report.summary) lines.push("", "=== Сводка ===", String(report.summary));
  if (String(report.prompt ?? "").trim()) lines.push("", "=== Запрос ===", String(report.prompt));
  lines.push("", "=== Текст ===", text || "(пусто)");
  if (steps > 0 && Array.isArray(report.toolSteps)) {
    lines.push("", `=== Инструменты (${steps}) ===`);
    for (const step of report.toolSteps) {
      const mark = step.ok === false || step.error ? "!" : "·";
      const label = step.label ? ` — ${step.label}` : "";
      const failure = step.error ? ` :: ${step.error}` : "";
      lines.push(`${mark} ${step.name || step.type || "шаг"}${label}${failure}`);
    }
  }
  return lines.join("\n");
}

/**
 * Сохранение файла: штатный механизм Chromium/Electron — Blob + `<a download>`
 * (в Electron это системный диалог сохранения). Отдельного IPC «сохранить текст»
 * в preload/main нет, поэтому новый канал не вводим.
 */
export function downloadTextFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4_000);
  }
}
