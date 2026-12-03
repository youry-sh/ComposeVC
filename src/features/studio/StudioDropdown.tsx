import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Trash2 } from "lucide-react";

export interface StudioDropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
}

interface StudioDropdownProps {
  value: string;
  options: StudioDropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  icon?: React.ReactNode;
  placement?: "top" | "bottom";
  align?: "left" | "right";
  className?: string;
  triggerClassName?: string;
  menuMinWidth?: number;
  title?: string;
  disabled?: boolean;
  onDeleteOption?: (value: string) => void;
}

export const StudioDropdown: React.FC<StudioDropdownProps> = ({
  value,
  options,
  onChange,
  placeholder = "Выбрать...",
  icon,
  placement = "bottom",
  align = "left",
  className = "",
  triggerClassName = "",
  menuMinWidth = 180,
  title,
  disabled = false,
  onDeleteOption,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((o) => o.value === value) || null;

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative inline-flex ${className}`}>
      <button
        type="button"
        disabled={disabled}
        title={title}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`h-7 px-2.5 rounded-md border border-white/[0.1] bg-[#151514] hover:bg-[#161615] hover:border-white/[0.2] text-[11px] text-zinc-200 inline-flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          open ? "border-white/30 bg-[#161615]" : ""
        } ${triggerClassName}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="shrink-0 text-zinc-400">{icon}</span>}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 text-zinc-500 transition-transform duration-150 ${
            open ? "rotate-180 text-zinc-300" : ""
          }`}
        />
      </button>

      {open && (
        <div
          style={{ minWidth: menuMinWidth }}
          className={`absolute z-[90] max-w-[320px] max-h-[260px] overflow-y-auto rounded-md border border-white/[0.14] bg-[#151514] p-1 shadow-[0_14px_36px_rgba(0,0,0,0.85)] backdrop-blur-md ${
            placement === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"
          } ${align === "right" ? "right-0" : "left-0"}`}
        >
          {options.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-zinc-500 font-mono">Нет вариантов</div>
          ) : (
            options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <div
                  key={opt.value}
                  className={`group w-full rounded-[4px] flex items-center gap-1 transition-colors ${
                    isSelected
                      ? "bg-white/[0.11] text-white"
                      : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <button
                    type="button"
                    disabled={opt.disabled}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className="flex-1 min-w-0 px-2 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] leading-tight truncate font-medium">{opt.label}</div>
                      {opt.sublabel && (
                        <div className="text-[10px] leading-tight text-zinc-500 truncate mt-0.5 font-mono">
                          {opt.sublabel}
                        </div>
                      )}
                    </div>
                    <Check
                      className={`w-3.5 h-3.5 shrink-0 transition-opacity ${
                        isSelected ? "opacity-100 text-white" : "opacity-0"
                      }`}
                    />
                  </button>
                  {onDeleteOption && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteOption(opt.value);
                      }}
                      title="Удалить"
                      className="mr-1 w-6 h-6 rounded inline-flex items-center justify-center text-zinc-500 hover:text-red-400 hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
