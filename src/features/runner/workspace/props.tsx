import type {
  ProviderConfig,
  RunnerJob,
  RunnerProgressPayload,
  RunnerReport,
  RunnerReportSummary,
} from "../../../types";


type Props = {
  providerConfig: ProviderConfig;
  rootPath?: string | null;
  projectName?: string | null;
  onSendToRunner?: (runnerId: string) => void;
};



/** Ошибка загрузки списка/отчётов (M6): что не удалось и почему. */
type LoadError = { error: string; reason: string };


type ToastAction = { label: string; onClick: () => void };


type ToastState = {
  id: number;
  text: string;
  tone: "success" | "error";
  actions: ToastAction[];
  ttl: number;
} | null;


/** Живой снапшот `runner:progress` для одного ранера (M4). */
type ProgressEntry = {
  seq: number;
  /** `reportId` = id текущего рана: по нему строка отчёта сверяется с живым набором (M1). */
  reportId: string | null;
  status: string;
  startedAt: number | null;
  finishedAt: number | null;
  toolCount: number;
  lastToolName: string | null;
  attempt: number | null;
  /** Время последнего полученного события — по нему считаем «нет сигнала» (D1/M5). */
  lastEventAt: number;
  /** Кольцо последних 20 инструментов. */
  steps: string[];
};


/**
 * Каталог `reports/<id>/`, для которого нет файла задачи и записи в `.trash`
 * (M9/7.3): «N отчётов без задачи». Тело отчёта здесь не читается — только индекс.
 */
type ReportOwner = {
  id: string;
  count: number;
  /** Самый свежий отчёт каталога (для кнопки «Открыть»). */
  newest: RunnerReportSummary | null;
};


const STEP_RING = 20;

const PROGRESS_LIMIT = 60;

const STALE_MS = 30_000;

const STUCK_MS = 120_000;

const LAUNCH_FALLBACK_MS = 10_000;

const DELETE_TOAST_MS = 12_000;

/** M8/A16: жизнь тоста со скрытием отчёта (undo). */
const HIDE_TOAST_MS = 10_000;


/** Текст причины из любого вида ошибки (никогда не бросает). */
function reasonOf(error: unknown): string {
  if (typeof error === "string") return error.trim();
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return "";
}


/** `mm:ss` (или `h:mm:ss` после часа) для таймера живой строки (M5). */
function clock(ms?: number | null): string {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}


/** D5: main отказывает восстановлению, когда id уже занят. */
function isConflictError(text: string): boolean {
  return /conflict|занят|exists|already|уже есть/i.test(text);
}


/**
 * Мост, читаемый «свободно» (методы, которых нет в `global.d.ts`, и ответы без схемы).
 * Только для чтения/событий: изменяющие действия идут через `runnerActions`,
 * у которого один контракт аргументов (`hardDeleteTrash({ id, entryName })` и т. п.).
 */
type LooseBridge = Record<string, unknown>;


type SendRunnerReport = (
  this: LooseBridge,
  runnerId: string,
  reportId: string,
  opts?: { full?: boolean }
) => Promise<{ ok?: boolean; report?: RunnerReport; error?: string } | null>;
export { STEP_RING, PROGRESS_LIMIT, STALE_MS, STUCK_MS, LAUNCH_FALLBACK_MS, DELETE_TOAST_MS, HIDE_TOAST_MS, reasonOf, clock, isConflictError };
export type { Props, LoadError, ToastAction, ToastState, ProgressEntry, ReportOwner, LooseBridge, SendRunnerReport };
