import React from "react";
import { ThinkingGlyph } from "../chat/ui/ThinkingGlyph";
import "../chat/ui/thinkingGlyph.css";

interface StudioThinkingIndicatorProps {
  label?: string;
  toolCount?: number;
}

/** Studio uses the same Thinking glyph + shimmering label as the coding chat. */
export const StudioThinkingIndicator: React.FC<StudioThinkingIndicatorProps> = ({ label, toolCount = 0 }) => (
  <div className="thinking-block tg has-meta studio-tg" role="status" aria-live="polite" aria-label={label || "Thinking"}>
    <div className="thinking-indicator">
      <ThinkingGlyph size={26} grid={11} digits />
      <span className="thinking-status tg-shimmer">{label || "Thinking"}</span>
      {toolCount > 0 ? <span className="thinking-rate">{toolCount} tools</span> : null}
    </div>
  </div>
);
