

const INSPECTOR_ON = `(function () { window.__cvcInspector = true; })(); void 0;`;

const INSPECTOR_OFF = `(function () {
  window.__cvcInspector = false;
  if (window.__cvcLast) {
    if (window.__cvcLast.__cvcPrev !== undefined) window.__cvcLast.style.outline = window.__cvcLast.__cvcPrev;
    window.__cvcLast = null;
  }
})(); void 0;`;


/* Injected into the guest page so the viewed site gets a scrollbar that
   matches the app's current theme (instead of the OS/default one). */
function guestScrollbarCss(): string {
  let thumb = "#e0e0df";
  let hover = "#f1f1f0";
  if (typeof document !== "undefined") {
    const cs = getComputedStyle(document.documentElement);
    thumb = cs.getPropertyValue("--scrollbar").trim() || thumb;
    hover = cs.getPropertyValue("--scrollbar-hover").trim() || hover;
  }
  return `::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background-color: ${thumb};
  border-radius: 4px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
::-webkit-scrollbar-thumb:hover { background-color: ${hover}; }
::-webkit-scrollbar-corner { background: transparent; }
html { scrollbar-width: thin; scrollbar-color: ${thumb} transparent; }`;
}


function chromeUserAgent(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return ua.replace(/\s?(Electron|ComposeVC)\/[^\s]+/gi, "").replace(/\s{2,}/g, " ").trim();
}


/** Short, plain-language reason for the common Chromium load error codes. */
function describeLoadError(code?: number, desc?: string): string {
  switch (code) {
    case -102:
      return "соединение отклонено — сервер не запущен или порт неверный";
    case -105:
      return "не удалось разрешить адрес";
    case -106:
      return "нет подключения к интернету";
    case -109:
      return "адрес недоступен";
    case -118:
      return "таймаут соединения";
    default:
      return desc || `ошибка загрузки (${code ?? "?"})`;
  }
}
export { INSPECTOR_ON, INSPECTOR_OFF, guestScrollbarCss, chromeUserAgent, describeLoadError };
