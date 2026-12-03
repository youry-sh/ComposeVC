import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { ChevronDown } from "lucide-react";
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
import { visionPreviewsForStep, VisionPreviewCard } from "./vision-previews-for-step";
import { collectHistoricalToolSteps, toolKindSummary, ToolActivityList } from "./tool-activity-list";
import type { VisionPreviewImage } from "./web-search-results";

const INITIAL_VISIBLE_HISTORY_STEPS = 6;

const HistoricalToolSteps: React.FC<{
  steps: AgentToolProgress[];
  usedLabel: string;
  toolLabel: string;
  toolsPluralLabel: string;
  more?: string;
  moreCount?: string;
  collapse?: string;
  collapseUnits?: string;
  allUnitsCount?: string;
  /** The message already renders the same images as ordinary chat thumbnails. */
  hideVisionPreviewCard?: boolean;
}> = ({ steps, more, moreCount, collapse, collapseUnits, allUnitsCount, hideVisionPreviewCard }) => {
  const finished = collectHistoricalToolSteps(steps);
  const [showAll, setShowAll] = useState(false);
  if (finished.length === 0) return null;

  const seenPreviews = new Set<string>();
  const visionPreviews: VisionPreviewImage[] = [];
  for (const step of finished) {
    for (const preview of visionPreviewsForStep(step)) {
      const key = preview.path || preview.url || preview.fallbackUrl || preview.name || "";
      if (!key || seenPreviews.has(key)) continue;
      seenPreviews.add(key);
      visionPreviews.push(preview);
    }
  }

  const hasOverflow = finished.length > INITIAL_VISIBLE_HISTORY_STEPS;
  const displayedSteps = hasOverflow && !showAll ? finished.slice(0, INITIAL_VISIBLE_HISTORY_STEPS) : finished;
  const hiddenCount = finished.length - displayedSteps.length;

  return (
    <div className="tool-history is-inline-list">
      {!hideVisionPreviewCard && visionPreviews.length > 0 && <VisionPreviewCard previews={visionPreviews} />}
      <ToolActivityList
        steps={displayedSteps}
        more={more}
        moreCount={moreCount}
        collapse={collapse}
        collapseUnits={collapseUnits}
        allUnitsCount={allUnitsCount}
        hideVisionPreviews
      />
      {hasOverflow && (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className={`tool-history-more-btn${showAll ? " is-open" : ""}`}
        >
          <span>{showAll ? "Свернуть шаги" : `Показать ещё ${hiddenCount}`}</span>
          <ChevronDown size={12} strokeWidth={1.8} className="tool-history-more-chev" aria-hidden />
        </button>
      )}
    </div>
  );
};


function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minute = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;

  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < day * 7) return `${Math.floor(diff / day)}d ago`;
  return new Date(timestamp).toLocaleDateString();
}


const CHAT_HISTORY_PAGE_SIZE = 20;
export { HistoricalToolSteps, formatRelativeTime, CHAT_HISTORY_PAGE_SIZE };
