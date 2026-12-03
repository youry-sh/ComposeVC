import type { ComponentType } from "react";

/**
 * Публичные контракты ядра.
 *
 * Ядро не знает ни одного конкретного модуля: всё, что ему нужно, описано
 * здесь. Новый функциональный блок = папка `src/modules/<id>/module.ts`
 * (манифест + ленивые загрузчики), ядро и его UI менять не нужно.
 */

export type ModuleId = string;

/** Состояние жизненного цикла. Переходы сериализуются внутри ядра. */
export type ModuleState =
  | "registered" // манифест известен, код не загружен
  | "loading" // идёт динамический import
  | "ready" // код загружен, модуль не активен
  | "active" // activate() выполнен, ресурсы захвачены
  | "failed"
  | "disposed";

export type ModuleKind = "workspace" | "service" | "extension";

/** Фаза, в которой произошла ошибка — показывается в инспекторе. */
export type FaultPhase =
  | "register"
  | "load"
  | "activate"
  | "suspend"
  | "dispose"
  | "view"
  | "render"
  | "isolate"
  | "storage";

export type Disposer = () => void | Promise<void>;

export type ModuleView = ComponentType<any>;
export type ModuleViewModule = ModuleView | { default: ModuleView };

export interface ModuleFault {
  moduleId: ModuleId | "kernel";
  phase: FaultPhase;
  code: string;
  message: string;
  at: number;
}

export interface KernelLogEntry {
  at: number;
  moduleId: ModuleId | "kernel";
  event: string;
  detail?: string;
  ms?: number;
}

export interface IsolateRunOptions {
  /** Лимит на одну задачу. Истёк — worker уничтожается и поднимается заново. */
  timeoutMs?: number;
  /** Transferable, которые нужно передать без копирования. */
  transfer?: Transferable[];
}

export interface IsolateStats {
  supported: boolean;
  concurrency: number;
  workers: number;
  busy: number;
  queued: number;
  completed: number;
  failed: number;
  avgMs: number;
  lastMs: number;
  lastTask: string | null;
}

/** Фасад изоляции тяжёлых вычислений (Web Worker pool). */
export interface IsolateApi {
  run<T = unknown>(task: string, payload?: unknown, options?: IsolateRunOptions): Promise<T>;
  stats(): IsolateStats;
  /** Имена всех задач из `src/modules/<id>/tasks/<name>.ts`. */
  tasks(): string[];
  prewarm(count?: number): void;
  dispose(): Promise<void>;
}

export interface ModuleRecord {
  id: ModuleId;
  title: string;
  version: string | null;
  kind: ModuleKind;
  group: string | null;
  description: string | null;
  order: number;
  state: ModuleState;
  enabled: boolean;
  essential: boolean;
  keepAlive: boolean;
  eager: boolean;
  dependencies: string[];
  optionalDependencies: string[];
  provides: string[];
  consumes: string[];
  refs: number;
  loadMs: number | null;
  activateMs: number | null;
  hasView: boolean;
  hasLifecycle: boolean;
  viewLoaded: boolean;
  error: ModuleFault | null;
}

export interface KernelSnapshot {
  /** Растёт на каждое изменение — стабильный ключ для React. */
  version: number;
  booted: boolean;
  bootedAt: number | null;
  modules: ModuleRecord[];
  faults: ModuleFault[];
  log: KernelLogEntry[];
  capabilities: Array<{ name: string; moduleId: ModuleId }>;
  counts: {
    total: number;
    active: number;
    loaded: number;
    disabled: number;
    failed: number;
  };
  isolate: IsolateStats;
}

export interface ModuleLifecycle {
  activate?(ctx: ModuleContext): void | Promise<void>;
  suspend?(ctx: ModuleContext): void | Promise<void>;
  dispose?(ctx: ModuleContext): void | Promise<void>;
}

export interface ModuleContext {
  readonly id: ModuleId;
  readonly kernel: KernelApi;
  readonly settings: Readonly<Record<string, unknown>>;
  /** Регистрирует уборку; выполняется в обратном порядке при suspend/dispose. */
  onDispose(fn: Disposer): void;
  /** Публикует capability, которую могут требовать другие модули. */
  provide<T>(name: string, value: T): void;
  require<T>(name: string): T;
  has(name: string): boolean;
  emit(event: string, payload?: unknown): void;
  on(event: string, handler: (payload: unknown) => void): Disposer;
  isolate: IsolateApi;
  log(level: "info" | "warn" | "error", message: string, data?: unknown): void;
}

export interface ModuleManifest {
  id: ModuleId;
  title: string;
  version?: string;
  kind?: ModuleKind;
  group?: string;
  description?: string;
  /** Порядок в списке/меню (меньше — выше). */
  order?: number;
  /** Ленивый UI: динамический import выполняется только при первом показе. */
  view?: () => Promise<ModuleViewModule>;
  /** Ленивый код модуля (сервисы без UI): import выполняется при активации. */
  load?: () => Promise<ModuleLifecycle | { default: ModuleLifecycle }>;
  dependencies?: ModuleId[];
  optionalDependencies?: ModuleId[];
  provides?: string[];
  consumes?: string[];
  /** Не выгружать после последнего release(). */
  keepAlive?: boolean;
  /** Активировать при старте приложения. */
  eager?: boolean;
  /** Системный модуль: нельзя отключить из интерфейса. */
  essential?: boolean;
  settings?: Record<string, unknown>;
}

/** То, что видит модуль: стабильный фасад без доступа к внутренностям ядра. */
export interface KernelApi {
  readonly version: string;
  readonly isolate: IsolateApi;
  get(id: ModuleId): ModuleRecord | undefined;
  list(): ModuleRecord[];
  /** Захватить модуль (refcount). Возвращает после успешной активации. */
  acquire(id: ModuleId, owner?: string): Promise<void>;
  /** Освободить; на нуле refcount модуль выгружается (если не keepAlive). */
  release(id: ModuleId): void;
  loadView(id: ModuleId): Promise<ModuleView>;
  setEnabled(id: ModuleId, enabled: boolean): Promise<void>;
  reload(id: ModuleId): Promise<void>;
  disposeModule(id: ModuleId): Promise<void>;
  reportFault(id: ModuleId | "kernel", error: unknown, phase: FaultPhase): ModuleFault;
  emit(event: string, payload?: unknown): void;
  on(event: string, handler: (payload: unknown) => void): Disposer;
  readLog(): KernelLogEntry[];
  snapshot(): KernelSnapshot;
  subscribe(listener: () => void): () => void;
}
