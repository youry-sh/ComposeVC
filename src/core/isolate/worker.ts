import { isIsolateRequest, type IsolateResponse } from "./protocol";
import { taskPaths } from "./tasks";

/**
 * Универсальный worker: принимает имя задачи, лениво импортирует её файл из
 * `src/modules/<module>/tasks/` и возвращает результат. Никакой логики
 * конкретных модулей здесь нет — worker живёт ровно столько, сколько нужно.
 */

type TaskHandler = (payload: unknown) => unknown | Promise<unknown>;

interface WorkerScope {
  postMessage(message: IsolateResponse, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
}

const scope = self as unknown as WorkerScope;
const handlers = new Map<string, TaskHandler>();

function post(message: IsolateResponse): void {
  try {
    scope.postMessage(message);
  } catch (error) {
    // Результат не сериализуется structured clone — сообщаем об этом ядру.
    scope.postMessage({
      kind: "result",
      id: (message as { id?: number }).id ?? -1,
      ok: false,
      error: {
        message:
          error instanceof Error
            ? `Результат задачи не сериализуется: ${error.message}`
            : "Результат задачи не сериализуется",
      },
      ms: 0,
    });
  }
}

async function resolveHandler(name: string): Promise<TaskHandler> {
  const cached = handlers.get(name);
  if (cached) return cached;
  const loader = taskPaths().get(name);
  if (!loader) throw new Error(`Задача "${name}" не найдена`);
  const mod = (await loader()) as { default?: unknown } | TaskHandler;
  const candidate =
    typeof mod === "function"
      ? mod
      : mod && typeof mod === "object" && typeof (mod as { default?: unknown }).default === "function"
        ? ((mod as { default: TaskHandler }).default)
        : null;
  if (!candidate) throw new Error(`Задача "${name}" не экспортирует функцию`);
  handlers.set(name, candidate);
  return candidate;
}

scope.onmessage = async (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isIsolateRequest(request)) return;
  const started = Date.now();
  try {
    const handler = await resolveHandler(request.task);
    const result = await handler(request.payload);
    post({ kind: "result", id: request.id, ok: true, result, ms: Date.now() - started });
  } catch (error) {
    const reason = error instanceof Error ? error : new Error(String(error));
    post({
      kind: "result",
      id: request.id,
      ok: false,
      error: { message: reason.message, name: reason.name, stack: reason.stack },
      ms: Date.now() - started,
    });
  }
};

post({ kind: "ready" });
