import type { AIModel } from "../../types";

export function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Имя ранера из первой строки задачи: в модалке создания отдельного поля нет (M13). */
export function nameFromPrompt(prompt: string): string {
  const first = prompt.trim().split(/\r?\n/)[0]?.trim() ?? "";
  const cleaned = first.replace(/\s+/g, " ");
  if (!cleaned) return "Ранер";
  return cleaned.length > 48 ? `${cleaned.slice(0, 47)}…` : cleaned;
}

/** Предвыбранная модель: текущая из настроек, иначе первая доступная (M13). */
export function initialModelId(preferred: string | null | undefined, models: AIModel[]): string {
  const id = String(preferred ?? "").trim();
  if (id && models.some((model) => model.id === id)) return id;
  return models[0]?.id ?? "";
}

/**
 * M16: единственная точка приведения `maxRetries` в рендерере — зеркало
 * `clampMaxRetries` из `electron/runners/runnerSchema.cjs` (форма типов та же:
 * число или числовая строка, дробь усекается). Целое 0..5; NaN / пусто /
 * нечисло / boolean / null → дефолт 2. Используется во всех местах формы
 * (начальное значение, ввод, submit), второго клампинга в файле нет.
 */
export function clampRetries(value: unknown): number {
  const DEFAULT = 2;
  const MIN = 0;
  const MAX = 5;
  let numeric = NaN;
  if (typeof value === "number") {
    numeric = value;
  } else if (typeof value === "string" && value.trim() !== "") {
    numeric = Number(value.trim());
  }
  if (!Number.isFinite(numeric)) return DEFAULT;
  const truncated = Math.trunc(numeric);
  if (truncated < MIN) return MIN;
  if (truncated > MAX) return MAX;
  return truncated;
}

/** Статус отчёта → тон чипа `.runner-chip` (`is-ok` / `is-warn` / `is-err`). */
export function statusChipClass(status: string): string {
  switch (String(status ?? "").toLowerCase()) {
    case "success":
      return "is-ok";
    case "error":
      return "is-err";
    case "queued":
    case "stopped":
    case "interrupted":
      return "is-warn";
    default:
      return "";
  }
}

/** `1 отчёт` / `2 отчёта` / `5 отчётов` — без внешних зависимостей. */
export function plural(count: number, forms: [string, string, string]): string {
  const abs = Math.abs(Math.trunc(count)) % 100;
  const tail = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (tail === 1) return forms[0];
  if (tail >= 2 && tail <= 4) return forms[1];
  return forms[2];
}
