import React from "react";

/**
 * Unique IDE-style glyphs for the top bar (16×16, stroke-based).
 * Hand-drawn to match a technical/editor aesthetic — not stock lucide.
 */

type IconProps = { className?: string };

const base = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** MultiIDE — 2×2 editor panes, one focused */
export const IcoMulti: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1" />
    <rect x="9" y="1.5" width="5.5" height="5.5" rx="1" fill="currentColor" fillOpacity="0.35" strokeOpacity="0.6" />
    <rect x="1.5" y="9" width="5.5" height="5.5" rx="1" />
    <rect x="9" y="9" width="5.5" height="5.5" rx="1" />
  </svg>
);

/** Proxy — routed nodes with a link */
export const IcoProxy: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <circle cx="3.5" cy="12.5" r="2" />
    <circle cx="12.5" cy="3.5" r="2" />
    <path d="M5.2 10.8 L8 8 M8 8 L10.8 5.2" />
    <circle cx="8" cy="8" r="1.1" />
  </svg>
);

/** Runner — play inside a terminal window */
export const IcoRunner: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="M5.6 6 L8.6 8 L5.6 10 Z" fill="currentColor" stroke="none" />
    <path d="M10.4 6.6 h2.4 M10.4 9.4 h2.4" />
  </svg>
);

/** Settings — orange cog wheel (teeth as ticks around a faint rim, solid hub) */
export const IcoSettings: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className} style={{ color: "var(--graph-orange, #f0883e)" }}>
    <circle cx="8" cy="8" r="5.1" strokeOpacity="0.5" />
    <circle cx="8" cy="8" r="2.2" fill="currentColor" fillOpacity="0.22" />
    <path
      d="M8 0.9v1.9 M8 13.2v1.9 M0.9 8h1.9 M13.2 8h1.9 M3.0 3.0l1.35 1.35 M11.65 11.65l1.35 1.35 M13.0 3.0l-1.35 1.35 M4.35 11.65l-1.35 1.35"
      strokeOpacity="0.95"
    />
  </svg>
);

/** Providers — CPU chip */
export const IcoProviders: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect x="5" y="5" width="6" height="6" rx="1" />
    <path d="M8 3.4 V2 M8 14 v-1.4 M3.4 8 H2 M14 8 h-1.4" />
    <rect x="6.9" y="6.9" width="2.2" height="2.2" />
  </svg>
);

/** Web Engine — browser window with an inspector crosshair */
export const IcoWebEngine: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="M1.5 5.5 h13" />
    <circle cx="3.5" cy="4" r="0.6" fill="currentColor" stroke="none" />
    <path d="M6 12.5 v-2.5 a2 2 0 0 1 2 -2 h0 a2 2 0 0 1 2 2 v2.5 M8 10.5 v2" />
  </svg>
);

/** Usage — bar chart glyph (statistics) */
export const IcoUsage: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="M2.5 13.5 h11" />
    <rect x="3.2" y="8.5" width="1.8" height="5" rx="0.4" fill="currentColor" fillOpacity="0.45" />
    <rect x="6.2" y="5.5" width="1.8" height="8" rx="0.4" />
    <rect x="9.2" y="7" width="1.8" height="6.5" rx="0.4" fill="currentColor" fillOpacity="0.45" />
    <rect x="12.2" y="2.8" width="1.8" height="10.7" rx="0.4" fill="currentColor" fillOpacity="0.85" />
  </svg>
);

/** Blinds (Шторы) — chevron that opens/closes the future-tabs drawer under the top bar */
export const IcoBlinds: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="M3.5 6 L8 10.5 L12.5 6" />
  </svg>
);

/**
 * Prompts — a heavy prompt chevron with a raised cursor, one ghosted row above
 * so the glyph reads as "a library of lines" instead of a plain terminal.
 * Mixed weights keep it legible down to 12px.
 */
export const IcoPrompts: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="M3.1 4.6 L6.7 8 L3.1 11.4" strokeWidth="1.85" />
    <path d="M8.9 4.9 h4.5" strokeWidth="1.85" strokeOpacity="0.32" />
    <path d="M8.9 11.1 h3.1" strokeWidth="1.85" />
  </svg>
);

/** Memory graph — a glowing core with curved strands branching to nodes */
export const IcoMemoryGraph: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="8" r="1.9" fill="currentColor" fillOpacity="0.85" />
    <path d="M8 6.1 C7.6 4.6 6.4 3.6 4.4 3.2" />
    <path d="M9.8 8.4 C11.2 8.6 12.3 9.8 12.7 11.6" />
    <path d="M6.4 9 C5.6 10.4 4.4 11.4 3 11.6" strokeOpacity="0.7" />
    <path d="M9.4 6.7 C10.4 5.6 11.6 5 13 5" strokeOpacity="0.55" />
    <circle cx="3.6" cy="3.1" r="1.15" fill="currentColor" fillOpacity="0.3" />
    <circle cx="12.9" cy="12.3" r="1.15" fill="currentColor" fillOpacity="0.3" />
    <circle cx="2.4" cy="11.8" r="0.85" fill="currentColor" fillOpacity="0.25" />
    <circle cx="13.6" cy="4.9" r="0.85" fill="currentColor" fillOpacity="0.25" />
  </svg>
);

/** MCP — connector hub: solid core with four cabled plug stubs */
export const IcoMcp: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect
      x="5.2"
      y="5.2"
      width="5.6"
      height="5.6"
      rx="1.3"
      fill="currentColor"
      fillOpacity="0.16"
    />
    <circle cx="8" cy="8" r="1.05" fill="currentColor" stroke="none" />
    <path d="M8 5.2 V2.2 M8 10.8 V13.8 M5.2 8 H2.2 M10.8 8 H13.8" strokeOpacity="0.9" />
    <path d="M6.7 2.2 h2.6 M6.7 13.8 h2.6 M2.2 6.7 v2.6 M13.8 6.7 v2.6" />
  </svg>
);

/** Omniscout — orbital radar sweep with target lock */
export const IcoOmniscout: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="8" r="5.6" strokeOpacity="0.38" />
    <circle cx="8" cy="8" r="2.8" strokeOpacity="0.65" />
    <path d="M8 8 L12.2 3.8" />
    <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="12.2" cy="3.8" r="1" fill="currentColor" stroke="none" />
  </svg>
);

/** History (CVC) — local file timeline branch */
export const IcoHistory: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="M4.2 3.2 v9.6" strokeOpacity="0.6" />
    <circle cx="4.2" cy="4.2" r="1.5" fill="currentColor" fillOpacity="0.25" />
    <circle cx="4.2" cy="11.8" r="1.5" fill="currentColor" fillOpacity="0.25" />
    <path d="M5.7 5.2 C8.5 5.2 11.2 6.2 11.2 8.5" />
    <circle cx="11.2" cy="9.6" r="1.6" />
  </svg>
);

/** Dev Inspector — precision DOM reticle */
export const IcoDevInspect: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="M2.2 5.2 V2.8 a0.6 0.6 0 0 1 0.6 -0.6 H5.2" />
    <path d="M10.8 2.2 H13.2 a0.6 0.6 0 0 1 0.6 0.6 V5.2" />
    <path d="M13.8 10.8 V13.2 a0.6 0.6 0 0 1 -0.6 0.6 H10.8" />
    <path d="M5.2 13.8 H2.8 a0.6 0.6 0 0 1 -0.6 -0.6 V10.8" />
    <path d="M6.4 6.4 L11.5 8.5 L9.1 9.3 L8.3 11.7 Z" fill="currentColor" fillOpacity="0.3" />
  </svg>
);

/** Kernel — modular core matrix */
export const IcoKernel: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect x="4.5" y="4.5" width="7" height="7" rx="1.2" fill="currentColor" fillOpacity="0.14" />
    <rect x="6.7" y="6.7" width="2.6" height="2.6" rx="0.4" fill="currentColor" stroke="none" />
    <path d="M6.3 2.2 V4.5 M9.7 2.2 V4.5 M6.3 11.5 V13.8 M9.7 11.5 V13.8" strokeOpacity="0.7" />
    <path d="M2.2 6.3 H4.5 M2.2 9.7 H4.5 M11.5 6.3 H13.8 M11.5 9.7 H13.8" strokeOpacity="0.7" />
  </svg>
);

/** Profile — operator monogram frame */
export const IcoProfile: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="5.5" r="2.2" fill="currentColor" fillOpacity="0.18" />
    <path d="M3.4 13.4 C3.8 10.7 5.6 9.6 8 9.6 C10.4 9.6 12.2 10.7 12.6 13.4" />
  </svg>
);

/* ── Setup tab: status glyphs + language marks (24×24 stroke style) ───────── */

type SetupIconProps = { className?: string; style?: React.CSSProperties };

const setupBase = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** Download — arrow into a tray */
export const IcoDownload: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <path d="M12 3.5v10.2" />
    <path d="M8.2 10.4 12 14.2l3.8-3.8" />
    <path d="M4.5 16.5v2.2a1.8 1.8 0 0 0 1.8 1.8h11.4a1.8 1.8 0 0 0 1.8-1.8v-2.2" />
  </svg>
);

/** Installed — check inside a circle */
export const IcoCheckCircle: React.FC<SetupIconProps> = ({ className, style }) => (
  <svg {...setupBase} className={className} style={style}>
    <circle cx="12" cy="12" r="8.6" />
    <path d="M8 12.3l2.7 2.7 5.4-6" />
  </svg>
);

/** Failure — warning triangle */
export const IcoAlertTriangle: React.FC<SetupIconProps> = ({ className, style }) => (
  <svg {...setupBase} className={className} style={style}>
    <path d="M12 3.6 21 20H3z" />
    <path d="M12 9.4v4.6" />
    <circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none" />
  </svg>
);

/** Python — two interlocking snakes */
export const IcoPython: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <path d="M8.4 9.2V6.6a2.4 2.4 0 0 1 2.4-2.4h2.8a2.4 2.4 0 0 1 2.4 2.4v2.6" />
    <path d="M15.6 14.8v2.6a2.4 2.4 0 0 1-2.4 2.4h-2.8a2.4 2.4 0 0 1-2.4-2.4v-2.6" />
    <path d="M8.4 9.2h5.1a2.1 2.1 0 0 1 2.1 2.1v3.5" />
    <path d="M15.6 14.8h-5.1a2.1 2.1 0 0 1-2.1-2.1V9.2" />
    <circle cx="10.4" cy="6.9" r="0.6" fill="currentColor" stroke="none" />
    <circle cx="13.6" cy="17.1" r="0.6" fill="currentColor" stroke="none" />
  </svg>
);

/** Git — commit graph with a branch */
export const IcoGit: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <circle cx="6.4" cy="5" r="2.2" />
    <circle cx="6.4" cy="19" r="2.2" />
    <circle cx="17.6" cy="11.4" r="2.2" />
    <path d="M6.4 7.2v9.6" />
    <path d="M6.4 14.2c0-3.1 2.2-2.8 5.4-2.8h3.6" />
  </svg>
);

/** Go — three gopher speed lines plus a G */
export const IcoGo: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <path d="M2.6 8.6h5.4M1.8 12h6.2M2.6 15.4h5.4" />
    <path d="M20.8 9.2a6.4 6.4 0 1 0 .1 6.1v-3.2h-3.1" />
  </svg>
);

/** Rust — gear around a core */
export const IcoRust: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3.2v2.5M12 18.3v2.5M3.2 12h2.5M18.3 12h2.5M5.8 5.8l1.8 1.8M16.4 16.4l1.8 1.8M18.2 5.8l-1.8 1.8M7.6 16.4l-1.8 1.8" />
  </svg>
);

/** Web search — globe with a magnifier */
export const IcoWebSearch: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <circle cx="10.4" cy="10.4" r="6.6" />
    <path d="M3.8 10.4h13.2" />
    <path d="M10.4 3.8c2.4 3.6 2.4 9.6 0 13.2M10.4 3.8c-2.4 3.6-2.4 9.6 0 13.2" />
    <circle cx="17.4" cy="17.4" r="3.1" />
    <path d="M19.8 19.8l1.6 1.6" />
  </svg>
);

/** Node — шестиугольник модуля */
export const IcoNode: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <path d="M12 3.1l7.2 4.15v9.5L12 20.9l-7.2-4.15v-9.5z" />
    <path d="M12 8.2v5.1" />
    <circle cx="12" cy="16" r="1" fill="currentColor" stroke="none" />
  </svg>
);

/** Java — чашка кофе с паром */
export const IcoJava: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <path d="M4.6 10.4h11.2v4.3a3.4 3.4 0 0 1-3.4 3.4H8a3.4 3.4 0 0 1-3.4-3.4z" />
    <path d="M15.8 11.6h1.7a2.1 2.1 0 0 1 0 4.2h-1.7" />
    <path d="M8.2 7.6c-.9-.9.9-1.6 0-2.6M11.4 7.6c-.9-.9.9-1.6 0-2.6" />
  </svg>
);

/** ffmpeg — кадр плёнки с ключевым кадром */
export const IcoFfmpeg: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <rect x="3.4" y="5.6" width="17.2" height="12.8" rx="1.6" />
    <path d="M3.4 9.2h3.2M3.4 14.8h3.2M17.4 9.2h3.2M17.4 14.8h3.2" />
    <path d="M10.6 9.6l4.6 2.4-4.6 2.4z" />
  </svg>
);

/** Android — голова робота с антеннами */
export const IcoAndroid: React.FC<SetupIconProps> = ({ className }) => (
  <svg {...setupBase} className={className}>
    <path d="M5.4 16.6v-4a6.6 6.6 0 0 1 13.2 0v4a1.6 1.6 0 0 1-1.6 1.6H7a1.6 1.6 0 0 1-1.6-1.6z" />
    <path d="M7.6 6.4L6.2 4.4M16.4 6.4l1.4-2" />
    <circle cx="9.4" cy="12.4" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="14.6" cy="12.4" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);
