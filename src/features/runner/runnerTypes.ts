import type { RunnerJob, RunnerTrashEntry, RunnerTrigger } from "../../types";

export type EditorState =
  | { mode: "create" }
  | { mode: "edit"; runner: RunnerJob }
  | null;

/** Та же форма, что у `window.lopster.updateRunner` (режим «Изменить»). */
export type EditForm = {
  name: string;
  prompt: string;
  modelId: string;
  trigger: RunnerTrigger;
  maxRetries: number;
  enabled: boolean;
  useCurrentFolder: boolean;
};

export type CreateInput = { prompt: string; modelId: string; name: string; trigger: RunnerTrigger; maxRetries: number };

export type ActionOutcome = { ok: boolean; error?: string };

/**
 * Запись корзины + её адрес `entryName` из `runner:trash:list`.
 * `entryName` сохраняется для восстановления и безвозвратного удаления.
 */
export type TrashRow = RunnerTrashEntry & { entryName?: string };

export type ConfirmState =
  | {
      kind: "delete-runner";
      runner: RunnerJob;
      stage: "soft" | "hard";
      error: string | null;
      /** `null` — число отчётов ещё не известно: считаем по индексу (M7/п.6). */
      reportCount: number | null;
      counting: boolean;
    }
  | { kind: "delete-trash"; entry: TrashRow; error: string | null }
  | null;
