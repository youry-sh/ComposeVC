import React, { useEffect, useRef, useState } from "react";
import { BrainCircuit, Layers, ShieldCheck, Sparkles } from "lucide-react";
import "./composerLevers.css";
import { formatDigDuration, parseDigDuration } from "./digDuration";

type Props = {
  memoryEnabled: boolean;
  onToggleMemory: () => void;
  /** This chat's own memory search time, minutes (fractions = seconds). */
  memoryMinutes: number;
  onChangeMemoryMinutes?: (minutes: number) => void;
  /** Ask before sending while the memory lever is on (this panel only). */
  confirmOnMemory?: boolean;
  onToggleConfirmOnMemory?: () => void;
  /** Skills lever exists only where the shell owns one (multi-chat panels). */
  skillsEnabled?: boolean;
  onToggleSkills?: () => void;
  /** «Компиляция»: compact at this chat's threshold, then keep working. */
  compactEnabled?: boolean;
  onToggleCompact?: () => void;
  compactTokens?: number;
  onChangeCompactTokens?: (tokens: number) => void;
  disabled?: boolean;
};

const formatK = (tokens: number) => `${Math.round(tokens / 1000)}k`;

const parseTokens = (raw: string) => {
  const text = raw.trim().toLowerCase().replace(",", ".").replace(/\s+/g, "");
  const match = text.match(/^(\d+(?:\.\d+)?)(k|к|m|м)?$/);
  if (!match) return null;
  const base = Number(match[1]);
  const unit = match[2];
  const tokens = unit === "m" || unit === "м" ? base * 1_000_000 : unit ? base * 1_000 : base < 10_000 ? base * 1_000 : base;
  return Number.isFinite(tokens) && tokens > 0 ? tokens : null;
};

/** Number field that commits on blur/Enter. Accepts "1,5" and, for tokens, "312k" / "1.2m". */
const ValueField: React.FC<{
  value: number;
  display: (value: number) => string;
  parse: (raw: string) => number | null;
  onCommit: (value: number) => void;
  label: string;
  suffix: string;
  presets: number[];
}> = ({ value, display, parse, onCommit, label, suffix, presets }) => {
  const [draft, setDraft] = useState(display(value));
  useEffect(() => setDraft(display(value)), [value, display]);
  const commit = (raw: string) => {
    const parsed = parse(raw);
    if (parsed == null) setDraft(display(value));
    else onCommit(parsed);
  };
  return (
    <div className="cvl-value">
      <label className="cvl-field">
        <input
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit((event.target as HTMLInputElement).value);
          }}
          aria-label={label}
          spellCheck={false}
        />
        <span>{suffix}</span>
      </label>
      <div className="cvl-presets">
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            className={`cvl-preset${preset === value ? " is-on" : ""}`}
            onClick={() => onCommit(preset)}
          >
            {display(preset)}
          </button>
        ))}
      </div>
    </div>
  );
};

type LeverKey = "memory" | "skills" | "compact";

/**
 * The chat's levers, right in the composer: one icon per lever (click = on/off),
 * with its value beside it (click = small popover to change it).
 */
const ComposerLevers: React.FC<Props> = ({
  memoryEnabled,
  onToggleMemory,
  memoryMinutes,
  onChangeMemoryMinutes,
  confirmOnMemory = false,
  onToggleConfirmOnMemory,
  skillsEnabled = false,
  onToggleSkills,
  compactEnabled = false,
  onToggleCompact,
  compactTokens = 312_000,
  onChangeCompactTokens,
  disabled = false,
}) => {
  const [open, setOpen] = useState<LeverKey | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleOpen = (key: LeverKey) => setOpen((current) => (current === key ? null : key));

  return (
    <div className="cvl" ref={rootRef}>
      <div className={`cvl-lever${memoryEnabled ? " is-on" : ""}`}>
        <button
          type="button"
          className="cvl-icon"
          onClick={onToggleMemory}
          aria-pressed={memoryEnabled}
          title={memoryEnabled ? `Память: вкл · ${formatDigDuration(memoryMinutes)} поиска перед ответом` : "Память: выкл — включить поиск в общей памяти перед ответом"}
          disabled={disabled}
        >
          <BrainCircuit className="w-3.5 h-3.5" />
          {memoryEnabled && confirmOnMemory ? <span className="cvl-mark" aria-hidden /> : null}
        </button>
        {(onChangeMemoryMinutes || onToggleConfirmOnMemory) && (
          <button type="button" className="cvl-val" onClick={() => toggleOpen("memory")} title="Настроить память" aria-expanded={open === "memory"}>
            {formatDigDuration(memoryMinutes)}
          </button>
        )}
        {open === "memory" && (
          <div className="cvl-pop" role="dialog" aria-label="Память">
            <div className="cvl-pop-head">
              <BrainCircuit className="w-3.5 h-3.5" />
              Память
              <span className={`cvl-state${memoryEnabled ? " is-on" : ""}`}>{memoryEnabled ? "вкл" : "выкл"}</span>
            </div>
            <div className="cvl-pop-hint">Перед ответом ищет в общей памяти всех чатов столько времени (секунды или минуты):</div>
            {onChangeMemoryMinutes && (
              <ValueField
                value={memoryMinutes}
                display={formatDigDuration}
                parse={parseDigDuration}
                onCommit={onChangeMemoryMinutes}
                label="Время поиска в памяти: 30с, 2м, 1м 30с"
                suffix=""
                presets={[0.25, 0.5, 1, 2, 5, 10]}
              />
            )}
            {onToggleConfirmOnMemory && (
              <button
                type="button"
                role="switch"
                aria-checked={confirmOnMemory}
                className={`cvl-opt${confirmOnMemory ? " is-on" : ""}`}
                onClick={onToggleConfirmOnMemory}
                title="Запрос сначала встаёт над полем ввода: Отправить, без памяти или Отклонить"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>подтверждать отправку с памятью</span>
                <span className={`cvl-switch${confirmOnMemory ? " is-on" : ""}`} aria-hidden>
                  <span />
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {onToggleSkills && (
        <div className={`cvl-lever${skillsEnabled ? " is-on" : ""}`}>
          <button
            type="button"
            className="cvl-icon"
            onClick={onToggleSkills}
            aria-pressed={skillsEnabled}
            title={skillsEnabled ? "Скиллы: вкл — скаут отбирает нужные скиллы перед стартом" : "Скиллы: выкл"}
            disabled={disabled}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {onToggleCompact && (
        <div className={`cvl-lever${compactEnabled ? " is-on" : ""}`}>
          <button
            type="button"
            className="cvl-icon"
            onClick={onToggleCompact}
            aria-pressed={compactEnabled}
            title={
              compactEnabled
                ? `Компиляция: вкл — на ${formatK(compactTokens)} история сжимается, работа идёт дальше`
                : "Компиляция: выкл"
            }
            disabled={disabled}
          >
            <Layers className="w-3.5 h-3.5" />
          </button>
          {onChangeCompactTokens && (
            <button type="button" className="cvl-val" onClick={() => toggleOpen("compact")} title="Порог компиляции" aria-expanded={open === "compact"}>
              {formatK(compactTokens)}
            </button>
          )}
          {open === "compact" && onChangeCompactTokens && (
            <div className="cvl-pop" role="dialog" aria-label="Компиляция">
              <div className="cvl-pop-head">
                <Layers className="w-3.5 h-3.5" />
                Компиляция
                <span className={`cvl-state${compactEnabled ? " is-on" : ""}`}>{compactEnabled ? "вкл" : "выкл"}</span>
              </div>
              <div className="cvl-pop-hint">Когда контекст дорастает до порога, история сжимается в сводку и агент продолжает:</div>
              <ValueField
                value={compactTokens}
                display={formatK}
                parse={parseTokens}
                onCommit={onChangeCompactTokens}
                label="Порог компиляции в токенах"
                suffix="ток"
                presets={[128_000, 200_000, 312_000, 500_000]}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ComposerLevers;
