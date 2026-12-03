/**
 * Dev Inspector — фоновые запуски.
 *
 * Запуск живёт в main-процессе и НЕ привязан к модалке: закрыли окно — работа
 * продолжается, прогресс копится здесь, в верхней панели видны счётчики
 * (оранжевый — работает, зелёный — завершено). Можно запустить второй запрос,
 * пока первый ещё идёт: у каждого свой requestId.
 */
import { useSyncExternalStore } from "react";
import type {
  DevInspectElement,
  DevInspectProgress,
  DevInspectRunInput,
  DevInspectRunResult,
  DevInspectSyntaxResult,
  DevInspectToolStep,
} from "./types";

export type DevInspectTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  steps?: DevInspectToolStep[];
  syntax?: DevInspectSyntaxResult[];
  failed?: boolean;
};

export type DevInspectJobStatus = "running" | "done" | "error" | "stopped";

/** Один инструментальный шаг живого прогресса (показывается в модалке). */
export type DevInspectLiveStep = {
  id: string;
  name: string;
  path: string;
  ok: boolean;
  error?: string;
};

export type DevInspectJob = {
  id: string;
  requestId: string;
  status: DevInspectJobStatus;
  target: "ide" | "web";
  /** Элемент, из которого запустили: по нему модалка находит «свои» запуски. */
  selector: string;
  title: string;
  instruction: string;
  model?: string;
  startedAt: number;
  finishedAt?: number;
  progressText: string;
  /** Номер текущего круга модели (для «думаю · шаг 7»). */
  step: number;
  /** Живая лента последних инструментов. */
  liveSteps: DevInspectLiveStep[];
  turns: DevInspectTurn[];
  steps: DevInspectToolStep[];
  changed: boolean;
  error?: string;
};

export type DevInspectJobsSnapshot = {
  jobs: DevInspectJob[];
  running: number;
  done: number;
};

const MAX_JOBS = 24;
const MAX_LIVE_STEPS = 8;
const TOOL_VERB: Record<string, string> = {
  read_file: "читаю",
  list_dir: "смотрю",
  edit_file: "правлю",
  create_file: "создаю",
  delete_file: "удаляю",
};

const jobs = new Map<string, DevInspectJob>();
const listeners = new Set<() => void>();
let seq = 0;
let progressBound = false;
let snapshot: DevInspectJobsSnapshot = { jobs: [], running: 0, done: 0 };

function sortJobs(list: DevInspectJob[]): DevInspectJob[] {
  return list.sort((a, b) => b.startedAt - a.startedAt);
}

function rebuild() {
  const all = sortJobs([...jobs.values()]);
  snapshot = {
    jobs: all,
    running: all.filter((job) => job.status === "running").length,
    done: all.filter((job) => job.status === "done").length,
  };
}

function emit() {
  rebuild();
  for (const listener of listeners) listener();
}

function trimJobs() {
  if (jobs.size <= MAX_JOBS) return;
  const finished = sortJobs([...jobs.values()]).filter((job) => job.status !== "running");
  for (const job of finished) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(job.id);
  }
}

function bindProgress() {
  if (progressBound || typeof window === "undefined") return;
  progressBound = true;
  window.lopster?.onDevInspectProgress?.((payload: DevInspectProgress) => {
    const job = [...jobs.values()].find((item) => item.requestId === payload.requestId);
    if (!job) return;
    if (payload.type === "start") {
      if (payload.model) job.model = payload.model;
      job.progressText = "готовлю запрос";
    } else if (payload.type === "thinking") {
      job.step = payload.step || job.step;
      // «думаю · шаг 7» — номер шага виден сразу, ещё до первого инструмента.
      job.progressText = job.step ? `шаг ${job.step}` : "думаю";
    } else if (payload.type === "tool") {
      const name = payload.name || "";
      const path = payload.path || "";
      job.liveSteps.push({
        id: `${job.id}-live-${job.liveSteps.length}-${Date.now()}`,
        name,
        path,
        ok: payload.ok !== false,
        error: payload.error || undefined,
      });
      if (job.liveSteps.length > MAX_LIVE_STEPS) {
        job.liveSteps.splice(0, job.liveSteps.length - MAX_LIVE_STEPS);
      }
      const verb = TOOL_VERB[name] || name;
      job.progressText = [job.step ? `шаг ${job.step}` : "", `${verb} ${path}`.trim()]
        .filter(Boolean)
        .join(" · ");
    } else if (payload.type === "retry") {
      job.progressText = job.step ? `шаг ${job.step} · повторяю запрос` : "повторяю запрос";
    } else if (payload.type === "done" || payload.type === "error") {
      job.progressText = "";
    }
    emit();
  });
}

function pushTurn(job: DevInspectJob, turn: Omit<DevInspectTurn, "id">) {
  seq += 1;
  job.turns.push({ id: `${job.id}-${seq}`, ...turn });
}

/** Запуск в фоне: промис не нужен, состояние приходит через подписку. */
export function startDevInspectJob(
  input: Omit<DevInspectRunInput, "requestId">,
  meta: { title: string }
): DevInspectJob {
  bindProgress();
  seq += 1;
  const requestId = `devinspect-${Date.now()}-${seq}`;
  const job: DevInspectJob = {
    id: requestId,
    requestId,
    status: "running",
    target: input.target === "web" ? "web" : "ide",
    selector: input.element?.selector || "",
    title: meta.title,
    instruction: input.instruction,
    model: input.modelId || undefined,
    startedAt: Date.now(),
    progressText: "готовлю запрос",
    step: 0,
    liveSteps: [],
    turns: [],
    steps: [],
    changed: false,
  };
  pushTurn(job, { role: "user", text: input.instruction });
  jobs.set(job.id, job);
  trimJobs();
  emit();

  void (async () => {
    try {
      const result: DevInspectRunResult | undefined = await window.lopster?.devInspectRun?.({ ...input, requestId });
      if (!result) {
        job.status = "error";
        job.error = "нет связи с процессом IDE";
        pushTurn(job, { role: "assistant", text: "Нет связи с процессом IDE.", failed: true });
      } else if (!result.ok) {
        const aborted = result.aborted === true;
        job.status = aborted ? "stopped" : "error";
        job.error = aborted ? "остановлено" : result.error || "не удалось выполнить";
        pushTurn(job, {
          role: "assistant",
          text: aborted ? "Остановлено." : job.error,
          failed: !aborted,
        });
      } else {
        job.status = "done";
        job.changed = result.changed !== false;
        job.steps = result.steps || [];
        pushTurn(job, {
          role: "assistant",
          text: result.summary || (job.changed ? "Готово." : "Правок не внесено."),
          steps: job.steps,
          syntax: result.syntax || [],
          failed: result.changed === false,
        });
      }
    } catch (error) {
      job.status = "error";
      job.error = error instanceof Error ? error.message : String(error);
      pushTurn(job, { role: "assistant", text: job.error, failed: true });
    } finally {
      job.finishedAt = Date.now();
      job.progressText = "";
      emit();
    }
  })();

  return job;
}

export async function stopDevInspectJob(jobId: string) {
  const job = jobs.get(jobId);
  if (!job || job.status !== "running") return;
  job.progressText = "останавливаю";
  emit();
  try {
    await window.lopster?.devInspectStop?.(job.requestId);
  } catch {
    /* остановка best-effort */
  }
}

function getSnapshot(): DevInspectJobsSnapshot {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDevInspectJobs(): DevInspectJobsSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Запуски, сделанные из конкретного элемента (для треда модалки). */
export function jobsForElement(all: DevInspectJob[], selector: string, target: "ide" | "web"): DevInspectJob[] {
  return all
    .filter((job) => job.selector === selector && job.target === target)
    .sort((a, b) => a.startedAt - b.startedAt);
}
