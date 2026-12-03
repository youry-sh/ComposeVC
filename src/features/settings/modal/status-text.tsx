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
import { AppLanguage, languageNames, Translation } from "../../../app/i18n";
import { transition } from "./settings-modal-props";
import type { SaveStatus } from "./settings-modal-props";


const StatusText: React.FC<{ status: SaveStatus; errorMsg: string | null; labels: Translation }> = ({ status, errorMsg, labels }) => {
  const visible = status !== "idle";
  const label =
    status === "dirty"
      ? labels.statusQueued
      : status === "saving"
        ? labels.statusSyncing
        : status === "saved"
          ? labels.statusSaved
          : status === "error"
            ? errorMsg || labels.statusError
            : "";
  const color =
    status === "error"
      ? "var(--danger)"
      : status === "saved"
        ? "var(--ink-950)"
        : status === "saving"
          ? "var(--ink-700)"
          : "var(--ink-600)";
  return (
    <span
      className="inline-block max-w-[140px] truncate text-[10px] tracking-[0.03em]"
      style={{
        color,
        opacity: visible ? 1 : 0,
        transform: visible ? "translate3d(0,0,0)" : "translate3d(0,3px,0)",
        transition,
        willChange: "opacity, transform",
      }}
    >
      {label}
    </span>
  );
};


const NavItem: React.FC<{
  active: boolean;
  icon: ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
}> = ({ active, icon, label, hint, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={label}
    aria-current={active ? "page" : undefined}
    className={`settings-nav-item ${active ? "is-active" : ""}`}
    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
  >
    <span className="settings-nav-icon">{icon}</span>
    <span className="settings-nav-label">
      {label}
      {hint ? <span className="settings-nav-hint">{hint}</span> : null}
    </span>
  </button>
);


const QuietButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; danger?: boolean }
> = ({ active, danger, className = "", style, ...props }) => (
  <button
    {...props}
    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-[11px] leading-none outline-none transition-colors disabled:opacity-40 ${
      active
        ? "theme-active-pill"
        : danger
          ? "ui-btn-danger h-7"
          : "theme-soft"
    } ${className}`}
    style={{
      color: danger
        ? "var(--danger)"
        : active
          ? "var(--active-fg)"
          : undefined,
      willChange: "opacity",
      ...style,
    }}
  />
);


const FieldLabel: React.FC<{ children: ReactNode }> = ({ children }) => (
  <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-ink-500">{children}</span>
);
export { StatusText, NavItem, QuietButton, FieldLabel };
