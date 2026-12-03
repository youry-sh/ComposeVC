import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";
import { visionPreviewsFromResult } from "./web-search-results";
import type { VisionPreviewImage } from "./web-search-results";


/** Merge path/url descriptors from the result with the base64 fallback copy. */
function visionPreviewsForStep(step: AgentToolProgress): VisionPreviewImage[] {
  if (step.name !== "vision" && step.name !== "vision_godot") return [];
  const fromResult = visionPreviewsFromResult(step.result);
  const fallbacks = step.visionFallback || [];
  return fromResult.length
    ? fromResult.map((preview, index) => ({
        ...preview,
        fallbackUrl: preview.fallbackUrl || fallbacks[index]?.url,
      }))
    : fallbacks.map((fallback, index) => ({
        name: fallback.name || `image-${index + 1}`,
        mimeType: fallback.mimeType,
        url: fallback.url,
      }));
}


/**
 * Thumbnails of the image(s) a `vision` call actually looked at.
 * The tool returns compact path/url descriptors (never base64), so local files are
 * resolved through the readMedia IPC on demand and survive a chat reload.
 */
const VisionPreviewCard: React.FC<{ previews: VisionPreviewImage[] }> = ({ previews }) => {
  const [sources, setSources] = useState<string[]>([]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  // Identity of the preview set — the array is rebuilt on every parent render.
  const key = previews.map((preview) => preview.path || preview.url || preview.name || "").join("|");

  useEffect(() => {
    let cancelled = false;
    setSources([]);
    const resolve = async () => {
      const next = await Promise.all(
        previews.map(async (preview) => {
          const remote = String(preview.url || "");
          if (/^(https?:|file:|data:)/i.test(remote)) return remote;
          if (!preview.path) return preview.fallbackUrl || "";
          try {
            const loaded = await window.lopster?.readMediaFile?.(preview.path);
            return loaded?.dataUrl || preview.fallbackUrl || "";
          } catch {
            return preview.fallbackUrl || "";
          }
        })
      );
      if (!cancelled) setSources(next);
    };
    void resolve();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!previews.length) return null;
  const active = openIndex != null ? sources[openIndex] || "" : "";

  return (
    <div className="gen-image-card vision-image-card">
      <div className="vision-image-grid">
        {previews.map((preview, index) => {
          const src = sources[index] || "";
          const label = preview.name || `image ${index + 1}`;
          const hint = preview.path || preview.url || label;
          return (
            <figure key={`${label}-${index}`} className="vision-image-figure">
              {src ? (
                <button
                  type="button"
                  className="gen-image-frame"
                  onClick={() => setOpenIndex(index)}
                  title={`Open ${label}`}
                >
                  <img src={src} alt={label} draggable={false} />
                </button>
              ) : (
                <div className="vision-image-pending" title={hint}>
                  {label}
                </div>
              )}
              <figcaption className="vision-image-caption" title={hint}>
                {label}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {openIndex != null && active && createPortal(
        <div className="gen-image-lightbox" onClick={() => setOpenIndex(null)} role="presentation">
          <img src={active} alt={previews[openIndex]?.name || "image"} draggable={false} />
        </div>,
        document.body,
      )}
    </div>
  );
};
export { visionPreviewsForStep, VisionPreviewCard };
