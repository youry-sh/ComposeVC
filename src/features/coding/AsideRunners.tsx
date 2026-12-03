import React, { useCallback, useEffect, useState } from "react";
import type { RunnerJob } from "../../types";

/**
 * Runner table in the right column: name, interval, last run and status of every
 * background runner, live from the runner store events. A row opens the Runner tab.
 */

const TICK_MS = 30000;

function every(runner: RunnerJob): string {
  const trigger = runner.trigger;
  if (!trigger || trigger.type === "off") return "manual";
  if (trigger.type === "daily") return trigger.times.length > 1 ? `${trigger.times[0]} +${trigger.times.length - 1}` : trigger.times[0] || "daily";
  if (trigger.type === "once") return "once";
  const m = Math.max(1, Math.round(trigger.intervalMinutes));
  if (m < 60) return `${m}m`;
  return m % 60 === 0 ? `${m / 60}h` : `${Math.floor(m / 60)}h${m % 60}`;
}

function ago(ts: number | null | undefined, now: number): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function tone(runner: RunnerJob): { cls: string; label: string } {
  if (runner.running) return { cls: "tone-run", label: "running" };
  if (runner.queued) return { cls: "tone-run", label: "queued" };
  if (!runner.enabled) return { cls: "tone-off", label: "off" };
  const status = String(runner.lastStatus || "idle");
  if (status === "error" || status === "interrupted") return { cls: "tone-err", label: status };
  if (status === "success") return { cls: "tone-ok", label: "ok" };
  return { cls: "", label: status };
}

const AsideRunners: React.FC<{ onOpen?: () => void }> = ({ onOpen }) => {
  const [runners, setRunners] = useState<RunnerJob[] | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const res = await window.lopster?.listRunners?.();
      if (res?.ok) setRunners(res.runners || []);
    } catch {
      /* keep the last list */
    }
  }, []);

  useEffect(() => {
    void load();
    const offs = [
      window.lopster?.onRunnersChanged?.(() => void load()),
      window.lopster?.onRunnerStatus?.((payload) => {
        if (!payload?.runnerId) return;
        // Status events are frequent; patch the row instead of reloading the store.
        setRunners((prev) =>
          prev
            ? prev.map((r) =>
                r.id === payload.runnerId
                  ? {
                      ...r,
                      running: payload.status === "running",
                      queued: payload.status === "queued",
                      lastStatus: payload.status && payload.status !== "running" && payload.status !== "queued" ? payload.status : r.lastStatus,
                      lastRunAt: payload.status === "running" ? Date.now() : r.lastRunAt,
                      nextRunAt: payload.nextRunAt ?? r.nextRunAt,
                    }
                  : r
              )
            : prev
        );
      }),
    ];
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      for (const off of offs) off?.();
      window.clearInterval(id);
    };
  }, [load]);

  const list = runners || [];
  const active = list.filter((r) => r.running || r.queued).length;

  return (
    <section className="aside-block aside-block-runners">
      <header className="aside-head">
        <span className="aside-title">Runners</span>
        <span className="aside-head-note">{runners ? `${active}/${list.length}` : ""}</span>
      </header>
      {runners === null ? (
        <p className="aside-empty">…</p>
      ) : list.length === 0 ? (
        <p className="aside-empty">No runners configured</p>
      ) : (
        <div className="aside-table">
          <div className="aside-tr aside-tr-head">
            <span>runner</span>
            <span>every</span>
            <span>last</span>
          </div>
          {list.map((runner) => {
            const t = tone(runner);
            return (
              <button
                key={runner.id}
                type="button"
                className={`aside-tr aside-tr-row ${t.cls}`}
                onClick={onOpen}
                title={runner.lastError || runner.name}
              >
                <span className="aside-td-name">
                  <i className="aside-dot" aria-hidden />
                  <span className="aside-name-text">{runner.name}</span>
                </span>
                <span className="aside-td-mono">{every(runner)}</span>
                <span className="aside-td-mono">{ago(runner.lastRunAt, now)}</span>
                <span className="aside-td-status">{t.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default AsideRunners;
