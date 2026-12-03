/**
 * Реестр изолированных задач.
 *
 * Задача — обычный файл `src/modules/<module>/tasks/<name>.ts` с default
 * export. Имя задачи = `<module>/<name>`. Ни ядро, ни worker не знают список
 * задач заранее: обе стороны используют один и тот же glob.
 */

export type TaskLoader = () => Promise<unknown>;

const TASK_FILES = import.meta.glob("../../modules/*/tasks/*.ts") as Record<string, TaskLoader>;

const MODULE_TASK = /\/modules\/([^/]+)\/tasks\/([^/]+)\.ts$/;

export function taskKey(path: string): string | null {
  const match = MODULE_TASK.exec(path);
  return match ? `${match[1]}/${match[2]}` : null;
}

let cached: Map<string, TaskLoader> | null = null;

export function taskPaths(): Map<string, TaskLoader> {
  if (cached) return cached;
  const map = new Map<string, TaskLoader>();
  for (const [path, loader] of Object.entries(TASK_FILES)) {
    const key = taskKey(path);
    if (key) map.set(key, loader);
  }
  cached = map;
  return map;
}

export function taskKeys(): string[] {
  return [...taskPaths().keys()].sort();
}
