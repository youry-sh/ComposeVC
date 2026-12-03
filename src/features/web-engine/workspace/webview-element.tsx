

/**
 * Web Engine — a full workspace tab for opening and testing a localhost (or any
 * http/s) site inside ComposeVC, with an address bar, a real Electron <webview>
 * preview, a built-in F12 (DevTools), an element inspector (hover highlight +
 * click-to-inspect) and a console with one-click copy.
 *
 * The URL is bound per-chat: `chatKey` (the session id, or the project folder as
 * a fallback) is the identity, so two chats never share one another's site.
 */

type WebviewElement = HTMLElement & {
  src: string;
  loadURL: (url: string) => Promise<void>;
  getURL: () => string;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  stop: () => void;
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>;
  insertCSS: (css: string) => Promise<string>;
  getWebContentsId: () => number;
  reloadIgnoringCache: () => void;
  setZoomFactor: (factor: number) => void;
  openDevTools: () => void;
  closeDevTools: () => void;
  isDevToolsOpened: () => boolean;
};


type LogLevel = "verbose" | "info" | "warning" | "error";

type LogEntry = { id: string; level: LogLevel; text: string; source: string; ts: number };


type ElementInfo = {
  sel: string;
  tag: string;
  id: string;
  cls: string;
  html: string;
  text: string;
  fullHtml?: string;
  /* rich payload, only sent for a click (dev-ai / HTML copy) */
  role?: string;
  classes?: string[];
  styles?: Record<string, string>;
  attrs?: Record<string, string>;
  ancestors?: string[];
  rules?: Array<{ selector?: string; css?: string; href?: string }>;
  rect?: { x?: number; y?: number; width?: number; height?: number };
  page?: { width?: number; height?: number };
};


interface WebEngineWorkspaceProps {
  /** Stable per-chat key (session id or project-folder fallback). */
  chatKey: string;
  /** Secondary key used while a chat has no session id yet (`folder:<path>`). */
  fallbackChatKey: string;
  rootPath: string | null;
  projectName: string;
}


/** True inside the desktop shell — the web preview has no <webview> tag in plain `vite`. */
const isDesktop = typeof window !== "undefined" && Boolean((window as { lopster?: unknown }).lopster);


const MAX_LOGS = 500;


const LEVEL_LABEL: Record<LogLevel, string> = {
  verbose: "VERB",
  info: "INFO",
  warning: "WARN",
  error: "ERRO",
};


/**
 * Address bar input → a URL. The engine is for local projects first, so
 * localhost / 127.0.0.1 / any host-with-port defaults to http://; a bare host
 * without a port (a public site) defaults to https://. Anything else is rejected
 * at this boundary so the rest of the workspace only ever sees a valid URL.
 * (Logic lives in src/utils/webEngineUrl.ts so it is unit-testable.)
 */

/** Clipboard write via main-process clipboard, with a DOM fallback for `vite`. */
async function copyText(text: string): Promise<boolean> {
  if (window.lopster?.webEngineCopyText) {
    try {
      const res = await window.lopster.webEngineCopyText(text);
      return res?.ok === true;
    } catch {
      /* fall through to DOM clipboard */
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
export { isDesktop, MAX_LOGS, LEVEL_LABEL, copyText };
export type { WebviewElement, LogLevel, LogEntry, ElementInfo, WebEngineWorkspaceProps };
