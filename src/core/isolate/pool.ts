import { KernelError } from "../errors";
import type { IsolateApi, IsolateRunOptions, IsolateStats } from "../types";
import type { IsolateResponse } from "./protocol";
import { taskPaths, taskKeys } from "./tasks";

/**
 * Пул изолированных вычислений.
 *
 * Тяжёлая работа уходит из потока UI в отдельный worker. Пул сам поднимает и
 * перезапускает worker'ы, ограничивает параллелизм, держит очередь, следит за
 * таймаутами и никогда не роняет приложение: упавшая задача — это rejection,
 * а не мёртвый интерфейс.
 */

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_WORKERS = 4;

interface Job {
  id: number;
  task: string;
  payload: unknown;
  transfer?: Transferable[];
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  startedAt: number;
  timeoutMs: number;
  timer: number | null;
  slot: WorkerSlot | null;
  done: boolean;
}

interface WorkerSlot {
  worker: Worker;
  job: Job | null;
  ready: boolean;
}

interface PoolOptions {
  concurrency?: number;
  /** Уведомление ядра: статистика пула изменилась. */
  onChange?: () => void;
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class IsolatePool implements IsolateApi {
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: Job[] = [];
  private readonly onChange: () => void;
  private readonly concurrency: number;
  private readonly supported: boolean;
  private sequence = 0;
  private completed = 0;
  private failed = 0;
  private totalMs = 0;
  private lastMs = 0;
  private lastTask: string | null = null;
  private disposed = false;
  private warnedInline = false;

  constructor(options: PoolOptions = {}) {
    const hardware =
      typeof navigator !== "undefined" && Number(navigator.hardwareConcurrency)
        ? Number(navigator.hardwareConcurrency)
        : 4;
    const requested = options.concurrency ?? Math.max(2, hardware - 1);
    this.concurrency = Math.max(1, Math.min(MAX_WORKERS, requested));
    this.supported = typeof Worker !== "undefined";
    this.onChange = options.onChange ?? (() => undefined);
  }

  tasks(): string[] {
    return taskKeys();
  }

  run<T = unknown>(task: string, payload?: unknown, options?: IsolateRunOptions): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new KernelError("isolate-unavailable", "Пул изоляции уже остановлен"));
    }
    if (!taskPaths().has(task)) {
      return Promise.reject(new KernelError("isolate-failed", `Задача "${task}" не зарегистрирована`));
    }
    if (!this.supported) return this.runInline<T>(task, payload);

    const timeoutMs =
      options?.timeoutMs && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TIMEOUT_MS;

    return new Promise<T>((resolve, reject) => {
      const job: Job = {
        id: (this.sequence += 1),
        task,
        payload,
        transfer: options?.transfer,
        resolve: resolve as (value: unknown) => void,
        reject,
        startedAt: 0,
        // Таймаут отсчитывается с момента, когда задача реально попала в worker.
        timeoutMs,
        timer: null,
        slot: null,
        done: false,
      };
      this.queue.push(job);
      this.pump();
    });
  }

  stats(): IsolateStats {
    return {
      supported: this.supported,
      concurrency: this.concurrency,
      workers: this.slots.length,
      busy: this.slots.filter((slot) => slot.job !== null).length,
      queued: this.queue.length,
      completed: this.completed,
      failed: this.failed,
      avgMs: this.completed > 0 ? Math.round(this.totalMs / this.completed) : 0,
      lastMs: Math.round(this.lastMs),
      lastTask: this.lastTask,
    };
  }

  prewarm(count = this.concurrency): void {
    if (this.disposed || !this.supported) return;
    const target = Math.max(1, Math.min(this.concurrency, Math.floor(count) || 1));
    while (this.slots.length < target) this.spawn();
    this.onChange();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const reason = new KernelError("isolate-unavailable", "Пул изоляции остановлен");
    for (const job of [...this.queue]) this.rejectJob(job, reason);
    this.queue.length = 0;
    for (const slot of [...this.slots]) this.kill(slot, reason);
    this.slots.length = 0;
    this.onChange();
  }

  // ── внутреннее ──────────────────────────────────────────────────────────

  private spawn(): WorkerSlot {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const slot: WorkerSlot = { worker, job: null, ready: false };
    worker.onmessage = (event: MessageEvent<IsolateResponse>) => this.handleMessage(slot, event.data);
    worker.onerror = (event: ErrorEvent) => this.handleCrash(slot, event.message || "Worker crashed");
    worker.onmessageerror = () => this.handleCrash(slot, "Worker message deserialization failed");
    this.slots.push(slot);
    return slot;
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.queue.length > 0) {
      let slot = this.slots.find((candidate) => candidate.job === null);
      if (!slot) {
        if (this.slots.length >= this.concurrency) return;
        slot = this.spawn();
      }
      const job = this.queue.shift();
      if (!job) return;
      this.dispatch(slot, job);
    }
  }

  private dispatch(slot: WorkerSlot, job: Job): void {
    job.slot = slot;
    job.startedAt = now();
    slot.job = job;
    const timeoutMs = job.timeoutMs;
    job.timer = window.setTimeout(() => {
      if (job.done) return;
      // Зависшую задачу нельзя «отменить» внутри worker — убиваем worker целиком.
      this.rejectJob(job, new KernelError("isolate-timeout", `Задача "${job.task}" не уложилась в ${timeoutMs} мс`));
      this.kill(slot, null);
      this.pump();
      this.onChange();
    }, timeoutMs);
    try {
      slot.worker.postMessage(
        { kind: "run", id: job.id, task: job.task, payload: job.payload },
        job.transfer ?? []
      );
    } catch (error) {
      this.rejectJob(
        job,
        error instanceof Error ? error : new KernelError("isolate-failed", "Не удалось отправить задачу в worker")
      );
      this.kill(slot, null);
      this.pump();
    }
    this.onChange();
  }

  private handleMessage(slot: WorkerSlot, message: IsolateResponse): void {
    if (!message || typeof message !== "object") return;
    if (message.kind === "ready") {
      slot.ready = true;
      return;
    }
    if (message.kind !== "result") return;
    const job = slot.job;
    if (!job || job.id !== message.id || job.done) return;
    this.finish(job);
    const elapsed = message.ms >= 0 ? message.ms : now() - job.startedAt;
    if (message.ok) {
      this.completed += 1;
      this.totalMs += elapsed;
      this.lastMs = elapsed;
      this.lastTask = job.task;
      job.resolve(message.result);
    } else {
      this.failed += 1;
      job.reject(
        new KernelError("isolate-failed", message.error?.message || `Задача "${job.task}" завершилась ошибкой`)
      );
    }
    slot.job = null;
    this.pump();
    this.onChange();
  }

  private handleCrash(slot: WorkerSlot, message: string): void {
    const job = slot.job;
    this.kill(slot, null);
    if (job && !job.done) {
      this.failed += 1;
      this.rejectJob(job, new KernelError("isolate-failed", message));
    }
    this.pump();
    this.onChange();
  }

  private rejectJob(job: Job, reason: unknown): void {
    if (job.done) return;
    job.done = true;
    if (job.timer !== null) {
      window.clearTimeout(job.timer);
      job.timer = null;
    }
    const queuedAt = this.queue.indexOf(job);
    if (queuedAt >= 0) this.queue.splice(queuedAt, 1);
    if (job.slot && job.slot.job === job) job.slot.job = null;
    job.reject(reason);
  }

  private finish(job: Job): void {
    job.done = true;
    if (job.timer !== null) {
      window.clearTimeout(job.timer);
      job.timer = null;
    }
  }

  private kill(slot: WorkerSlot, reason: unknown): void {
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
    const job = slot.job;
    slot.job = null;
    try {
      slot.worker.terminate();
    } catch {
      /* worker уже мёртв */
    }
    if (job && !job.done && reason) this.rejectJob(job, reason);
  }

  /**
   * Web Worker недоступен (web-превью, тесты): задача выполняется в основном
   * потоке. Это сознательный fallback — лучше медленно, чем упасть.
   */
  private async runInline<T>(task: string, payload: unknown): Promise<T> {
    if (!this.warnedInline) {
      this.warnedInline = true;
      console.warn("[kernel] Web Worker недоступен — изолированная задача выполняется в основном потоке");
    }
    const loader = taskPaths().get(task);
    if (!loader) throw new KernelError("isolate-failed", `Задача "${task}" не зарегистрирована`);
    const mod = (await loader()) as { default?: unknown };
    const handler = mod && typeof mod === "object" ? mod.default : mod;
    if (typeof handler !== "function") {
      throw new KernelError("isolate-failed", `Задача "${task}" не экспортирует функцию`);
    }
    try {
      return (await (handler as (input: unknown) => unknown | Promise<unknown>)(payload)) as T;
    } catch (error) {
      this.failed += 1;
      throw error instanceof KernelError
        ? error
        : new KernelError("isolate-failed", error instanceof Error ? error.message : "Ошибка изолированной задачи");
    }
  }
}
