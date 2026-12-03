import React, { useState } from "react";
import type { RunnerTrigger } from "../../types";

/** Quick picks for the interval mode; any custom number of minutes/hours/days is allowed too. */
const QUICK_MINUTES = [5, 15, 30, 60, 180, 1440];
const WEEKDAYS: Array<{ day: number; label: string }> = [
  { day: 1, label: "Пн" },
  { day: 2, label: "Вт" },
  { day: 3, label: "Ср" },
  { day: 4, label: "Чт" },
  { day: 5, label: "Пт" },
  { day: 6, label: "Сб" },
  { day: 0, label: "Вс" },
];
const UNITS = [
  { key: "m", label: "мин", factor: 1 },
  { key: "h", label: "ч", factor: 60 },
  { key: "d", label: "дн", factor: 1440 },
] as const;

type Mode = RunnerTrigger["type"];

const MODES: Array<{ mode: Mode; label: string }> = [
  { mode: "interval", label: "Интервал" },
  { mode: "daily", label: "По времени" },
  { mode: "once", label: "Один раз" },
  { mode: "off", label: "Вручную" },
];

const quickLabel = (m: number) => (m < 60 ? `${m} мин` : m < 1440 ? `${m / 60} ч` : `${m / 1440} дн`);

/** datetime-local value ↔ timestamp, in local time. */
const toLocalInput = (ms: number) => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Default trigger for each mode when the user switches to it. */
function seed(mode: Mode, current: RunnerTrigger): RunnerTrigger {
  if (mode === current.type) return current;
  if (mode === "interval") return { type: "interval", intervalMinutes: 60 };
  if (mode === "daily") return { type: "daily", times: ["09:00"], days: [] };
  if (mode === "once") return { type: "once", at: Date.now() + 60 * 60_000 };
  return { type: "off" };
}

/** Human summary of a trigger — shown under the field. */
export function scheduleHint(trigger: RunnerTrigger): string {
  if (trigger.type === "interval") return `Запуск каждые ${quickLabel(trigger.intervalMinutes).replace(/^1 /, "")}, пока ранер включён.`;
  if (trigger.type === "daily") {
    const days = trigger.days.length ? WEEKDAYS.filter((w) => trigger.days.includes(w.day)).map((w) => w.label).join(", ") : "каждый день";
    return trigger.times.length ? `${days} в ${trigger.times.join(", ")}.` : "Добавьте хотя бы одно время.";
  }
  if (trigger.type === "once") return `Один запуск ${new Date(trigger.at).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" })}, потом ранер ждёт.`;
  return "Только по кнопке «Запустить» и через Ctrl+R.";
}

/** Schedule editor shared by «Новый ранер» and «Изменить»: interval / times of day / once / manual. */
export const ScheduleField: React.FC<{ value: RunnerTrigger; onChange: (next: RunnerTrigger) => void }> = ({ value, onChange }) => {
  const [unit, setUnit] = useState<(typeof UNITS)[number]["key"]>(() =>
    value.type === "interval" && value.intervalMinutes % 1440 === 0 ? "d" : value.type === "interval" && value.intervalMinutes % 60 === 0 ? "h" : "m"
  );
  const [newTime, setNewTime] = useState("12:00");
  const factor = UNITS.find((u) => u.key === unit)?.factor ?? 1;

  return (
    <div className="runner-field">
      <span className="runner-field-label">Расписание</span>
      <div className="runner-seg-group !ml-0" role="group" aria-label="Тип расписания">
        {MODES.map((item) => (
          <button
            key={item.mode}
            type="button"
            aria-pressed={value.type === item.mode}
            onClick={() => onChange(seed(item.mode, value))}
            className={`runner-seg${value.type === item.mode ? " is-active" : ""}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {value.type === "interval" && (
        <div className="rsched-row">
          <span className="rsched-cap">каждые</span>
          <input
            type="number"
            min={1}
            value={Math.max(1, Math.round(value.intervalMinutes / factor))}
            onChange={(event) => onChange({ type: "interval", intervalMinutes: Math.max(1, Math.round(Number(event.target.value) || 1)) * factor })}
            className="theme-input rsched-num"
            aria-label="Интервал"
          />
          <select value={unit} onChange={(event) => setUnit(event.target.value as typeof unit)} className="runner-select rsched-unit" aria-label="Единица">
            {UNITS.map((u) => (
              <option key={u.key} value={u.key}>
                {u.label}
              </option>
            ))}
          </select>
          <span className="rsched-quick">
            {QUICK_MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                className={`rsched-chip${value.intervalMinutes === m ? " is-active" : ""}`}
                onClick={() => {
                  setUnit(m % 1440 === 0 ? "d" : m % 60 === 0 ? "h" : "m");
                  onChange({ type: "interval", intervalMinutes: m });
                }}
              >
                {quickLabel(m)}
              </button>
            ))}
          </span>
        </div>
      )}

      {value.type === "daily" && (
        <>
          <div className="rsched-row">
            <span className="rsched-cap">в</span>
            {value.times.map((time) => (
              <button
                key={time}
                type="button"
                className="rsched-chip is-active"
                title="Убрать"
                onClick={() => onChange({ ...value, times: value.times.filter((t) => t !== time) })}
              >
                {time} ×
              </button>
            ))}
            <input type="time" value={newTime} onChange={(event) => setNewTime(event.target.value)} className="theme-input rsched-time" aria-label="Время" />
            <button
              type="button"
              className="rsched-chip"
              onClick={() => newTime && !value.times.includes(newTime) && onChange({ ...value, times: [...value.times, newTime].sort() })}
            >
              + время
            </button>
          </div>
          <div className="rsched-row">
            <span className="rsched-cap">дни</span>
            {WEEKDAYS.map((w) => {
              const on = value.days.length === 0 || value.days.includes(w.day);
              return (
                <button
                  key={w.day}
                  type="button"
                  aria-pressed={on}
                  className={`rsched-chip${on ? " is-active" : ""}`}
                  onClick={() => {
                    const current = value.days.length ? value.days : WEEKDAYS.map((x) => x.day);
                    const next = on ? current.filter((d) => d !== w.day) : [...current, w.day];
                    onChange({ ...value, days: next.length === 7 ? [] : next.sort() });
                  }}
                >
                  {w.label}
                </button>
              );
            })}
          </div>
        </>
      )}

      {value.type === "once" && (
        <div className="rsched-row">
          <span className="rsched-cap">когда</span>
          <input
            type="datetime-local"
            value={toLocalInput(value.at)}
            onChange={(event) => {
              const at = new Date(event.target.value).getTime();
              if (Number.isFinite(at)) onChange({ type: "once", at });
            }}
            className="theme-input rsched-datetime"
            aria-label="Дата и время запуска"
          />
        </div>
      )}

      <div className="runner-field-hint">{scheduleHint(value)}</div>
    </div>
  );
};
