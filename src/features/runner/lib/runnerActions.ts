/**
 * src/features/runner/lib/runnerActions.ts
 *
 * Тонкая обёртка renderer-а над мостом Runner (spec D2).
 * Каждое действие = один вызов существующего `window.lopster.*` (IPC) плюс
 * нормализация ответа. Бизнес-логики здесь нет: единственная реализация
 * create/update/run/stop/delete(soft|hard)/restore/hide/unhide живёт в
 * `electron/runners/runnerActions.cjs` (main-процесс).
 *
 * Контракт результата у всех методов одинаковый:
 *   { ok: true,  data }  — IPC ответил `ok: true`; `data` — payload без `ok`/`error`.
 *   { ok: false, error } — IPC ответил `ok: false`, вызов бросил исключение или
 *                          метода нет в preload (старое окно). Никогда не бросает.
 */
import type { RunnerJob, RunnerReport, RunnerTrashEntry } from "../../../types";

/** Мост, объявленный в `src/types/global.d.ts` (`window.lopster`). */
type RunnerBridge = NonNullable<Window["lopster"]>;

/** Единый результат действия: либо данные, либо человекочитаемая причина. */
export type RunnerActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Вход создания ранера — берётся из сигнатуры preload, чтобы не дублировать форму. */
export type RunnerCreateInput = Parameters<RunnerBridge["createRunner"]>[0];
/** Патч обновления ранера — из сигнатуры preload. */
export type RunnerUpdatePatch = Parameters<RunnerBridge["updateRunner"]>[1];
/** Опции запуска — из сигнатуры preload. */
export type RunnerRunOptions = Parameters<RunnerBridge["runRunner"]>[1];

export type RunnerCreateResult = { runner?: RunnerJob };
export type RunnerUpdateResult = { runner?: RunnerJob };
export type RunnerRunResult = { queued?: boolean; status?: string; report?: RunnerReport };
export type RunnerRestoreResult = { runner?: RunnerJob; id?: string };
/** Ответ main без фиксированной схемы — вызывающий проверяет `ok`. */
export type RunnerBridgePayload = Record<string, unknown>;
export type RunnerLogsResult = { opened: boolean };

const NO_BRIDGE_ERROR =
  "Мост приложения недоступен: окно не подключено к main-процессу. Перезапустите приложение.";

/**
 * `runner:trash:list` может отдать список под любым из этих ключей — читаем все.
 * `entries` — актуальный ключ main (`runnerActionReply` разворачивает `{count,ttlDays,entries}`),
 * остальные оставлены для совместимости со старыми/альтернативными ответами.
 */
const TRASH_LIST_KEYS = ["entries", "runners", "items", "deleted"] as const;

function bridgeApi(): RunnerBridge | null {
  if (typeof window === "undefined") return null;
  const api = window.lopster;
  return api && typeof api === "object" ? api : null;
}

/** Метод моста по имени; `null`, если preload его не предоставляет. */
function methodOf(api: RunnerBridge, name: string): ((...args: unknown[]) => unknown) | null {
  const candidate = (api as unknown as Record<string, unknown>)[name];
  return typeof candidate === "function" ? (candidate as (...args: unknown[]) => unknown) : null;
}

function missingMessage(action: string): string {
  return `Действие недоступно: окно не предоставляет метод «${action}». Перезапустите приложение.`;
}

function toMessage(error: unknown): string {
  if (typeof error === "string") return error.trim();
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return "";
}

function toFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * `{ok, error}` → `{ok, data}` / `{ok:false, error}`.
 * Ответ без `ok` считается успешным (payload как есть), `null`/`undefined` — пустые данные.
 */
function normalize(raw: unknown, action: string): RunnerActionResult<Record<string, unknown>> {
  if (raw === undefined || raw === null) return { ok: true, data: {} };
  if (typeof raw !== "object") return { ok: true, data: { value: raw } };
  if (Array.isArray(raw)) return { ok: true, data: { items: raw } };

  const record = raw as Record<string, unknown>;
  if (record.ok === false) {
    return {
      ok: false,
      error: toMessage(record.error) || `Не удалось выполнить действие «${action}».`,
    };
  }

  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "ok" || key === "error") continue;
    data[key] = value;
  }
  return { ok: true, data };
}

/** Один вызов IPC с нормализацией; отсутствие метода и исключения — в `{ok:false,error}`. */
async function invoke<T>(action: string, args: unknown[]): Promise<RunnerActionResult<T>> {
  const api = bridgeApi();
  if (!api) return { ok: false, error: NO_BRIDGE_ERROR };

  const method = methodOf(api, action);
  if (!method) return { ok: false, error: missingMessage(action) };

  let raw: unknown;
  try {
    raw = await method.apply(api, args);
  } catch (error) {
    return { ok: false, error: toMessage(error) || `Не удалось выполнить действие «${action}».` };
  }
  return normalize(raw, action) as unknown as RunnerActionResult<T>;
}

// ---------------------------------------------------------------------------
// Раннеры
// ---------------------------------------------------------------------------

/** Создать ранер. `input` — та же форма, что у `window.lopster.createRunner`. */
export function createRunner(
  input: RunnerCreateInput
): Promise<RunnerActionResult<RunnerCreateResult>> {
  return invoke<RunnerCreateResult>("createRunner", [input ?? {}]);
}

/** Обновить ранер. `patch` — та же форма, что у `window.lopster.updateRunner`. */
export function updateRunner(
  id: string,
  patch: RunnerUpdatePatch
): Promise<RunnerActionResult<RunnerUpdateResult>> {
  return invoke<RunnerUpdateResult>("updateRunner", [id, patch ?? {}]);
}

/** Запустить ранер вручную. Повторный запуск активного ранера не создаёт второй ран (7.5). */
export function runRunner(
  id: string,
  opts?: RunnerRunOptions
): Promise<RunnerActionResult<RunnerRunResult>> {
  return invoke<RunnerRunResult>("runRunner", [id, opts ?? {}]);
}

/** Остановить активный ран (в отчёте это `interrupted` + "stopped by user", D3). */
export function stopRunner(id: string): Promise<RunnerActionResult<RunnerBridgePayload>> {
  return invoke<RunnerBridgePayload>("stopRunner", [id]);
}

/**
 * Удалить ранер. Без `opts` (или `{hard:false}`) — soft-delete в `runners/.trash`
 * (M7, старое поведение вызова сохраняется); `{hard:true}` — безвозвратно.
 * `entryName` (имя записи корзины `<id>-<ts>`) пробрасывается только вместе с `hard:true`,
 * чтобы main мог удалить именно эту запись корзины, а не искать её по id.
 */
export function deleteRunner(
  id: string,
  opts?: { hard?: boolean; entryName?: string }
): Promise<RunnerActionResult<RunnerBridgePayload>> {
  const hard = opts?.hard === true;
  if (!hard) return invoke<RunnerBridgePayload>("deleteRunner", [id]);

  const rawEntryName = opts?.entryName;
  const entryName = typeof rawEntryName === "string" ? rawEntryName.trim() : "";
  const payload: { hard: true; entryName?: string } = { hard: true };
  if (entryName) payload.entryName = entryName;
  return invoke<RunnerBridgePayload>("deleteRunner", [id, payload]);
}

/** Безвозвратное удаление (`deleteRunner(id, { hard: true })`) — только по второй кнопке. */
export function hardDeleteRunner(id: string): Promise<RunnerActionResult<RunnerBridgePayload>> {
  return invoke<RunnerBridgePayload>("deleteRunner", [id, { hard: true }]);
}

/**
 * Безвозвратно удалить запись корзины: `deleteRunner(id, {hard:true, entryName})`.
 * `entryName` берётся из `listDeletedRunners()` как есть; если main его не дал —
 * вызов уходит без него (main ищет запись по id), ничего не подставляем.
 */
export function hardDeleteTrash(entry: {
  entryName?: string;
  id: string;
}): Promise<RunnerActionResult<RunnerBridgePayload>> {
  const id = typeof entry?.id === "string" ? entry.id.trim() : "";
  if (!id) {
    return Promise.resolve({ ok: false, error: "Не указан идентификатор записи корзины." });
  }
  const entryName = typeof entry?.entryName === "string" ? entry.entryName.trim() : "";
  return deleteRunner(id, entryName ? { hard: true, entryName } : { hard: true });
}

/** Восстановить ранер из `.trash`; занятый id → отказ от main (D5). */
export function restoreRunner(id: string): Promise<RunnerActionResult<RunnerRestoreResult>> {
  return invoke<RunnerRestoreResult>("restoreRunner", [id]);
}

function toOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function toTrashEntry(raw: unknown): RunnerTrashEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!id) return null;
  const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : id;
  return {
    id,
    name,
    deletedAt: toFiniteNumber(record.deletedAt) ?? 0,
    reportCount: toFiniteNumber(record.reportCount) ?? toFiniteNumber(record.reports) ?? 0,
    // Только то, что реально отдал main: без `entryName` запись корзины не адресуема
    // для безвозвратного удаления, поэтому не синтезируем его из id.
    entryName: toOptionalString(record.entryName),
    expiresAt: toOptionalString(record.expiresAt) ?? toFiniteNumber(record.expiresAt) ?? undefined,
  };
}

/** Список недавно удалённых: `{id,name,deletedAt,reportCount,entryName?,expiresAt?}`, порядок — как отдал main. */
export async function listDeletedRunners(): Promise<RunnerActionResult<RunnerTrashEntry[]>> {
  const result = await invoke<Record<string, unknown>>("listDeletedRunners", []);
  if (!result.ok) return result;

  for (const key of TRASH_LIST_KEYS) {
    const value = result.data[key];
    if (Array.isArray(value)) {
      const entries: RunnerTrashEntry[] = [];
      for (const item of value) {
        const entry = toTrashEntry(item);
        if (entry) entries.push(entry);
      }
      return { ok: true, data: entries };
    }
  }
  // Пустая корзина — это не ошибка загрузки.
  return { ok: true, data: [] };
}

// ---------------------------------------------------------------------------
// Отчёты
// ---------------------------------------------------------------------------

/**
 * Скрыть отчёт (M8: удаление отчёта = `hidden:true`, файл на диске остаётся).
 * Если в preload ещё нет `hideRunnerReport`, используется старый канал
 * `deleteRunnerReport` — в main он тоже означает скрытие.
 */
export async function hideReport(
  runnerId: string,
  reportId: string
): Promise<RunnerActionResult<RunnerBridgePayload>> {
  const api = bridgeApi();
  if (!api) return { ok: false, error: NO_BRIDGE_ERROR };
  if (methodOf(api, "hideRunnerReport")) {
    return invoke<RunnerBridgePayload>("hideRunnerReport", [runnerId, reportId]);
  }
  if (methodOf(api, "deleteRunnerReport")) {
    return invoke<RunnerBridgePayload>("deleteRunnerReport", [runnerId, reportId]);
  }
  return { ok: false, error: missingMessage("hideRunnerReport") };
}

/** Вернуть скрытый отчёт в список (undo к `hideReport` / `runner:reports:unhide`). */
export function unhideReport(
  runnerId: string,
  reportId: string
): Promise<RunnerActionResult<RunnerBridgePayload>> {
  return invoke<RunnerBridgePayload>("unhideRunnerReport", [runnerId, reportId]);
}

// ---------------------------------------------------------------------------
// Логи
// ---------------------------------------------------------------------------

/**
 * D8: открыть `userData/runners` штатным механизмом ОС.
 * Абсолютный путь в renderer не возвращается — только факт открытия.
 */
export async function openLogs(): Promise<RunnerActionResult<RunnerLogsResult>> {
  const result = await invoke<Record<string, unknown>>("openRunnerLogs", []);
  if (!result.ok) return result;
  return { ok: true, data: { opened: result.data.opened !== false } };
}

/** Те же методы одним объектом — удобно подставлять в компоненты. */
export const runnerActions = Object.freeze({
  createRunner,
  updateRunner,
  runRunner,
  stopRunner,
  deleteRunner,
  hardDeleteRunner,
  hardDeleteTrash,
  restoreRunner,
  hideReport,
  unhideReport,
  listDeletedRunners,
  openLogs,
});
