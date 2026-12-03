/** Минимальная шина событий ядра и модулей (без DOM, без зависимостей). */

export type EmitterListener<T = unknown> = (payload: T) => void;

export class Emitter {
  private readonly listeners = new Map<string, Set<EmitterListener>>();

  on<T = unknown>(event: string, listener: EmitterListener<T>): () => void {
    const key = event.trim();
    if (!key) return () => undefined;
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener as EmitterListener);
    return () => {
      const current = this.listeners.get(key);
      if (!current) return;
      current.delete(listener as EmitterListener);
      if (current.size === 0) this.listeners.delete(key);
    };
  }

  emit(event: string, payload?: unknown): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of [...set]) {
      try {
        listener(payload);
      } catch (error) {
        // Один сломанный подписчик не должен ломать остальных.
        console.error(`[kernel] listener for "${event}" failed`, error);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
