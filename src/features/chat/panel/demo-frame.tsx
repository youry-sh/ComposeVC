import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import type { DemoVariant } from "./demo-variant";


/** One sandboxed live frame; loads the variant file when the html is not in memory. */
const DemoFrame: React.FC<{ variant: DemoVariant; scale?: number; title: string }> = ({ variant, scale = 1, title }) => {
  const [html, setHtml] = useState(variant.html || "");
  useEffect(() => {
    if (variant.html || !variant.path) return;
    let alive = true;
    void window.lopster
      ?.readFile(variant.path)
      .then((text) => alive && setHtml(text || ""))
      .catch(() => alive && setHtml(""));
    return () => {
      alive = false;
    };
  }, [variant.html, variant.path]);
  const size = `${100 / scale}%`;
  return (
    <iframe
      title={`${title} — ${variant.name}`}
      className="demo-frame"
      sandbox="allow-scripts"
      srcDoc={html || "<body style='background:#000;color:#666;font:12px monospace;padding:16px'>файл демо недоступен</body>"}
      style={scale === 1 ? undefined : { width: size, height: size, transform: `scale(${scale})` }}
    />
  );
};
export { DemoFrame };
