import { kernel } from "./kernel";

/**
 * Точка входа ядра.
 *
 * Импорт этого модуля синхронно регистрирует все найденные манифесты (дешёвые
 * декларации), а `bootKernel()` читает настройки и активирует eager-модули.
 * Ядро не блокирует первый рендер: настройки приходят асинхронно.
 */

kernel.registerDiscovered();

let bootPromise: Promise<void> | null = null;

export function bootKernel(): Promise<void> {
  if (!bootPromise) {
    bootPromise = kernel.boot().catch((error) => {
      kernel.reportFault("kernel", "storage", error);
    });
  }
  return bootPromise;
}

export function isKernelBooted(): boolean {
  return kernel.snapshot().booted;
}

export { kernel, Kernel } from "./kernel";
export type {
  IsolateApi,
  IsolateStats,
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
