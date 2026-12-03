import type {
  ProviderConfig,
  RunnerJob,
  RunnerProgressPayload,
  RunnerReport,
  RunnerReportSummary,
} from "../../../types";
import type { ActionOutcome, ConfirmState, CreateInput, EditForm, EditorState, TrashRow } from "../runnerTypes";
import { clampRetries, nameFromPrompt, numberOrNull, plural, statusChipClass } from "../runnerViewHelpers";
import type { LooseBridge, SendRunnerReport } from "./props";


/**
 * `runner:trash:list`. `entries` — актуальное поле, `runners` — совместимое;
 * оба читаются как `unknown[]`, потому что форму записи решает main (M7).
 */
type TrashListReply = {
  ok?: boolean;
  entries?: unknown[];
  runners?: unknown[];
  error?: string;
};


/**
 * `runner:reports:get`. `full` — отдельный запрос полного текста (M10/A6):
 * первый экран обходится превью, полный текст подгружается по клику.
 */
async function fetchRunnerReport(
  runnerId: string,
  reportId: string,
  full = false
): Promise<RunnerReport> {
  const api = (typeof window === "undefined" ? null : window.lopster) as unknown as
    | LooseBridge
    | null;
  const method = api ? api.getRunnerReport : null;
  if (!api || typeof method !== "function") {
    throw new Error("Окно не подключено к главному процессу.");
  }
  const res = await (method as SendRunnerReport).call(
    api,
    runnerId,
    reportId,
    full ? { full: true } : undefined
  );
  if (res && res.ok === false) {
    throw new Error(String(res.error || "").trim() || "Отчёт недоступен.");
  }
  if (!res || !res.report) throw new Error("Отчёт недоступен.");
  return res.report;
}


/**
 * `NOT_FOUND` из main приходит и текстом, и полем `code` (M7/п.7).
 * `runnerActions` возвращает только текст (код в `{ok:false,error}` не сохраняется),
 * поэтому в тексте ловим и фразы main про отсутствующую запись корзины:
 * «Запись корзины «X» уже удалена», «В корзине нет записи «X»», «В корзине нет задачи «X»».
 */
function isNotFoundError(text: string): boolean {
  return /NOT_FOUND|not found|не найден|уже удален|already deleted|нет записи|нет задачи/i.test(
    String(text ?? "")
  );
}


/**
 * Запись корзины из `runner:trash:list`: `entryName` сохраняем (нужен hard-delete).
 * `id` — только из ответа main (`record.id`); регэксп по `entryName` — фолбэк для
 * старых ответов без поля `id` (тот же хвост, что `TRASH_ENTRY_SUFFIX_PATTERN` в main).
 */
function toTrashRow(raw: unknown): TrashRow | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const entryName = typeof record.entryName === "string" ? record.entryName.trim() : "";
  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId || entryName.replace(/-\d{6,}(?:-\d{1,3})?$/, "");
  if (!id) return null;
  const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : id;
  return {
    id,
    name,
    deletedAt: numberOrNull(record.deletedAt) ?? 0,
    reportCount: numberOrNull(record.reportCount) ?? 0,
    entryName: entryName || undefined,
  };
}
export { fetchRunnerReport, isNotFoundError, toTrashRow };
export type { TrashListReply };
