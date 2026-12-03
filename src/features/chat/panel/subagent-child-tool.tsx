import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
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
import { getToolMeta } from "./compaction-banner";
import { getToolSubtitle } from "./get-tool-subtitle";
import { AskUserCard } from "./ask-user-card";
import { AskOtpCard } from "./ask-otp-card";
import type { AskUserResult, AskOtpResult } from "./ask-user-result";


/**
 * Nested tool under a subagent unit — for ask_user / ask_otp wait show full answer cards
 * so the human can reply and that subagent continues (works for 2+ parallel asks).
 */
const SubagentChildTool: React.FC<{
  child: AgentToolProgress;
  unitLabel?: string;
}> = ({ child, unitLabel }) => {
  const childMeta = getToolMeta(child.name);
  const childSub = getToolSubtitle(child);
  const childRunning = child.type === "tool_start";
  const input = (child.input || {}) as Record<string, unknown>;
  const isAskUser = child.name === "ask_user";
  const otpAction = typeof input.action === "string" ? input.action : "wait";
  const otpIsWait = child.name === "ask_otp" && !String(otpAction).startsWith("generate");
  const askResult =
    isAskUser && child.type === "tool_end" && child.ok && child.result && typeof child.result === "object"
      ? (child.result as AskUserResult)
      : undefined;
  const otpResult =
    otpIsWait && child.type === "tool_end" && child.ok && child.result && typeof child.result === "object"
      ? (child.result as AskOtpResult)
      : undefined;
  const askQuestion =
    typeof input.question === "string" ? input.question : askResult?.question || "";
  const askOptions = Array.isArray(input.options)
    ? (input.options as unknown[]).map((o) => String(o || "").trim()).filter(Boolean)
    : [];
  const askMulti = input.multi_select === true;
  const askFree = input.allow_free_text !== false;
  const otpKind = typeof input.kind === "string" ? input.kind : otpResult?.kind || "otp";
  const otpDestination =
    (typeof input.destination === "string" && input.destination) ||
    (typeof input.email === "string" && input.email) ||
    (typeof input.phone === "string" && input.phone) ||
    otpResult?.destination ||
    "";
  const otpSite =
    (typeof input.site === "string" && input.site) ||
    (typeof input.service === "string" && input.service) ||
    otpResult?.site ||
    "";
  const otpQuestion =
    (typeof input.message === "string" && input.message) || otpResult?.question || "";
  const otpDigits = Math.max(0, Math.min(12, Number(input.digits) || 0));

  return (
    <div
      className={`tool-subagent-child ${
        childRunning ? "is-running" : child.ok === false ? "is-fail" : "is-done"
      }${isAskUser || otpIsWait ? " is-ask-child" : ""}`}
    >
      <div className="tool-subagent-child-line">
        <span className="tool-prompt" aria-hidden>
          $
        </span>
        <span className="tool-subagent-child-name">{childMeta.label}</span>
        {unitLabel && (isAskUser || otpIsWait) && (
          <span className="tool-subagent-child-unit" title={unitLabel}>
            {unitLabel}
          </span>
        )}
        {childSub && (
          <span className="tool-subagent-child-sub" title={childSub}>
            {childSub}
          </span>
        )}
      </div>
      {isAskUser && (
        <AskUserCard
          toolCallId={child.toolCallId}
          question={askQuestion}
          options={askOptions}
          multiSelect={askMulti}
          allowFreeText={askFree}
          isRunning={childRunning}
          result={askResult}
        />
      )}
      {otpIsWait && (
        <AskOtpCard
          toolCallId={child.toolCallId}
          kind={otpKind}
          destination={otpDestination}
          site={otpSite}
          question={otpQuestion}
          digits={otpDigits}
          isRunning={childRunning}
          result={otpResult}
        />
      )}
    </div>
  );
};


/** Sub-agent answers arrive as markdown; the compact preview shows plain text. */
function plainPreview(text: unknown, max: number): string {
  const plain = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, "$1$2")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "· ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}
export { SubagentChildTool, plainPreview };
