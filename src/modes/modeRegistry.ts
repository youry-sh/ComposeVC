import React from "react";

export type AppModeId = "coding" | "cli-fast" | "studio" | "proxy" | "profile";
export type ShellViewId = "hub" | AppModeId;

export interface ModeEntryProps {
  onSelectMode: (next: ShellViewId) => void;
}

export interface AppModeDefinition {
  id: AppModeId;
  label: string;
  badge?: string;
  shortcut: string;
  /** Strictly lazy-loaded component — never imported or mounted while in Hub or another mode. */
  Component: React.LazyExoticComponent<React.ComponentType<ModeEntryProps>>;
}

const LazyCodingMode = React.lazy(() => import("./CodingModeEntry"));
const LazyCliFastMode = React.lazy(() => import("../features/clifast/CliFastWorkspace"));
const LazyStudioMode = React.lazy(() => import("./StudioModeEntry"));
const LazyProxyMode = React.lazy(() => import("./ProxyModeEntry"));
const LazyProfileMode = React.lazy(() => import("./ProfileModeEntry"));

export const APP_MODES: readonly AppModeDefinition[] = [
  {
    id: "coding",
    label: "Coding",
    shortcut: "1",
    Component: LazyCodingMode,
  },
  {
    id: "cli-fast",
    label: "Cli-fast",
    shortcut: "2",
    Component: LazyCliFastMode,
  },
  {
    id: "studio",
    label: "Studio",
    shortcut: "3",
    Component: LazyStudioMode,
  },
  {
    id: "proxy",
    label: "Proxy",
    shortcut: "4",
    Component: LazyProxyMode,
  },
  {
    id: "profile",
    label: "Profile",
    shortcut: "5",
    Component: LazyProfileMode,
  },
];

export function getModeDefinition(id: ShellViewId): AppModeDefinition | null {
  if (id === "hub") return null;
  return APP_MODES.find((m) => m.id === id) ?? null;
}
