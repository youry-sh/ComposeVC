/** Shared types for the Dev Inspector («мышка» в верхней панели). */

export type DevInspectRect = { x: number; y: number; width: number; height: number };

export type DevInspectCssRule = {
  selector: string;
  css: string;
  href?: string;
};

export type DevInspectSourceHit = {
  token: string;
  file: string;
  line: number;
  preview: string;
};

/** Snapshot of the DOM element the user clicked in pick mode. */
export type DevInspectElement = {
  selector: string;
  tag: string;
  id?: string;
  classes: string[];
  role?: string;
  text: string;
  html: string;
  rect: DevInspectRect;
  attributes: Record<string, string>;
  computed: Record<string, string>;
  ancestors: string[];
  componentChain: string[];
  cssRules: DevInspectCssRule[];
  sourceHits: DevInspectSourceHit[];
  page: { width: number; height: number };
  /** URL of the inspected page (Web Engine / dev-ai mode). */
  pageUrl?: string;
  root?: string;
  rootLabel?: string;
};

export type DevInspectToolName = "read_file" | "edit_file" | "create_file" | "delete_file";

export type DevInspectToolStep = {
  name: DevInspectToolName | string;
  path: string;
  ok: boolean;
  error?: string;
};

export type DevInspectSyntaxResult = {
  file: string;
  ok: boolean;
  error?: string;
};

export type DevInspectRunResult = {
  ok: boolean;
  /** Хотя бы одна правка реально применилась. */
  changed?: boolean;
  summary?: string;
  model?: string;
  provider?: string;
  steps?: DevInspectToolStep[];
  syntax?: DevInspectSyntaxResult[];
  files?: string[];
  error?: string;
  aborted?: boolean;
  requestId?: string;
  root?: string;
  rootLabel?: string;
};

export type DevInspectProgress = {
  requestId: string;
  type: "start" | "thinking" | "tool" | "done" | "error" | "retry";
  step?: number;
  max?: number;
  name?: string;
  path?: string;
  ok?: boolean;
  error?: string;
  summary?: string;
  model?: string;
};

export type DevInspectSettings = {
  version: number;
  modelId: string;
  skills: string[];
  updatedAt: string;
};

export type DevInspectSettingsResult = {
  ok: boolean;
  settings?: DevInspectSettings;
  chatModelId?: string;
  roots?: { app: string; resolved: string };
  error?: string;
};

export type DevInspectCaptureResult = {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  rect?: DevInspectRect;
  error?: string;
};

export type DevInspectLocateResult = {
  ok: boolean;
  root?: string;
  rootLabel?: string;
  hits?: DevInspectSourceHit[];
  error?: string;
};

export type DevInspectLocateInput = {
  tokens: string[];
  rootPath?: string | null;
  target?: "ide" | "web";
};

export type DevInspectCaptureInput = DevInspectRect | {
  rect: DevInspectRect;
  /** Guest <webview> webContents id — screenshots the site, not the IDE window. */
  webContentsId?: number;
};

export type DevInspectSkillBody = { slug: string; name: string; body: string };

export type DevInspectRunInput = {
  requestId: string;
  instruction: string;
  element: DevInspectElement;
  screenshotDataUrl: string;
  modelId?: string;
  skills?: DevInspectSkillBody[];
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  rootPath?: string | null;
  /** `ide` — правим интерфейс ComposeVC, `web` — проект сайта из Web Engine. */
  target?: "ide" | "web";
};
