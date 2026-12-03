/** Ошибки ядра: всегда с машинным кодом, чтобы UI и логи не парсили текст. */

export type KernelErrorCode =
  | "manifest-invalid"
  | "module-disabled"
  | "module-essential"
  | "module-unknown"
  | "module-duplicate"
  | "dependency-missing"
  | "dependency-cycle"
  | "view-missing"
  | "load-failed"
  | "load-timeout"
  | "activate-failed"
  | "capability-missing"
  | "isolate-unavailable"
  | "isolate-timeout"
  | "isolate-failed"
  | "storage-failed";

export class KernelError extends Error {
  readonly code: KernelErrorCode;
  readonly moduleId: string | null;

  constructor(code: KernelErrorCode, message: string, moduleId?: string) {
    super(message);
    this.name = "KernelError";
    this.code = code;
    this.moduleId = moduleId ?? null;
  }
}

export function toKernelError(
  reason: unknown,
  fallback: KernelErrorCode = "activate-failed"
): KernelError {
  if (reason instanceof KernelError) return reason;
  if (reason instanceof Error) {
    return new KernelError(fallback, reason.message || reason.name || String(reason));
  }
  if (typeof reason === "string" && reason.trim()) {
    return new KernelError(fallback, reason);
  }
  return new KernelError(fallback, "Неизвестная ошибка модуля");
}

export function errorMessage(reason: unknown): string {
  if (reason instanceof Error) return reason.message || reason.name;
  if (typeof reason === "string") return reason;
  return "Неизвестная ошибка";
}

/** Таймаут динамического import: зависший чанк не должен держать модуль в loading. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new KernelError("load-timeout", message));
    }, ms);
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
