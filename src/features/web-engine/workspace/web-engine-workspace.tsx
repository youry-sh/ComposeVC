import React, { useCallback, useEffect, useRef, useState } from "react";
import { normalizeUrl } from "../../../utils/webEngineUrl";
import { clampZoomFactor, nextDeviceWidth } from "../../../utils/webEngineTools";
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Copy,
  Crosshair,
  TerminalSquare,
  ExternalLink,
  Check,
  Trash2,
  Search,
  Bug,
  Camera,
  Eraser,
  Smartphone,
  ZoomIn,
  ZoomOut,
  Maximize,
  AlertCircle,
  Code2,
  MousePointerClick,
} from "lucide-react";
import ChatMonoScroll from "../../chat/ui/ChatMonoScroll";
import DevInspectorModal from "../../devinspector/DevInspectorModal";
import { fromGuestElement } from "../../devinspector/webElementSnapshot";
import { locateTokens } from "../../devinspector/elementContext";
import type { DevInspectElement } from "../../devinspector/types";
import { MAX_LOGS, copyText, isDesktop, LEVEL_LABEL } from "./webview-element";
import { INSPECTOR_INSTALL } from "./inspector-install";
import { INSPECTOR_ON, INSPECTOR_OFF, describeLoadError, guestScrollbarCss, chromeUserAgent } from "./inspector-on";
import type { WebEngineWorkspaceProps, WebviewElement, LogEntry, ElementInfo, LogLevel } from "./webview-element";


const WebEngineWorkspace: React.FC<WebEngineWorkspaceProps> = ({
  chatKey,
  fallbackChatKey,
  rootPath,
  projectName,
}) => {
  const viewRef = useRef<WebviewElement | null>(null);
  const [draft, setDraft] = useState("");
  /** The page actually loaded; null until the first URL is opened. */
  const [url, setUrl] = useState<string | null>(null);
  /** `src` of the guest — set only when it is (re)mounted. */
  const [mountUrl, setMountUrl] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [inspectorOn, setInspectorOn] = useState(false);
  const [selectedEl, setSelectedEl] = useState<ElementInfo | null>(null);
  const [hoverEl, setHoverEl] = useState<ElementInfo | null>(null);
  const [selectedLogIds, setSelectedLogIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  /** Device-emulation viewport width; null = full desktop width. */
  const [deviceWidth, setDeviceWidth] = useState<number | null>(null);
  const [zoomFactor, setZoomFactorState] = useState(1);

  const seqRef = useRef(0);
  const inspectorOnRef = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const zoomRef = useRef(1);

  /* ── dev-ai: выбрать элемент САЙТА и отправить правку в мини-агента ── */
  const [devAiArmed, setDevAiArmed] = useState(false);
  const [devAiElement, setDevAiElement] = useState<DevInspectElement | null>(null);
  const [devAiShot, setDevAiShot] = useState("");
  const [devAiShotError, setDevAiShotError] = useState("");
  const devAiArmedRef = useRef(false);
  const devAiPickRef = useRef<((info: ElementInfo) => void) | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1600);
  }, []);

  const appendLog = useCallback((level: LogLevel, text: string, source: string) => {
    seqRef.current += 1;
    const id = `log-${seqRef.current}`;
    setLogs((prev) => {
      const next = prev.length >= MAX_LOGS ? prev.slice(prev.length - (MAX_LOGS - 1)) : prev;
      return [...next, { id, level, text, source, ts: Date.now() }];
    });
  }, []);

  const runInGuest = useCallback((code: string) => {
    const view = viewRef.current;
    if (view && typeof view.executeJavaScript === "function") {
      void view.executeJavaScript(code).catch(() => undefined);
    }
  }, []);

  // Load the bound URL (saved binding → localhost probe) whenever the chat changes.
  useEffect(() => {
    let cancelled = false;
    cancelledRef.current = false;
    setError(null);
    setLogs([]);
    setSelectedLogIds(new Set());
    setSelectedEl(null);
    setHoverEl(null);
    setUrl(null);
    setDraft("");
    setMountUrl(null);
    setTitle("");
    setLoading(false);
    setProbing(false);
    setDevtoolsOpen(false);
    inspectorOnRef.current = false;
    setInspectorOn(false);
    devAiArmedRef.current = false;
    setDevAiArmed(false);
    setDevAiElement(null);
    setDevAiShot("");
    setDevAiShotError("");

    const persist = (u: string) => {
      void window.lopster?.webEngineSetBinding(chatKey, u).catch(() => undefined);
      if (fallbackChatKey && fallbackChatKey !== chatKey) {
        void window.lopster?.webEngineSetBinding(fallbackChatKey, u).catch(() => undefined);
      }
    };

    (async () => {
      let targetUrl: string | null = null;
      let source: "primary" | "fallback" | "probe" = "primary";
      try {
        const binding = await window.lopster?.webEngineGetBinding(chatKey);
        if (!cancelled && binding && typeof binding.url === "string") targetUrl = binding.url;
      } catch {
        /* binding read is best-effort */
      }
      // A draft chat binds under `folder:`; once it has a session id the key is
      // `session:`. Try the folder key as a fallback so the URL is not lost.
      if (!cancelled && !targetUrl && fallbackChatKey && fallbackChatKey !== chatKey) {
        try {
          const binding = await window.lopster?.webEngineGetBinding(fallbackChatKey);
          if (!cancelled && binding && typeof binding.url === "string") {
            targetUrl = binding.url;
            source = "fallback";
          }
        } catch {
          /* binding read is best-effort */
        }
      }
      if (!cancelled && !targetUrl) {
        setProbing(true);
        try {
          const res = await window.lopster?.webEngineProbeLocalhost(rootPath);
          if (!cancelled && res?.ok && typeof res.url === "string") {
            targetUrl = res.url;
            source = "probe";
          }
        } catch {
          /* probe is best-effort */
        }
        if (!cancelled) setProbing(false);
      }
      if (cancelled) return;
      if (targetUrl) {
        setDraft(targetUrl);
        setUrl(targetUrl);
        setMountUrl(targetUrl);
        // Remember the auto-found / migrated URL so the chat reopens the same site.
        if (source !== "primary") persist(targetUrl);
      } else {
        setMountUrl(null);
        setUrl(null);
        setDraft("");
      }
    })();

    return () => {
      cancelled = true;
      cancelledRef.current = true;
    };
  }, [chatKey, fallbackChatKey, rootPath]);

  const go = useCallback(
    (raw: string) => {
      const next = normalizeUrl(raw);
      if (!next) {
        showToast("Введите корректный http(s) адрес");
        return;
      }
      setError(null);
      setDraft(next);
      setUrl(next);
      setSelectedEl(null);
      setHoverEl(null);
      void window.lopster?.webEngineSetBinding(chatKey, next).catch(() => undefined);
      if (fallbackChatKey && fallbackChatKey !== chatKey) {
        void window.lopster?.webEngineSetBinding(fallbackChatKey, next).catch(() => undefined);
      }
      const view = viewRef.current;
      if (view && typeof view.loadURL === "function") {
        void view.loadURL(next).catch(() => undefined);
      } else {
        setMountUrl(next);
      }
    },
    [chatKey, fallbackChatKey, showToast]
  );

  const copyUrl = useCallback(async () => {
    const current = url || draft;
    if (!current) {
      showToast("Сначала откройте сайт");
      return;
    }
    const ok = await copyText(current);
    showToast(ok ? "Скопировано" : "Не удалось скопировать");
  }, [url, draft, showToast]);

  const copyLogs = useCallback(async () => {
    if (!logs.length) {
      showToast("Консоль пуста");
      return;
    }
    const selected = logs.filter((l) => selectedLogIds.has(l.id));
    const toCopy = selected.length ? selected : logs;
    const text = toCopy
      .map((l) => `[${l.level.toUpperCase()}]${l.source ? ` ${l.source}` : ""} ${l.text}`)
      .join("\n");
    const ok = await copyText(text);
    showToast(ok ? "Логи скопированы" : "Не удалось скопировать");
  }, [logs, selectedLogIds, showToast]);

  const toggleLog = useCallback((id: string) => {
    setSelectedLogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearLogs = useCallback(() => {
    setLogs([]);
    setSelectedLogIds(new Set());
  }, []);

  const toggleInspector = useCallback(() => {
    const next = !inspectorOnRef.current;
    inspectorOnRef.current = next;
    setInspectorOn(next);
    if (next) {
      runInGuest(INSPECTOR_INSTALL);
      runInGuest(INSPECTOR_ON);
    } else {
      setSelectedEl(null);
      setHoverEl(null);
      runInGuest(INSPECTOR_OFF);
    }
  }, [runInGuest]);

  /** dev-ai: включаем пикер на странице сайта (тот же инспектор, но с агентом). */
  const startDevAi = useCallback(() => {
    if (!isDesktop) {
      showToast("dev-ai работает только в приложении");
      return;
    }
    if (!url) {
      showToast("Сначала откройте сайт");
      return;
    }
    devAiArmedRef.current = true;
    setDevAiArmed(true);
    if (!inspectorOnRef.current) {
      inspectorOnRef.current = true;
      setInspectorOn(true);
    }
    runInGuest(INSPECTOR_INSTALL);
    runInGuest(INSPECTOR_ON);
    showToast("dev-ai: кликните элемент на странице");
  }, [runInGuest, showToast, url]);

  const handleDevAiPick = useCallback(
    async (info: ElementInfo) => {
      const view = viewRef.current;
      const element = fromGuestElement(info, url || "");
      setDevAiShot("");
      setDevAiShotError("");
      // The inspector paints an outline ON the element — remove it before the shot.
      try {
        if (view) await view.executeJavaScript(INSPECTOR_OFF);
      } catch {
        /* outline cleanup is best-effort */
      }
      inspectorOnRef.current = false;
      setInspectorOn(false);

      const zoom = zoomRef.current || 1;
      const rect = info.rect;
      if (rect && typeof rect.width === "number" && typeof rect.height === "number") {
        try {
          const shot = await window.lopster?.devInspectCapture?.({
            rect: {
              x: Math.max(0, Math.round((rect.x || 0) * zoom)),
              y: Math.max(0, Math.round((rect.y || 0) * zoom)),
              width: Math.max(1, Math.round(rect.width * zoom)),
              height: Math.max(1, Math.round(rect.height * zoom)),
            },
            webContentsId:
              view && typeof view.getWebContentsId === "function" ? view.getWebContentsId() : undefined,
          });
          if (shot?.ok && shot.dataUrl) setDevAiShot(shot.dataUrl);
          else setDevAiShotError(shot?.error || "скриншот недоступен");
        } catch (error) {
          setDevAiShotError(error instanceof Error ? error.message : String(error));
        }
      } else {
        setDevAiShotError("перезагрузите страницу, чтобы обновить инспектор");
      }

      try {
        const located = await window.lopster?.devInspectLocate?.({
          tokens: locateTokens(element),
          rootPath,
          target: "web",
        });
        if (located?.ok) {
          element.sourceHits = located.hits || [];
          element.root = located.root || undefined;
          element.rootLabel = located.rootLabel || undefined;
        }
      } catch {
        /* locator is best-effort */
      }
      setDevAiElement(element);
    },
    [rootPath, url]
  );

  useEffect(() => {
    devAiPickRef.current = (info) => {
      void handleDevAiPick(info);
    };
  }, [handleDevAiPick]);

  const toggleDevTools = useCallback(() => {    const view = viewRef.current;
    if (!view || typeof view.openDevTools !== "function") return;
    try {
      if (devtoolsOpen) view.closeDevTools();
      else view.openDevTools();
      setDevtoolsOpen((prev) => !prev);
    } catch {
      /* devtools not available */
    }
  }, [devtoolsOpen]);

  const openExternal = useCallback(() => {
    const current = url || draft;
    if (!current) return;
    void window.lopster?.openExternal?.(current);
  }, [url, draft]);

  // ── New toolbar tools ──────────────────────────────────────────────────────

  const cycleDevice = useCallback(() => {
    setDeviceWidth((prev) => nextDeviceWidth(prev));
  }, []);

  const applyZoom = useCallback((factor: number) => {
    const next = clampZoomFactor(factor);
    zoomRef.current = next;
    setZoomFactorState(next);
    const view = viewRef.current;
    if (view && typeof view.setZoomFactor === "function") {
      try {
        view.setZoomFactor(next);
      } catch {
        /* zoom not available yet */
      }
    }
  }, []);

  const zoomIn = useCallback(() => applyZoom(zoomRef.current * 1.25), [applyZoom]);
  const zoomOut = useCallback(() => applyZoom(zoomRef.current / 1.25), [applyZoom]);
  const zoomReset = useCallback(() => applyZoom(1), [applyZoom]);

  const captureScreenshot = useCallback(async () => {
    const view = viewRef.current;
    if (!view || typeof view.getWebContentsId !== "function") {
      showToast("Скриншот недоступен");
      return;
    }
    try {
      const id = view.getWebContentsId();
      const res = await window.lopster?.webEngineCaptureScreenshot(id);
      showToast(res?.ok ? "Скриншот скопирован" : "Не удалось сделать скриншот");
    } catch {
      showToast("Не удалось сделать скриншот");
    }
  }, [showToast]);

  const clearCache = useCallback(async () => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const res = await window.lopster?.webEngineClearCache();
      if (res?.ok) {
        view.reloadIgnoringCache?.();
        showToast("Кэш очищен — перезагрузка");
      } else {
        showToast("Не удалось очистить кэш");
      }
    } catch {
      showToast("Не удалось очистить кэш");
    }
  }, [showToast]);

  const copyErrors = useCallback(async () => {
    const errors = logs.filter((l) => l.level === "error");
    if (!errors.length) {
      showToast("Ошибок в консоли нет");
      return;
    }
    const text = errors.map((l) => `[ERROR]${l.source ? ` ${l.source}` : ""} ${l.text}`).join("\n");
    const ok = await copyText(text);
    showToast(ok ? "Ошибки скопированы" : "Не удалось скопировать");
  }, [logs, showToast]);

  const copyElementHtml = useCallback(async () => {
    if (!selectedEl) {
      showToast("Сначала выберите элемент (⦿)");
      return;
    }
    const ok = await copyText(selectedEl.fullHtml || selectedEl.html || selectedEl.sel);
    showToast(ok ? "HTML скопирован" : "Не удалось скопировать");
  }, [selectedEl, showToast]);

  // Wire the guest's lifecycle to the toolbar + console + inspector.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !mountUrl) return;
    const onStart = () => {
      setLoading(true);
      setError(null);
    };
    const onStop = () => setLoading(false);
    const onNavigate = (event: Event) => {
      const next = (event as Event & { url?: string }).url;
      if (typeof next === "string" && next && !next.startsWith("devtools://")) {
        setDraft(next);
        setUrl(next);
      }
    };
    const onTitle = (event: Event) => {
      const next = (event as Event & { title?: string }).title;
      if (typeof next === "string") setTitle(next);
    };
    const onFail = (event: Event) => {
      const detail = event as Event & {
        errorCode?: number;
        errorDescription?: string;
        isMainFrame?: boolean;
        validatedURL?: string;
      };
      // -3 is ABORTED — a redirect or a cancelled load, not a real failure.
      if (detail.isMainFrame === false || detail.errorCode === -3) return;
      setLoading(false);
      const reason = describeLoadError(detail.errorCode, detail.errorDescription);
      const failedUrl = detail.validatedURL || url || "";
      setError(failedUrl ? `Не удалось открыть ${failedUrl} — ${reason}` : `Не удалось открыть страницу — ${reason}`);
      appendLog("error", `Failed to load ${failedUrl}: ${detail.errorDescription || String(detail.errorCode ?? "?")}`, "navigation");
    };
    const onConsole = (event: Event) => {
      const detail = event as Event & {
        level?: number;
        message?: string;
        line?: number;
        sourceId?: string;
      };
      const message = typeof detail.message === "string" ? detail.message : "";
      if (!message) return;
      if (message.startsWith("__CVC_IH__")) {
        try {
          setHoverEl(JSON.parse(message.slice("__CVC_IH__".length)) as ElementInfo);
        } catch {
          /* ignore malformed marker */
        }
        return;
      }
      if (message.startsWith("__CVC_IC__")) {
        try {
          const info = JSON.parse(message.slice("__CVC_IC__".length)) as ElementInfo;
          if (info.sel && info.sel !== "inspector-ready") {
            setSelectedEl(info);
            setHoverEl(null);
            // dev-ai: один клик по странице → модалка правки проекта сайта.
            if (devAiArmedRef.current) {
              devAiArmedRef.current = false;
              setDevAiArmed(false);
              devAiPickRef.current?.(info);
            }
          }
        } catch {
          /* ignore malformed marker */
        }
        return;
      }
      const levelMap: Record<string, LogLevel> = {
        "0": "verbose", "1": "info", "2": "warning", "3": "error",
        verbose: "verbose", info: "info", warning: "warning", error: "error",
      };
      const level = levelMap[String(detail.level ?? 1)] ?? "info";
      appendLog(level, message, typeof detail.sourceId === "string" ? detail.sourceId : "");
    };
    const onFinish = () => {
      setLoading(false);
      void view.insertCSS(guestScrollbarCss()).catch(() => undefined);
      if (typeof view.setZoomFactor === "function") {
        try {
          view.setZoomFactor(zoomRef.current);
        } catch {
          /* ignore */
        }
      }
      if (inspectorOnRef.current) {
        runInGuest(INSPECTOR_INSTALL);
        runInGuest(INSPECTOR_ON);
      }
    };
    const onDomReady = () => {
      void view.insertCSS(guestScrollbarCss()).catch(() => undefined);
      if (inspectorOnRef.current) {
        runInGuest(INSPECTOR_INSTALL);
        runInGuest(INSPECTOR_ON);
      }
    };

    view.addEventListener("did-start-loading", onStart);
    view.addEventListener("did-stop-loading", onStop);
    view.addEventListener("did-navigate", onNavigate);
    view.addEventListener("did-navigate-in-page", onNavigate);
    view.addEventListener("page-title-updated", onTitle);
    view.addEventListener("did-fail-load", onFail);
    view.addEventListener("console-message", onConsole);
    view.addEventListener("did-finish-load", onFinish);
    view.addEventListener("dom-ready", onDomReady);
    return () => {
      view.removeEventListener("did-start-loading", onStart);
      view.removeEventListener("did-stop-loading", onStop);
      view.removeEventListener("did-navigate", onNavigate);
      view.removeEventListener("did-navigate-in-page", onNavigate);
      view.removeEventListener("page-title-updated", onTitle);
      view.removeEventListener("did-fail-load", onFail);
      view.removeEventListener("console-message", onConsole);
      view.removeEventListener("did-finish-load", onFinish);
      view.removeEventListener("dom-ready", onDomReady);
    };
  }, [mountUrl, url, appendLog, runInGuest]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    go(draft);
  };

  const selectedInfo = selectedEl || hoverEl;
  const hasErrors = logs.some((l) => l.level === "error");
  // Tooltip suffixes: state the reason a disabled button is inactive.
  const noPageSuffix = url ? "" : " — сначала откройте сайт";
  const desktopTooltipSuffix = !isDesktop ? " — только в приложении" : !url ? " — сначала откройте сайт" : "";
  const noErrorsSuffix = hasErrors ? "" : " — ошибок в консоли нет";
  const noElementSuffix = selectedEl ? "" : " — выберите элемент в инспекторе";

  return (
    <div className="webengine-root">
      <div className="webengine-bar">
        <button type="button" className="webengine-btn" title="Назад" aria-label="Назад"
          onClick={() => viewRef.current?.goBack?.()} disabled={!url}>
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button type="button" className="webengine-btn" title="Вперёд" aria-label="Вперёд"
          onClick={() => viewRef.current?.goForward?.()} disabled={!url}>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button type="button" className="webengine-btn" title={loading ? "Стоп" : "Перезагрузить"} aria-label="Перезагрузить"
          onClick={() => (loading ? viewRef.current?.stop?.() : viewRef.current?.reload?.())} disabled={!url}>
          <RotateCw className={`w-3.5 h-3.5 ${loading ? "webengine-spin" : ""}`} />
        </button>

        <form className="webengine-form" onSubmit={submit}>
          <input
            className="webengine-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={probing ? "Ищу localhost…" : "http://localhost:3000"}
            spellCheck={false}
            aria-label="Адрес"
            title={title || undefined}
          />
          <button type="button" className="webengine-btn" title="Скопировать URL" aria-label="Скопировать URL" onClick={copyUrl}>
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button type="submit" className="webengine-btn webengine-btn-go" title="Открыть" aria-label="Открыть">
            <Search className="w-3.5 h-3.5" />
          </button>
        </form>

        <span className="webengine-bar-sep" />

        <button
          type="button"
          className={`webengine-btn ${inspectorOn ? "is-active" : ""}`}
          title="Инспектор элементов (наведение + клик)"
          aria-label="Инспектор"
          aria-pressed={inspectorOn}
          onClick={toggleInspector}
          disabled={!isDesktop || !url}
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className={`webengine-btn ${devAiArmed ? "is-active" : ""}`}
          title="dev-ai — кликнуть элемент сайта и попросить правку в его проекте"
          aria-label="dev-ai"
          aria-pressed={devAiArmed}
          onClick={startDevAi}
          disabled={!isDesktop || !url}
        >
          <MousePointerClick className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className={`webengine-btn webengine-btn-hideable ${devtoolsOpen ? "is-active" : ""}`}
          title="F12 — DevTools"
          aria-label="DevTools"
          onClick={toggleDevTools}
          disabled={!isDesktop || !url}
        >
          <Bug className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className={`webengine-btn ${consoleOpen ? "is-active" : ""}`}
          title="Консоль"
          aria-label="Консоль"
          aria-pressed={consoleOpen}
          onClick={() => setConsoleOpen((prev) => !prev)}
          disabled={!isDesktop}
        >
          <TerminalSquare className="w-3.5 h-3.5" />
        </button>
        <button type="button" className="webengine-btn webengine-btn-hideable" title="Открыть во внешнем браузере" aria-label="Открыть снаружи"
          onClick={openExternal} disabled={!url}>
          <ExternalLink className="w-3.5 h-3.5" />
        </button>

        <span className="webengine-bar-sep" />

        <button
          type="button"
          className={`webengine-btn ${deviceWidth ? "is-active" : ""}`}
          data-tooltip={`Режим устройства: мобильный → планшет → десктоп${noPageSuffix}`}
          data-tooltip-align="end"
          aria-label="Режим устройства"
          aria-pressed={deviceWidth !== null}
          onClick={cycleDevice}
          disabled={!url}
        >
          <Smartphone className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn"
          data-tooltip={`Уменьшить масштаб страницы${desktopTooltipSuffix}`}
          data-tooltip-align="end"
          aria-label="Уменьшить"
          onClick={zoomOut}
          disabled={!isDesktop || !url}
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn"
          data-tooltip={`Увеличить масштаб страницы${desktopTooltipSuffix}`}
          data-tooltip-align="end"
          aria-label="Увеличить"
          onClick={zoomIn}
          disabled={!isDesktop || !url}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn webengine-btn-hideable"
          data-tooltip={`Сбросить масштаб (${Math.round(zoomFactor * 100)}%)${desktopTooltipSuffix}`}
          data-tooltip-align="end"
          aria-label="Сбросить масштаб"
          onClick={zoomReset}
          disabled={!isDesktop || !url}
        >
          <Maximize className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn webengine-btn-hideable"
          data-tooltip={`Скриншот страницы в буфер обмена${desktopTooltipSuffix}`}
          data-tooltip-align="end"
          aria-label="Скриншот"
          onClick={captureScreenshot}
          disabled={!isDesktop || !url}
        >
          <Camera className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn webengine-btn-hideable"
          data-tooltip={`Очистить кэш и жёстко перезагрузить${desktopTooltipSuffix}`}
          data-tooltip-align="end"
          aria-label="Очистить кэш"
          onClick={clearCache}
          disabled={!isDesktop || !url}
        >
          <Eraser className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn"
          data-tooltip={`Скопировать все ошибки консоли${noErrorsSuffix}`}
          data-tooltip-align="end"
          aria-label="Скопировать ошибки"
          onClick={copyErrors}
          disabled={!hasErrors}
        >
          <AlertCircle className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="webengine-btn webengine-btn-hideable"
          data-tooltip={`Скопировать HTML выбранного элемента${noElementSuffix}`}
          data-tooltip-align="end"
          aria-label="Скопировать HTML элемента"
          onClick={copyElementHtml}
          disabled={!selectedEl}
        >
          <Code2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="webengine-main">
        <div className={`webengine-stage ${deviceWidth ? "is-device" : ""}`}>
          {mountUrl ? (
            isDesktop ? (
              <webview
                ref={viewRef}
                className="webengine-view"
                src={mountUrl}
                partition="persist:composevc-webengine"
                useragent={chromeUserAgent()}
                style={deviceWidth ? { width: deviceWidth, flex: "0 0 auto" } : undefined}
              />
            ) : (
              <iframe
                className="webengine-view"
                src={mountUrl}
                title="Web Engine"
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
                style={deviceWidth ? { width: deviceWidth, flex: "0 0 auto" } : undefined}
              />
            )
          ) : (
            <div className="webengine-empty">
              <p className="webengine-empty-title">
                {projectName && rootPath ? projectName : "Web Engine"}
              </p>
              <p>
                {probing
                  ? "Проверяю dev-сервер проекта…"
                  : "Введите адрес localhost или сайта выше, либо нажмите «Найти localhost»."}
              </p>
              <button
                type="button"
                className="webengine-probe-btn"
                onClick={() => {
                  setProbing(true);
                  void window.lopster
                    ?.webEngineProbeLocalhost(rootPath)
                    .then((res) => {
                      if (cancelledRef.current) return;
                      setProbing(false);
                      if (res?.ok && typeof res.url === "string") go(res.url);
                      else showToast("Localhost не найден — введите URL");
                    })
                    .catch(() => {
                      setProbing(false);
                      showToast("Localhost не найден — введите URL");
                    });
                }}
                disabled={probing}
              >
                <Search className="w-3.5 h-3.5" />
                {probing ? "Поиск…" : "Найти localhost"}
              </button>
              {!isDesktop && (
                <p className="webengine-note">Инспектор и консоль доступны в десктопном приложении.</p>
              )}
            </div>
          )}
          {error && (
            <div className="webengine-error">
              <span>{error}</span>
              <span className="webengine-error-hint">Недоступен — измените URL выше</span>
            </div>
          )}
        </div>

        <aside className="webengine-side">
          <section className="webengine-inspector">
            <header className="webengine-side-head">
              <span>Инспектор</span>
              {inspectorOn && <span className="webengine-live-dot" title="Активен" />}
            </header>
            {selectedInfo ? (
              <ChatMonoScroll className="webengine-inspector-body">
                <div className="webengine-el-row">
                  <code className="webengine-el-sel">{selectedInfo.sel || "—"}</code>
                  <button type="button" className="webengine-btn" title="Скопировать селектор" aria-label="Скопировать селектор"
                    onClick={() => void copyText(selectedInfo.sel).then((ok) => showToast(ok ? "Скопировано" : "Не удалось скопировать"))}>
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
                {selectedInfo.id && (
                  <div className="webengine-el-line"><span>id</span><code>{selectedInfo.id}</code></div>
                )}
                {selectedInfo.cls && (
                  <div className="webengine-el-line"><span>class</span><code>{selectedInfo.cls}</code></div>
                )}
                {selectedInfo.html && (
                  <div className="webengine-el-line webengine-el-block">
                    <span>html</span>
                    <pre>{selectedInfo.html}</pre>
                  </div>
                )}
                {selectedInfo.text && (
                  <div className="webengine-el-line webengine-el-block">
                    <span>text</span>
                    <pre>{selectedInfo.text}</pre>
                  </div>
                )}
              </ChatMonoScroll>
            ) : (
              <div className="webengine-inspector-empty">
                {inspectorOn
                  ? "Наведите курсор на элемент, клик — выбрать."
                  : "Включите инспектор (⦿) и наведите курсор."}
              </div>
            )}
          </section>

          <section className={`webengine-console ${consoleOpen ? "is-open" : ""}`}>
            <header className="webengine-side-head">
              <span>Консоль</span>
              <span className="webengine-side-acts">
                <button type="button" className="webengine-btn" title="Скопировать логи" aria-label="Скопировать логи" onClick={copyLogs}>
                  <Copy className="w-3 h-3" />
                </button>
                <button type="button" className="webengine-btn" title="Очистить" aria-label="Очистить" onClick={clearLogs}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            </header>
            <ChatMonoScroll className="webengine-console-list">
              {logs.length === 0 ? (
                <div className="webengine-console-empty">Логи появятся здесь</div>
              ) : (
                logs.map((log) => (
                  <button
                    key={log.id}
                    type="button"
                    className={`webengine-log ${selectedLogIds.has(log.id) ? "is-selected" : ""}`}
                    onClick={() => toggleLog(log.id)}
                    title="Выделить для копирования"
                  >
                    <span className={`webengine-log-level is-${log.level}`}>{LEVEL_LABEL[log.level]}</span>
                    <span className="webengine-log-text">{log.text}</span>
                  </button>
                ))
              )}
            </ChatMonoScroll>
          </section>
        </aside>
      </div>

      {devAiElement && (
        <DevInspectorModal
          element={devAiElement}
          screenshot={devAiShot}
          shotError={devAiShotError}
          rootPath={rootPath}
          target="web"
          title="dev-ai · Web Engine"
          labels={{
            selectModel: "Выбрать модель",
            noModelsConfigured: "Модели не настроены",
            searchModels: "Поиск моделей…",
            noModelsFound: "Модели не найдены",
          }}
          onClose={() => {
            setDevAiElement(null);
            setDevAiShot("");
            setDevAiShotError("");
          }}
        />
      )}

      {toast && <div className="webengine-toast"><Check className="w-3.5 h-3.5" />{toast}</div>}
    </div>
  );
};
export { WebEngineWorkspace };
