import React, { useCallback, useEffect, useState } from "react";
import { Terminal, X } from "lucide-react";

type BackgroundTask = {
  id: string;
  pid: number;
  command: string;
  cwd: string;
  sessionId: string | null;
  startedAt: number;
  logFile: string | null;
};

function truncate(value: string, max = 52): string {
  const s = String(value || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

/**
 * Per-chat background shell indicator for the composer.
 *
 * One compact chip — `shell · N` — instead of a row of raw command pills, with
 * the running tasks (pid + command + stop) one click away. The chat id is
 * matched strictly: the IPC layer answers "all tasks" for a null session, which
 * used to leak other chats' shells into this composer.
 */
const BackgroundTasks: React.FC<{ sessionId?: string | null }> = ({ sessionId }) => {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [open, setOpen] = useState(false);

  const refresh = useCallback(() => {
    const wanted = sessionId ?? null;
    window.lopster
      ?.getBackgroundTasks?.(wanted)
      .then((res) => {
        if (!res || !Array.isArray(res.tasks)) return;
        setTasks(
          (res.tasks as BackgroundTask[]).filter((task) => (task.sessionId ?? null) === wanted)
        );
      })
      .catch(() => {});
  }, [sessionId]);

  useEffect(() => {
    refresh();
    const unsubscribe = window.lopster?.onBackgroundTasksChanged?.(() => refresh());
    // The broadcast only reaches windows of THIS app instance. Several IDE
    // windows can share userData, so also poll the (merged) task list quietly.
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 2500);
    return () => {
      unsubscribe?.();
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (tasks.length === 0) setOpen(false);
  }, [tasks.length]);

  const stop = async (id: string) => {
    try {
      await window.lopster?.killBackgroundTask?.(id);
    } catch {
      /* ignore */
    }
    refresh();
  };

  if (tasks.length === 0) return null;

  return (
    <div className={`bg-tasks${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="bg-task-summary"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={tasks.map((task) => `pid ${task.pid} — ${task.command}`).join("\n")}
      >
        <Terminal className="bg-task-ico" aria-hidden />
        <span className="bg-task-shell">shell</span>
        <span className="bg-task-count">{tasks.length}</span>
        <span className="bg-task-pulse" aria-hidden />
      </button>

      {open ? (
        <div className="bg-task-menu">
          {tasks.map((task) => (
            <div className="bg-task-row" key={task.id}>
              <span className="bg-task-pid">pid {task.pid}</span>
              <span className="bg-task-cmd" title={task.command}>
                {truncate(task.command, 68)}
              </span>
              <button
                type="button"
                className="bg-task-close"
                onClick={() => stop(task.id)}
                title="Stop background shell"
                aria-label="Stop background shell"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

export default BackgroundTasks;
