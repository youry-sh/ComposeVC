import { discoverManifests } from "./discovery";
import { Emitter } from "./emitter";
import { KernelError, toKernelError, type KernelErrorCode } from "./errors";
import { findCycle } from "./graph";
import { IsolatePool } from "./isolate/pool";
import {
  createBridgeStorage,
  normalizeSettings,
  type KernelSettings,
  type KernelStorage,
} from "./storage";
import type {
  Disposer,
  FaultPhase,
  IsolateApi,
  KernelApi,
  KernelLogEntry,
  KernelSnapshot,
  ModuleContext,
  ModuleFault,
  ModuleId,
  ModuleLifecycle,
  ModuleManifest,
  ModuleRecord,
  ModuleState,
  ModuleView,
} from "./types";

/**
 * Ядро ComposeVC.
 *
 * Единственная точка, которая знает жизненный цикл функциональных блоков:
 * регистрация → ленивая загрузка → активация → приостановка → dispose.
 * Ядро не импортирует ни одного модуля статически: манифесты приходят из
 * автодискавери, код и UI — через динамические import, тяжёлые вычисления —
 * через изолированный пул.
 *
 * Добавление возможности = новый каталог `src/modules/<id>/`. Этот файл при
 * этом не меняется.
 */

const KERNEL_VERSION = "1.0.0";
const LOAD_TIMEOUT_MS = 20_000;
const MAX_FAULTS = 40;
const MAX_LOG = 400;
const MODULE_ID = /^[a-z][a-z0-9-]{0,63}$/i;

const PHASE_CODE: Record<FaultPhase, KernelErrorCode> = {
  register: "manifest-invalid",
  load: "load-failed",
  activate: "activate-failed",
  suspend: "activate-failed",
  dispose: "activate-failed",
  view: "load-failed",
  render: "activate-failed",
  isolate: "isolate-failed",
  storage: "storage-failed",
};

interface Entry {
  manifest: ModuleManifest;
  state: ModuleState;
  enabled: boolean;
  refs: number;
  lifecycle: ModuleLifecycle | null;
  view: ModuleView | null;
  viewPromise: Promise<ModuleView> | null;
  loadMs: number | null;
  activateMs: number | null;
  error: ModuleFault | null;
  disposers: Disposer[];
  capabilities: string[];
  /** Зависимости текущей активации — освобождаются ровно один раз. */
  activeDeps: ModuleId[];
  context: ModuleContext | null;
  lock: Promise<void>;
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
const round = (value: number): number => Math.max(0, Math.round(value));

function safeJson(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text && text.length > 400 ? `${text.slice(0, 397)}…` : text ?? "";
  } catch {
    return "[unserializable]";
  }
}

export class Kernel implements KernelApi {
  readonly version = KERNEL_VERSION;
  readonly isolate: IsolateApi;

  private readonly entries = new Map<ModuleId, Entry>();
  private readonly bus = new Emitter();
  private readonly capabilities = new Map<string, { moduleId: ModuleId; value: unknown }>();
  private readonly faults: ModuleFault[] = [];
  private readonly logEntries: KernelLogEntry[] = [];
  private readonly disabled = new Set<ModuleId>();
  private readonly listeners = new Set<() => void>();
  private storage: KernelStorage = createBridgeStorage();
  private storageQueue: Promise<void> = Promise.resolve();
  private snapshotCache: KernelSnapshot | null = null;
  private revision = 0;
  private booted = false;
  private bootedAt: number | null = null;

  constructor(isolate?: IsolateApi) {
    this.isolate =
      isolate ??
      new IsolatePool({
        onChange: () => this.invalidate(),
      });
  }

  // ── регистрация ──────────────────────────────────────────────────────────

  /** Подхватывает все `src/modules/<id>/module.ts`. Возвращает число модулей. */
  registerDiscovered(): number {
    let count = 0;
    for (const { manifest } of discoverManifests()) {
      // HMR/повторный boot не должны превращаться в поток duplicate-ошибок.
      if (this.entries.has(manifest.id)) continue;
      try {
        this.register(manifest);
        count += 1;
      } catch (error) {
        this.recordFault("kernel", "register", error);
      }
    }
    return count;
  }

  register(manifest: ModuleManifest): void {
    const id = typeof manifest?.id === "string" ? manifest.id.trim() : "";
    if (!MODULE_ID.test(id)) {
      throw new KernelError("manifest-invalid", `Некорректный id модуля: "${String(manifest?.id)}"`);
    }
    if (typeof manifest.title !== "string" || !manifest.title.trim()) {
      throw new KernelError("manifest-invalid", `Модуль "${id}" без title`);
    }
    if (this.entries.has(id)) {
      throw new KernelError("module-duplicate", `Модуль "${id}" уже зарегистрирован`, id);
    }
    for (const dep of manifest.dependencies ?? []) {
      if (dep === id) {
        throw new KernelError("dependency-cycle", `Модуль "${id}" зависит от самого себя`, id);
      }
    }

    this.entries.set(id, {
      manifest: { ...manifest, id },
      state: "registered",
      enabled: true,
      refs: 0,
      lifecycle: null,
      view: null,
      viewPromise: null,
      loadMs: null,
      activateMs: null,
      error: null,
      disposers: [],
      capabilities: [],
      activeDeps: [],
      context: null,
      lock: Promise.resolve(),
    });
    this.log(id, "register");
    this.invalidate();
  }

  unregister(id: ModuleId): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    void this.disposeModule(id).finally(() => {
      this.entries.delete(id);
      this.log(id, "unregister");
      this.invalidate();
    });
  }

  /** Источник настроек; вызывается до boot(). */
  useStorage(storage: KernelStorage): void {
    this.storage = storage;
  }

  // ── запуск ───────────────────────────────────────────────────────────────

  async boot(): Promise<void> {
    if (this.booted) return;

    let settings: KernelSettings = { version: 1, disabled: [] };
    try {
      settings = normalizeSettings(await this.storage.load());
    } catch (error) {
      this.recordFault("kernel", "storage", error);
    }
    for (const id of settings.disabled) this.disabled.add(id);
    for (const entry of this.entries.values()) {
      if (this.disabled.has(entry.manifest.id)) entry.enabled = false;
    }

    this.booted = true;
    this.bootedAt = Date.now();
    this.log(
      "kernel",
      "boot",
      `${this.entries.size} modules, ${settings.disabled.length} disabled, v${KERNEL_VERSION}`
    );
    this.invalidate();

    const eager = [...this.entries.values()]
      .filter((entry) => entry.manifest.eager && entry.enabled)
      .map((entry) => entry.manifest.id);
    for (const id of eager) {
      try {
        await this.activate(id);
      } catch (error) {
        this.recordFault(id, "activate", error);
      }
    }
  }

  // ── публичный фасад ──────────────────────────────────────────────────────

  get(id: ModuleId): ModuleRecord | undefined {
    const entry = this.entries.get(id);
    return entry ? this.toRecord(entry) : undefined;
  }

  list(): ModuleRecord[] {
    return this.snapshot().modules;
  }

  async acquire(id: ModuleId, owner?: string): Promise<void> {
    const entry = this.mustGet(id);
    entry.refs += 1;
    this.log(id, "acquire", owner);
    this.invalidate();
    try {
      await this.activate(id);
    } catch (error) {
      entry.refs = Math.max(0, entry.refs - 1);
      this.invalidate();
      throw error;
    }
  }

  release(id: ModuleId): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.refs > 0) entry.refs -= 1;
    this.log(id, "release", `refs=${entry.refs}`);
    this.invalidate();
    if (
      entry.refs === 0 &&
      entry.state === "active" &&
      !entry.manifest.keepAlive &&
      !entry.manifest.essential
    ) {
      void this.suspend(id).catch((error) => this.recordFault(id, "suspend", error));
    }
  }

  loadView(id: ModuleId): Promise<ModuleView> {
    const entry = this.mustGet(id);
    if (entry.view) return Promise.resolve(entry.view);
    if (!entry.manifest.view) {
      return Promise.reject(new KernelError("view-missing", `У модуля "${id}" нет UI`, id));
    }
    if (entry.viewPromise) return entry.viewPromise;

    const load = entry.manifest.view;
    const promise = load()
      .then((mod) => {
        const view = this.unwrapView(mod);
        if (!view) {
          throw new KernelError("view-missing", `Модуль "${id}" не экспортирует компонент`, id);
        }
        entry.view = view;
        this.log(id, "view");
        this.invalidate();
        return view;
      })
      .catch((error) => {
        entry.viewPromise = null;
        this.recordFault(id, "view", error);
        throw error;
      });
    entry.viewPromise = promise;
    this.invalidate();
    return promise;
  }

  async setEnabled(id: ModuleId, enabled: boolean): Promise<void> {
    const entry = this.mustGet(id);
    if (!enabled && entry.manifest.essential) {
      throw new KernelError("module-essential", `Модуль "${id}" нельзя отключить`, id);
    }
    if (entry.enabled === enabled) return;

    entry.enabled = enabled;
    if (enabled) this.disabled.delete(id);
    else this.disabled.add(id);
    this.log(id, enabled ? "enable" : "disable");

    if (!enabled) {
      entry.refs = 0;
      await this.withLock(entry, async () => {
        await this.disposeLocked(entry);
        entry.state = "registered";
        entry.error = null;
      });
    }
    this.invalidate();
    await this.persist();
  }

  async reload(id: ModuleId): Promise<void> {
    const entry = this.mustGet(id);
    await this.withLock(entry, async () => {
      await this.disposeLocked(entry);
      entry.state = "registered";
      entry.loadMs = null;
      entry.activateMs = null;
      entry.error = null;
    });
    this.log(id, "reload");
    this.invalidate();
    if (entry.refs > 0) await this.activate(id);
  }

  async disposeModule(id: ModuleId): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    await this.withLock(entry, async () => {
      await this.disposeLocked(entry);
      entry.state = "disposed";
      entry.refs = 0;
    });
    this.log(id, "dispose");
    this.invalidate();
  }

  reportFault(id: ModuleId | "kernel", error: unknown, phase: FaultPhase): ModuleFault {
    return this.recordFault(id, phase, error);
  }

  emit(event: string, payload?: unknown): void {
    this.bus.emit(event, payload);
  }

  on(event: string, handler: (payload: unknown) => void): Disposer {
    return this.bus.on(event, handler);
  }

  readLog(): KernelLogEntry[] {
    return [...this.logEntries];
  }

  snapshot(): KernelSnapshot {
    if (this.snapshotCache) return this.snapshotCache;
    const modules = [...this.entries.values()]
      .map((entry) => this.toRecord(entry))
      .sort((a, b) => (a.order ?? 1000) - (b.order ?? 1000) || a.title.localeCompare(b.title));
    const counts = {
      total: modules.length,
      active: modules.filter((module) => module.state === "active").length,
      loaded: modules.filter(
        (module) => module.state === "active" || module.state === "ready"
      ).length,
      disabled: modules.filter((module) => !module.enabled).length,
      failed: modules.filter((module) => module.state === "failed").length,
    };
    this.snapshotCache = {
      version: this.revision,
      booted: this.booted,
      bootedAt: this.bootedAt,
      modules,
      faults: [...this.faults],
      log: [...this.logEntries],
      capabilities: [...this.capabilities.entries()].map(([name, record]) => ({
        name,
        moduleId: record.moduleId,
      })),
      counts,
      isolate: this.isolate.stats(),
    };
    return this.snapshotCache;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // ── активация / приостановка ─────────────────────────────────────────────

  private activate(id: ModuleId): Promise<void> {
    const entry = this.mustGet(id);
    return this.withLock(entry, () => this.activateLocked(entry));
  }

  private async activateLocked(entry: Entry): Promise<void> {
    const id = entry.manifest.id;
    if (entry.state === "active") return;
    if (!entry.enabled) {
      throw new KernelError("module-disabled", `Модуль "${id}" отключён`, id);
    }

    const cycle = findCycle(id, (current) => {
      const manifest = this.entries.get(current)?.manifest;
      if (!manifest) return [];
      // Опциональные связи тоже участвуют: иначе взаимные optional-зависимости
      // дают дедлок на двух lock'ах.
      return [...(manifest.dependencies ?? []), ...(manifest.optionalDependencies ?? [])];
    });
    if (cycle) {
      throw new KernelError("dependency-cycle", `Цикл зависимостей: ${cycle.join(" → ")}`, id);
    }

    entry.state = "loading";
    entry.error = null;
    this.invalidate();
    const acquired: ModuleId[] = [];

    try {
      for (const dep of entry.manifest.dependencies ?? []) {
        const dependency = this.entries.get(dep);
        if (!dependency) {
          throw new KernelError(
            "dependency-missing",
            `Модуль "${id}" требует "${dep}", но он не зарегистрирован`,
            id
          );
        }
        if (!dependency.enabled) {
          throw new KernelError("module-disabled", `Зависимость "${dep}" отключена`, dep);
        }
        await this.acquire(dep, `dep:${id}`);
        acquired.push(dep);
      }

      for (const dep of entry.manifest.optionalDependencies ?? []) {
        const dependency = this.entries.get(dep);
        if (!dependency || !dependency.enabled) continue;
        try {
          await this.acquire(dep, `dep:${id}`);
          acquired.push(dep);
        } catch (error) {
          this.log(id, "optional-skip", `${dep}: ${toKernelError(error).message}`);
        }
      }

      const loadStarted = now();
      const lifecycle = await this.loadLifecycle(entry);
      entry.loadMs = round(now() - loadStarted);
      this.log(id, "load", undefined, entry.loadMs);

      entry.state = "ready";
      entry.disposers = [];
      entry.capabilities = [];
      entry.context = this.createContext(entry);
      this.invalidate();

      const activateStarted = now();
      await lifecycle.activate?.(entry.context);
      entry.activateMs = round(now() - activateStarted);
      entry.activeDeps = acquired;
      entry.state = "active";
      this.log(id, "activate", undefined, entry.activateMs);
      this.invalidate();
    } catch (error) {
      for (const dep of acquired) this.release(dep);
      entry.activeDeps = [];
      entry.state = "failed";
      const fault = this.recordFault(id, "activate", error);
      entry.error = fault;
      this.invalidate();
      throw error;
    }
  }

  private suspend(id: ModuleId): Promise<void> {
    const entry = this.mustGet(id);
    return this.withLock(entry, () => this.suspendLocked(entry));
  }

  private async suspendLocked(entry: Entry): Promise<void> {
    const id = entry.manifest.id;
    if (entry.state !== "active" || entry.refs > 0) return;
    const started = now();
    try {
      await entry.lifecycle?.suspend?.(entry.context ?? this.createContext(entry));
    } catch (error) {
      this.recordFault(id, "suspend", error);
    }
    await this.runDisposers(entry);
    this.clearCapabilities(entry);
    entry.context = null;
    entry.state = "ready";
    this.log(id, "suspend", undefined, round(now() - started));
    const deps = entry.activeDeps;
    entry.activeDeps = [];
    for (const dep of deps) this.release(dep);
    this.invalidate();
  }

  private async disposeLocked(entry: Entry): Promise<void> {
    const id = entry.manifest.id;
    if (entry.state === "active" || entry.state === "ready") {
      try {
        await entry.lifecycle?.dispose?.(entry.context ?? this.createContext(entry));
      } catch (error) {
        this.recordFault(id, "dispose", error);
      }
      await this.runDisposers(entry);
      this.clearCapabilities(entry);
    }
    const deps = entry.activeDeps;
    entry.activeDeps = [];
    for (const dep of deps) this.release(dep);
    entry.context = null;
    entry.lifecycle = null;
    entry.view = null;
    entry.viewPromise = null;
    this.invalidate();
  }

  // ── зависимости и код модуля ─────────────────────────────────────────────

  private async loadLifecycle(entry: Entry): Promise<ModuleLifecycle> {
    if (entry.lifecycle) return entry.lifecycle;
    if (!entry.manifest.load) {
      entry.lifecycle = {};
      return entry.lifecycle;
    }
    const load = entry.manifest.load;
    const result = await this.withLoadTimeout(load(), entry.manifest.id);
    const candidate =
      result && typeof result === "object" && "default" in (result as object)
        ? (result as { default: ModuleLifecycle }).default
        : (result as ModuleLifecycle);
    if (!candidate || typeof candidate !== "object") {
      throw new KernelError("manifest-invalid", `Модуль "${entry.manifest.id}" вернул пустой lifecycle`, entry.manifest.id);
    }
    entry.lifecycle = candidate;
    return candidate;
  }

  private unwrapView(mod: unknown): ModuleView | null {
    if (typeof mod === "function") return mod as unknown as ModuleView;
    if (mod && typeof mod === "object") {
      const candidate = (mod as { default?: unknown }).default;
      if (typeof candidate === "function") return candidate as unknown as ModuleView;
      if (candidate && typeof candidate === "object") return candidate as unknown as ModuleView;
    }
    return null;
  }

  private withLoadTimeout<T>(promise: Promise<T>, id: ModuleId): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new KernelError("load-timeout", `Модуль "${id}" не загрузился за ${LOAD_TIMEOUT_MS} мс`, id));
      }, LOAD_TIMEOUT_MS);
      promise.then(
        (value) => {
          window.clearTimeout(timer);
          resolve(value);
        },
        (reason) => {
          window.clearTimeout(timer);
          reject(reason);
        }
      );
    });
  }

  // ── контекст модуля ──────────────────────────────────────────────────────

  private createContext(entry: Entry): ModuleContext {
    const id = entry.manifest.id;
    const kernel = this;
    return {
      id,
      kernel: this,
      settings: Object.freeze({ ...(entry.manifest.settings ?? {}) }),
      onDispose(fn) {
        if (typeof fn === "function") entry.disposers.push(fn);
      },
      provide<T>(name: string, value: T) {
        kernel.provide(id, name, value);
      },
      require<T>(name: string) {
        return kernel.require<T>(name);
      },
      has(name: string) {
        return kernel.capabilities.has(name);
      },
      emit(event: string, payload?: unknown) {
        kernel.emit(event, payload);
      },
      on(event: string, handler: (payload: unknown) => void) {
        return kernel.on(event, handler);
      },
      isolate: this.isolate,
      log(level, message, data) {
        kernel.log(id, level, data === undefined ? message : `${message} ${safeJson(data)}`);
      },
    };
  }

  private provide(moduleId: ModuleId, name: string, value: unknown): void {
    const key = name.trim();
    if (!key) return;
    this.capabilities.set(key, { moduleId, value });
    const entry = this.entries.get(moduleId);
    if (entry && !entry.capabilities.includes(key)) entry.capabilities.push(key);
    this.log(moduleId, "provide", key);
    this.invalidate();
  }

  private require<T>(name: string): T {
    const record = this.capabilities.get(name);
    if (!record) {
      throw new KernelError("capability-missing", `Capability "${name}" не предоставлена`);
    }
    return record.value as T;
  }

  private clearCapabilities(entry: Entry): void {
    for (const name of entry.capabilities) {
      const record = this.capabilities.get(name);
      if (record && record.moduleId === entry.manifest.id) this.capabilities.delete(name);
    }
    entry.capabilities = [];
  }

  // ── служебное ────────────────────────────────────────────────────────────

  private mustGet(id: ModuleId): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new KernelError("module-unknown", `Модуль "${id}" не зарегистрирован`, id);
    return entry;
  }

  private withLock<T>(entry: Entry, task: () => Promise<T>): Promise<T> {
    const run = entry.lock.then(task, task);
    entry.lock = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async runDisposers(entry: Entry): Promise<void> {
    const disposers = entry.disposers.splice(0).reverse();
    for (const dispose of disposers) {
      try {
        await dispose();
      } catch (error) {
        this.recordFault(entry.manifest.id, "dispose", error);
      }
    }
  }

  private recordFault(
    moduleId: ModuleId | "kernel",
    phase: FaultPhase,
    error: unknown
  ): ModuleFault {
    const normalized = toKernelError(error, PHASE_CODE[phase]);
    const fault: ModuleFault = {
      moduleId,
      phase,
      code: normalized.code,
      message: normalized.message,
      at: Date.now(),
    };
    this.faults.unshift(fault);
    if (this.faults.length > MAX_FAULTS) this.faults.pop();
    this.log(moduleId, "fault", `${phase}: ${normalized.code} — ${normalized.message}`);
    this.invalidate();
    return fault;
  }

  private log(moduleId: ModuleId | "kernel", event: string, detail?: string, ms?: number): void {
    this.logEntries.push({ at: Date.now(), moduleId, event, detail, ms });
    if (this.logEntries.length > MAX_LOG) {
      this.logEntries.splice(0, this.logEntries.length - MAX_LOG);
    }
  }

  private invalidate(): void {
    this.revision += 1;
    this.snapshotCache = null;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[kernel] subscriber failed", error);
      }
    }
  }

  private persist(): Promise<void> {
    const settings = normalizeSettings({ version: 1, disabled: [...this.disabled] });
    this.storageQueue = this.storageQueue
      .then(() => this.storage.save(settings))
      .catch((error) => {
        this.recordFault("kernel", "storage", error);
      });
    return this.storageQueue;
  }

  private toRecord(entry: Entry): ModuleRecord {
    const manifest = entry.manifest;
    return {
      id: manifest.id,
      title: manifest.title,
      version: manifest.version ?? null,
      kind: manifest.kind ?? (manifest.view ? "workspace" : "service"),
      group: manifest.group ?? null,
      description: manifest.description ?? null,
      order: manifest.order ?? 1000,
      state: entry.state,
      enabled: entry.enabled,
      essential: manifest.essential === true,
      keepAlive: manifest.keepAlive === true,
      eager: manifest.eager === true,
      dependencies: [...(manifest.dependencies ?? [])],
      optionalDependencies: [...(manifest.optionalDependencies ?? [])],
      provides: [...(manifest.provides ?? [])],
      consumes: [...(manifest.consumes ?? [])],
      refs: entry.refs,
      loadMs: entry.loadMs,
      activateMs: entry.activateMs,
      hasView: typeof manifest.view === "function",
      hasLifecycle: typeof manifest.load === "function",
      viewLoaded: entry.view !== null,
      error: entry.error,
    };
  }
}

/** Единственный экземпляр ядра на приложение. */
export const kernel = new Kernel();
