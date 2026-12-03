import React, {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  Bot,
  Box,
  BrainCircuit,
  Check,
  FolderOpen,
  ChevronDown,
  Cpu,
  Download,
  Eye,
  Globe,
  Keyboard,
  Layers,
  Loader2,
  Mail,
  Mouse,
  Palette,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { PRIMARY } from "./settings-modal-props";
import { FieldLabel } from "./status-text";


const Field: React.FC<{
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  type?: string;
  onChange: (value: string) => void;
  suffix?: ReactNode;
}> = ({ label, value, placeholder, mono, type = "text", onChange, suffix }) => (
  <label className="grid min-w-0 gap-1.5">
    <FieldLabel>{label}</FieldLabel>
    <span className="relative block min-w-0">
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={`settings-field-input ${mono ? "font-mono" : ""} ${suffix ? "pr-8" : ""}`}
        style={{ caretColor: PRIMARY }}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-0 z-[1] flex w-8 items-center justify-center">
          <span className="pointer-events-auto flex h-7 w-7 items-center justify-center">{suffix}</span>
        </span>
      )}
    </span>
  </label>
);


/** Dark monochrome custom select — no OS white popup. */
type UiSelectOption = { value: string; label: string };


const UiSelect: React.FC<{
  value: string;
  options: UiSelectOption[];
  onChange: (value: string) => void;
  className?: string;
  compact?: boolean;
  ariaLabel?: string;
}> = ({ value, options, onChange, className = "", compact = false, ariaLabel }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value) || options[0];
  const label = selected?.label ?? "";

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`settings-square-select flex w-full min-w-0 items-center gap-1.5 rounded-md theme-input px-2 text-left text-ink-950 outline-none transition-colors hover:bg-ink-100 ${
          compact ? "h-7 text-[11px]" : "h-9 text-[12.5px]"
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ink-600 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          role="listbox"
          className="settings-square-select-menu absolute left-0 right-0 top-[calc(100%+4px)] z-[80] max-h-56 overflow-y-auto rounded-md theme-panel py-1 shadow-menu scrollbar-thin animate-fade-in"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value || "__empty"}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2 px-2.5 text-left outline-none transition-colors ${
                  compact ? "h-7 text-[11px]" : "h-8 text-[12px]"
                } ${active ? "bg-ink-150 text-ink-950" : "text-ink-800 hover:bg-ink-100 hover:text-ink-950"}`}
              >
                <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                {active ? <Check className="h-3.5 w-3.5 shrink-0 text-ink-700" /> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** Unified IDE toggle row: label/hint on the left, crisp monochrome lever on the right. */
const SettingsSwitch: React.FC<{
  checked: boolean;
  label: string;
  hint?: string;
  disabled?: boolean;
  title?: string;
  onChange: (next: boolean) => void;
}> = ({ checked, label, hint, disabled = false, title, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    title={title}
    onClick={() => onChange(!checked)}
    className={`st-switch-row ${checked ? "is-on" : ""}`}
  >
    <span className="st-switch-copy">
      <span className="st-switch-label">{label}</span>
      {hint ? <span className="st-switch-hint">{hint}</span> : null}
    </span>
    <span className={`st-switch-track ${checked ? "is-on" : ""}`} aria-hidden>
      <span className="st-switch-thumb" />
    </span>
  </button>
);

export { Field, UiSelect, SettingsSwitch };
export type { UiSelectOption };
