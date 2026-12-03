import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { WEB_SEARCH_COLLAPSED_COUNT, openExternalLink, getDomain } from "./extract-grep-match-count";


const WebSearchResults: React.FC<{
  results: { title: string; url: string; snippet?: string }[];
  moreCount?: string;
  collapse?: string;
}> = ({ results, moreCount, collapse }) => {
  const [expanded, setExpanded] = useState(false);
  if (!results.length) return null;

  const visible = expanded ? results : results.slice(0, WEB_SEARCH_COLLAPSED_COUNT);
  const hiddenCount = results.length - visible.length;
  const moreLabel = (moreCount || "more {n}").replace("{n}", String(hiddenCount));

  return (
    <div className="tool-web">
      {visible.map((result, index) => (
        <button
          key={`${result.url}-${index}`}
          onClick={() => openExternalLink(result.url)}
          className="tool-web-row"
          title={result.url}
        >
          <div className="tool-web-top">
            <span className="tool-web-domain">{getDomain(result.url)}</span>
            <span className="tool-web-title">{result.title}</span>
          </div>
          {result.snippet && <div className="tool-web-snippet">{result.snippet}</div>}
        </button>
      ))}
      {hiddenCount > 0 && (
        <button onClick={() => setExpanded(true)} className="tool-web-more">
          {moreLabel}
        </button>
      )}
      {expanded && results.length > WEB_SEARCH_COLLAPSED_COUNT && (
        <button onClick={() => setExpanded(false)} className="tool-web-more">
          {collapse || "collapse"}
        </button>
      )}
    </div>
  );
};


const WebFetchPreview: React.FC<{ url: string; title?: string; text?: string; truncated?: boolean }> = ({
  url,
  title,
  text,
  truncated,
}) => {
  return (
    <div className="tool-web">
      <button onClick={() => openExternalLink(url)} className="tool-web-row" title={url}>
        <div className="tool-web-top">
          <span className="tool-web-domain">{getDomain(url)}</span>
          <span className="tool-web-title">{title || url}</span>
        </div>
        {text && (
          <div className="tool-web-snippet">
            {text.slice(0, 160)}
            {truncated || text.length > 160 ? "…" : ""}
          </div>
        )}
      </button>
    </div>
  );
};


type VisionPreviewImage = {
  name?: string;
  path?: string;
  url?: string;
  /** Base64 copy from the tool message, used only when the original file is gone. */
  fallbackUrl?: string;
  mimeType?: string;
  width?: number;
  height?: number;
};


/**
 * Reads preview descriptors from a vision tool result. Live progress carries an
 * object, while a tool row restored from disk may carry the same payload as a
 * JSON string — accept both so the thumbnails survive a chat reload.
 */
function visionPreviewsFromResult(result: unknown): VisionPreviewImage[] {
  let data = result;
  if (typeof data === "string") {
    const raw = data.trim();
    if (!raw.startsWith("{")) return [];
    try {
      data = JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const list = (data as { previews?: unknown }).previews;
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 6)
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const preview = entry as Record<string, unknown>;
      const item: VisionPreviewImage = {
        name: typeof preview.name === "string" ? preview.name : undefined,
        path: typeof preview.path === "string" ? preview.path : undefined,
        url: typeof preview.url === "string" ? preview.url : undefined,
        fallbackUrl: typeof preview.fallbackUrl === "string" ? preview.fallbackUrl : undefined,
        mimeType: typeof preview.mimeType === "string" ? preview.mimeType : undefined,
        width: typeof preview.width === "number" ? preview.width : undefined,
        height: typeof preview.height === "number" ? preview.height : undefined,
      };
      return item.path || item.url ? item : null;
    })
    .filter((entry): entry is VisionPreviewImage => Boolean(entry));
}
export { WebSearchResults, WebFetchPreview, visionPreviewsFromResult };
export type { VisionPreviewImage };
