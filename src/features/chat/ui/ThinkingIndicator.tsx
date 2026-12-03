import React, { useEffect, useRef, useState } from "react";
import { ThinkingGlyph } from "./ThinkingGlyph";
import "./thinkingGlyph.css";

/** Each character re-mounts (and rolls in) only when it changes. */
const Rolling: React.FC<{ text: string }> = ({ text }) => {
  const chars = text.split("");
  return (
    <span className="tg-roll">
      {chars.map((ch, i) => (
        <span key={`${chars.length - i}-${ch}`} className="tg-roll-ch">
          {ch}
        </span>
      ))}
    </span>
  );
};

type ThinkingIndicatorProps = {
  label?: string;
  /** Show the second line (elapsed · tokens · tools) — the chat feed uses it, the rail does not. */
  meta?: boolean;
  /** Tool calls made so far in this turn. */
  toolCount?: number;
};

const formatElapsed = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

/** "Thinking · ≈1,234 tokens" → 1234 (the agent's own running token estimate). */
function tokensFromLabel(label?: string): number {
  const match = label?.match(/≈?\s*([\d][\d\s,.]*)\s*tokens/);
  if (!match) return 0;
  return Number(match[1].replace(/[^\d]/g, "")) || 0;
}

function statusText(label?: string): string {
  if (!label) return "";
  const cleaned = label
    .replace(/[·|]\s*≈?\s*[\d\s.,]+\s*tokens?\b/i, "")
    .replace(/…$/, "")
    .trim();
  if (!cleaned || /^(thinking|analyzing|coding)\b/i.test(cleaned)) return "";
  return cleaned;
}

export function ThinkingIndicator({ label, meta = false, toolCount = 0 }: ThinkingIndicatorProps) {
  const [elapsed, setElapsed] = useState(0);
  const needsClock = meta;

  useEffect(() => {
    if (!needsClock) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      if (!document.hidden) setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [needsClock]);

  const tokens = tokensFromLabel(label);
  // Rolling generation speed, not "all tokens / whole turn". The old formula
  // divided by total elapsed time, so a long tool run made a healthy model show
  // a fake "0.1 tok/s" and the chat felt broken. Sample only while tokens grow;
  // hide the chip when the stream is idle (tool work / waiting).
  const [rate, setRate] = useState(0);
  const rateSample = useRef({ tokens: 0, at: Date.now() });

  useEffect(() => {
    const now = Date.now();
    const prev = rateSample.current;
    if (tokens > prev.tokens) {
      const gap = (now - prev.at) / 1000;
      const seconds = gap > 8 ? 1 : Math.max(0.35, gap);
      const instant = (tokens - prev.tokens) / seconds;
      setRate((current) => (current > 0 ? current * 0.55 + instant * 0.45 : instant));
      rateSample.current = { tokens, at: now };
    } else if (tokens < prev.tokens) {
      rateSample.current = { tokens, at: now };
      setRate(0);
    }
  }, [tokens]);

  const rateFresh = Date.now() - rateSample.current.at < 3000;
  const shownRate = tokens > 0 && rateFresh ? rate : 0;
  const status = statusText(label);

  return (
    <div className={`thinking-block tg${meta ? " has-meta" : " is-compact"}`}>
      <div className="thinking-indicator" role="status" aria-live="polite" aria-label={status || "Thinking"}>
        <ThinkingGlyph size={meta ? 36 : 13} grid={meta ? 15 : 9} digits={meta} />
        <span className="thinking-status tg-shimmer">{status || "Thinking"}</span>
        {meta && shownRate > 0 ? (
          <span className="thinking-rate" title="Скорость генерации">
            <Rolling text={shownRate.toFixed(1)} /> tok/s
          </span>
        ) : null}
      </div>
      {meta ? (
        <div className="thinking-meta">
          <span>
            <Rolling text={formatElapsed(elapsed)} />
          </span>
          {tokens > 0 ? (
            <span>
              <Rolling text={tokens.toLocaleString()} /> tok
            </span>
          ) : null}
          {toolCount > 0 ? (
            <span>
              <Rolling text={String(toolCount)} /> tools
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default ThinkingIndicator;
