import React from "react";
import ReactDOM from "react-dom/client";
import AppShell from "./app/AppShell";
import "katex/dist/katex.min.css";
import "./styles/index.css";
import { initTheme } from "./styles/themes";

/** Окно настроек/usage — отдельный чанк: главное окно его не загружает. */
const ProxyPopup = React.lazy(() => import("./features/proxy/ProxyPopup"));

/**
 * Отложенные экраны лежат в отдельных чанках с хэшем в имени файла.
 * Если окно уже открыто, а dist пересобрали, старый URL исчезает и модуль
 * падает с "Failed to fetch dynamically imported module". Один раз
 * перезагружаем окно, чтобы подхватить актуальный index.html; флаг в URL
 * защищает от цикла, если чанк действительно битый.
 */
const CHUNK_RELOAD_FLAG = "cvcChunkReload";

function reloadForFreshChunks(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(CHUNK_RELOAD_FLAG) === "1") return;
    url.searchParams.set(CHUNK_RELOAD_FLAG, "1");
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

window.addEventListener("vite:preloadError", reloadForFreshChunks);

initTheme();

const popupView = new URLSearchParams(window.location.search).get("proxyPopup");
const rootElement = document.getElementById("root")!;

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <React.Suspense fallback={null}>
      {popupView === "usage" || popupView === "settings" ? (
        <ProxyPopup />
      ) : (
        <AppShell />
      )}
    </React.Suspense>
  </React.StrictMode>
);
