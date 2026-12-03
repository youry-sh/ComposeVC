import React from "react";
import { AlertTriangle, FolderOpen, RefreshCw } from "lucide-react";

type RunnerErrorProps = {
  error: string;
  reason: string;
  onRetry: () => void;
  onOpenLogs: () => void;
};

/** M6: ошибка загрузки — причина и два выхода, пустого списка нет. */
export const RunnerInlineError: React.FC<RunnerErrorProps> = ({ error, reason, onRetry, onOpenLogs }) => (
  <div className="flex flex-wrap items-center gap-2 border-b border-rose-500/25 bg-rose-500/10 px-4 py-1.5 text-[11px] text-rose-500">
    <span className="min-w-0 flex-1 truncate" title={`${error}: ${reason}`}>
      <span className="font-medium">{error}</span>
      <span className="ml-2 text-rose-500/80">{reason}</span>
    </span>
    <button
      type="button"
      onClick={onRetry}
      className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-rose-500/40 px-2 text-[10px] hover:bg-rose-500/10"
    >
      <RefreshCw className="h-2.5 w-2.5" />
      Повторить
    </button>
    <button
      type="button"
      onClick={onOpenLogs}
      className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-rose-500/40 px-2 text-[10px] hover:bg-rose-500/10"
    >
      <FolderOpen className="h-2.5 w-2.5" />
      Открыть логи
    </button>
  </div>
);

export const RunnerLoadError: React.FC<RunnerErrorProps> = ({ error, reason, onRetry, onOpenLogs }) => (
  <div className="p-10 text-center">
    <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-dashed border-rose-500/40 text-rose-500">
      <AlertTriangle className="h-5 w-5" />
    </div>
    <div className="mt-3 text-[13px] font-medium text-ink-800">{error}</div>
    <div className="mx-auto mt-1 max-w-md text-[11px] text-ink-500">{reason}</div>
    <div className="mt-4 flex items-center justify-center gap-2">
      <button
        type="button"
        onClick={onRetry}
        className="theme-primary inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[11px] font-medium"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Повторить
      </button>
      <button
        type="button"
        onClick={onOpenLogs}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ink-300 px-3 text-[11px] text-ink-700 hover:bg-ink-100"
      >
        <FolderOpen className="h-3.5 w-3.5" />
        Открыть логи
      </button>
    </div>
  </div>
);
