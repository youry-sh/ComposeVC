import { useSyncExternalStore } from "react";
import { kernel } from "../kernel";
import type { KernelSnapshot, ModuleRecord } from "../types";

/**
 * Подписка React на снапшот ядра.
 *
 * `getSnapshot` возвращает кэшированный иммутабельный объект — иначе
 * useSyncExternalStore уходит в бесконечный рендер.
 */
export function useKernelSnapshot(): KernelSnapshot {
  return useSyncExternalStore(
    kernel.subscribe,
    () => kernel.snapshot(),
    () => kernel.snapshot()
  );
}

export function useModuleRecord(id: string): ModuleRecord | undefined {
  const snapshot = useKernelSnapshot();
  return snapshot.modules.find((module) => module.id === id);
}
