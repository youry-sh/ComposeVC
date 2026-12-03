import React from "react";
import { Loader2, Trash2, X } from "lucide-react";
import type { ConfirmState } from "./runnerTypes";
import { plural } from "./runnerViewHelpers";

type DeleteDialogProps = {
  state: NonNullable<ConfirmState>;
  /** Число отчётов; `null` — ещё не известно (см. `counting`). */
  reportCount: number | null;
  counting: boolean;
  busy: boolean;
  onCancel: () => void;
  onSoft: () => void;
  onHard: () => void;
  onBack: () => void;
};

/** M7: soft по умолчанию, hard — только второй кнопкой и отдельным подтверждением. */
export const RunnerDeleteDialog: React.FC<DeleteDialogProps> = ({
  state,
  reportCount,
  counting,
  busy,
  onCancel,
  onSoft,
  onHard,
  onBack,
}) => {
  const isRunner = state.kind === "delete-runner";
  const name = isRunner ? state.runner.name : state.entry.name;
  const hardStage = !isRunner || state.stage === "hard";
  const reports = reportCount == null ? null : Math.max(0, reportCount);
  const reportsText =
    reports == null ? "" : `${reports} ${plural(reports, ["отчёт", "отчёта", "отчётов"])}`;
  return (
    <div
      className="runner-editor-scrim fixed inset-0 z-[85] flex items-start justify-center theme-scrim p-6 animate-fade-in"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="runner-editor runner-send-modal mt-10 flex w-full flex-col overflow-hidden rounded-xl shadow-modal"
        role="dialog"
        aria-modal="true"
        aria-label={hardStage ? `Удалить «${name}» навсегда` : `Удалить «${name}»`}
      >
        <div className="flex items-center justify-between border-b border-ink-200 px-4 py-3">
          <div className="flex items-center gap-2 text-[13px] font-medium text-ink-950">
            <Trash2 className="h-4 w-4 text-rose-500" />
            {hardStage ? `Удалить «${name}» навсегда?` : `Удалить «${name}»?`}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-100 disabled:opacity-40"
            aria-label="Закрыть"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="px-4 py-4 text-[11px] leading-relaxed text-ink-600">
          {hardStage ? (
            <>
              <p>
                {reports == null
                  ? "Запись корзины и все её отчёты будут удалены без возможности восстановления."
                  : `${reportsText} будут удалены без возможности восстановления.`}
              </p>
              <p className="mt-1 text-rose-500">Это действие нельзя отменить.</p>
            </>
          ) : (
            <p>
              {counting
                ? "Считаем отчёты…"
                : reports == null
                  ? "Отчёты сохранятся 30 дней. Восстановить можно из «Недавно удалённые»."
                  : `${reportsText} сохранятся 30 дней. Восстановить можно из «Недавно удалённые».`}
            </p>
          )}
          {state.error && <p className="mt-2 text-rose-500">{state.error}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-200 px-4 py-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-8 rounded-md border border-ink-300 px-3 text-[11px] text-ink-700 hover:bg-ink-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Отмена
          </button>
          {isRunner && hardStage && (
            <button
              type="button"
              onClick={onBack}
              disabled={busy}
              className="h-8 rounded-md border border-ink-300 px-3 text-[11px] text-ink-700 hover:bg-ink-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Сохранить 30 дней
            </button>
          )}
          {!hardStage && (
            <button
              type="button"
              onClick={onSoft}
              disabled={busy}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-500 px-3 text-[11px] font-medium text-white hover:bg-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Удалить
            </button>
          )}
          <button
            type="button"
            onClick={onHard}
            disabled={busy}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
              hardStage
                ? "bg-rose-500 text-white hover:bg-rose-600"
                : "border border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
            }`}
          >
            {hardStage
              ? "Удалить навсегда"
              : reports == null
                ? "Удалить навсегда"
                : `Удалить навсегда, ${reportsText}`}
          </button>
        </div>
      </div>
    </div>
  );
};
