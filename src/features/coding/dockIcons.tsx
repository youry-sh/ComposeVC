import React from "react";

/**
 * Side dock glyphs (20×20). Hand-drawn duotone line icons: a 1.6 stroke plus a
 * soft filled accent (.duo) that lights up when the tab is active.
 */
type IconProps = { className?: string };

const base = {
  viewBox: "0 0 20 20",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};
const duo = { className: "duo", fill: "currentColor", stroke: "none" };

/** App mark: pixel asterisk */
export const DockLogo: React.FC<IconProps> = ({ className }) => (
  <svg viewBox="0 0 20 20" className={className} fill="currentColor" aria-hidden>
    <rect x="8.5" y="1.5" width="3" height="17" rx="0.6" />
    <rect x="1.5" y="8.5" width="17" height="3" rx="0.6" />
    <rect x="8.5" y="1.5" width="3" height="17" rx="0.6" transform="rotate(45 10 10)" opacity="0.55" />
    <rect x="8.5" y="1.5" width="3" height="17" rx="0.6" transform="rotate(-45 10 10)" opacity="0.55" />
    <rect x="7.5" y="7.5" width="5" height="5" rx="1" />
  </svg>
);

/** Chats workspace — stacked panes with a prompt caret */
export const DockChats: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect x="5.5" y="2.5" width="12" height="9" rx="2" strokeOpacity="0.5" />
    <rect {...duo} x="2.5" y="6.5" width="12" height="11" rx="2.2" fillOpacity="0.16" />
    <rect x="2.5" y="6.5" width="12" height="11" rx="2.2" />
    <path d="m5.5 10.5 2 1.6-2 1.6M9.5 14h2.5" />
  </svg>
);

/** Web engine — planet with a tilted ring */
export const DockWeb: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <circle {...duo} cx="10" cy="10" r="5.2" fillOpacity="0.16" />
    <circle cx="10" cy="10" r="5.2" />
    <path d="M2.4 13.6c-1-1.7 2.6-4.6 7.6-6.4s9.2-1.9 10-.2" transform="rotate(-8 10 10)" />
    <path d="M7.4 8.2c1 .9 2.6 1.4 4.6 1.2" strokeOpacity="0.55" />
  </svg>
);

/** Runner — rocket */
export const DockRunner: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path {...duo} d="M11.8 3.2c2.6-.8 4.6-.6 5 .0.6 0 .8 2.4 0 5L12.4 12.6 7.4 7.6Z" fillOpacity="0.16" />
    <path d="M7.4 7.6 11.8 3.2c2.6-.8 4.6-.6 5-.2.4.4.6 2.4-.2 5l-4.2 4.6Z" />
    <path d="M7.4 7.6H4.6L2.8 9.8l3 .8M12.4 12.6v2.8l-2.2 1.8-.8-3" />
    <circle cx="13.2" cy="6.8" r="1.2" />
    <path d="M4.8 15.2 3 17" strokeOpacity="0.6" />
  </svg>
);

/** Kernel — hex core with satellites */
export const DockKernel: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path {...duo} d="M10 3.4 15.6 6.6v6.8L10 16.6 4.4 13.4V6.6Z" fillOpacity="0.14" />
    <path d="M10 3.4 15.6 6.6v6.8L10 16.6 4.4 13.4V6.6Z" />
    <circle cx="10" cy="10" r="2" fill="currentColor" stroke="none" />
    <path d="M10 3.4V8M15.6 13.4 11.7 11M4.4 13.4 8.3 11" strokeOpacity="0.5" />
  </svg>
);

/** Prompts — card with a typing prompt */
export const DockPrompts: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <rect {...duo} x="3" y="3.5" width="14" height="13" rx="2.6" fillOpacity="0.14" />
    <rect x="3" y="3.5" width="14" height="13" rx="2.6" />
    <path d="M6.4 8.2 8.6 10l-2.2 1.8M10.6 12.4h3" />
    <circle cx="14.6" cy="6.4" r="0.6" fill="currentColor" stroke="none" />
  </svg>
);

/** MCP — two sockets joined by a plug */
export const DockMcp: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path {...duo} d="M7.2 8.2h5.6v2.6a2.8 2.8 0 0 1-5.6 0Z" fillOpacity="0.2" />
    <path d="M7.2 8.2h5.6v2.6a2.8 2.8 0 0 1-5.6 0ZM8.6 8.2V5M11.4 8.2V5M10 13.6v1.8" />
    <circle cx="10" cy="17" r="1.2" />
    <path d="M3 4.2h2.2M14.8 4.2H17" strokeOpacity="0.5" />
  </svg>
);

/** Memory graph — constellation */
export const DockGraph: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="m4.6 6 4.8 4M9.4 10l6-3.4M9.4 10l-.6 6M8.8 16l6.2-1.6M15.4 6.6l-.4 7.8" strokeOpacity="0.55" />
    <circle cx="4.6" cy="6" r="1.6" />
    <circle {...duo} cx="9.4" cy="10" r="2.2" fillOpacity="0.35" />
    <circle cx="9.4" cy="10" r="2.2" />
    <circle cx="15.4" cy="6.6" r="1.4" />
    <circle cx="8.8" cy="16" r="1.2" />
    <circle cx="15" cy="14.4" r="1.2" />
  </svg>
);

/** Providers — stacked model layers */
export const DockProviders: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path {...duo} d="M10 3 17 6.6 10 10.2 3 6.6Z" fillOpacity="0.2" />
    <path d="M10 3 17 6.6 10 10.2 3 6.6Z" />
    <path d="m3 10 7 3.6 7-3.6" strokeOpacity="0.75" />
    <path d="m3 13.4 7 3.6 7-3.6" strokeOpacity="0.45" />
  </svg>
);

/** Settings — tuning sliders */
export const DockSettings: React.FC<IconProps> = ({ className }) => (
  <svg {...base} className={className}>
    <path d="M3 5.5h6M13.4 5.5H17M3 10h2.6M9.8 10H17M3 14.5h8M15.4 14.5H17" />
    <circle {...duo} cx="11.2" cy="5.5" r="2" fillOpacity="0.3" />
    <circle cx="11.2" cy="5.5" r="2" />
    <circle cx="7.6" cy="10" r="2" />
    <circle cx="13.2" cy="14.5" r="2" />
  </svg>
);
