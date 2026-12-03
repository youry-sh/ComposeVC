import type { LucideIcon } from "lucide-react";
import {
  Bot,
  Cpu,
  FileText,
  Globe,
  History,
  Radar,
  User,
  Zap,
} from "lucide-react";

/**
 * Единый реестр вкладок. Источник правды для App и TitleBar:
 * локальных union-типов табов в них больше нет.
 *
 * `primary` — вкладка показывается в верхней навигации TitleBar;
 * остальные доступны из quickbar/хоткеев, но живут в том же реестре.
 * `icon` — запасная иконка: TitleBar сохраняет собственные фирменные
 * иконки для уже существующих табов и берёт эту, если своей нет.
 */
export type TabId =
  | "multiide"
  | "webengine"
  | "runner"
  | "prompts"
  | "kernel";

export type TabDefinition = {
  id: TabId;
  label: string;
  icon: LucideIcon;
  order: number;
  primary: boolean;
};

export const TABS: TabDefinition[] = [
  { id: "multiide", label: "MultiIDE", icon: Bot, order: 10, primary: true },
  { id: "runner", label: "Runner", icon: Zap, order: 40, primary: true },
  { id: "webengine", label: "WebEngine", icon: Globe, order: 70, primary: false },
  { id: "prompts", label: "Prompts", icon: FileText, order: 110, primary: false },
];

export const TAB_BY_ID: Record<TabId, TabDefinition> = TABS.reduce((acc, tab) => {
  acc[tab.id] = tab;
  return acc;
}, {} as Record<TabId, TabDefinition>);

export const PRIMARY_TABS: TabDefinition[] = TABS.filter((tab) => tab.primary).sort(
  (a, b) => a.order - b.order
);

export const DEFAULT_TAB_ID: TabId = "multiide";

export function isTabId(value: unknown): value is TabId {
  return typeof value === "string" && value in TAB_BY_ID;
}

export const TAB_IDS: TabId[] = TABS.map((tab) => tab.id);
