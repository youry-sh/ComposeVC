import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { Wrench, ChevronDown } from "lucide-react";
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
import { getToolMeta, extractReadFileStats } from "./compaction-banner";
import { extractGrepMatchCount } from "./extract-grep-match-count";
import { WebSearchResults, WebFetchPreview } from "./web-search-results";
import { visionPreviewsForStep, VisionPreviewCard } from "./vision-previews-for-step";
import { getToolSubtitle, getToolHumanTitle } from "./get-tool-subtitle";
import { AskUserCard } from "./ask-user-card";
import { AskOtpCard } from "./ask-otp-card";
import { editFileHunks, DiffPreview } from "./diff-preview";
import { SubagentCard } from "./subagent-card";
import { DemoDesignCard } from "./demo-design-card";
import type { AskUserResult, AskOtpResult } from "./ask-user-result";
import type { SubagentResult } from "./changed-files-summary";
import type { DemoDesignResult } from "./demo-variant";


const ToolActivityRow: React.FC<{
  step: AgentToolProgress;
  more?: string;
  moreCount?: string;
  collapse?: string;
  collapseUnits?: string;
  allUnitsCount?: string;
  /** Historical cards render one preview strip above the whole list instead. */
  hideVisionPreviews?: boolean;
}> = React.memo(({ step, more, moreCount, collapse, collapseUnits, allUnitsCount, hideVisionPreviews }) => {
  const meta = getToolMeta(step.name);
  const subtitle = getToolSubtitle(step);
  const humanTitle = getToolHumanTitle(step);
  const input = (step.input || {}) as Record<string, unknown>;
  const rawIsRunning = step.type === "tool_start";
  const failed = step.type === "tool_end" && step.ok === false;

  const bashResult =
    step.name === "bash" || step.name === "wsl" ? (step.result as { stdout?: string; stderr?: string } | undefined) : undefined;
  const bashOutput = bashResult ? (bashResult.stdout || bashResult.stderr || "").trim() : "";
  const bashReadResult =
    step.name === "bash_read" && step.result && typeof step.result === "object"
      ? (step.result as {
          id?: string;
          pid?: number;
          status?: string;
          exitCode?: number | null;
          output?: string;
          totalBytes?: number;
          newOutput?: boolean;
          logFile?: string;
        })
      : undefined;
  const bashBackgroundResult =
    (step.name === "bash" || step.name === "wsl") &&
    step.result &&
    typeof step.result === "object" &&
    (step.result as { background?: boolean }).background === true
      ? (step.result as { id?: string; pid?: number; logFile?: string; autoBackgrounded?: boolean })
      : undefined;
  // Live path keeps slim { matchCount }; historical path stores dense __toolText string.
  const grepMatchCount = step.name === "grep" ? extractGrepMatchCount(step.result) : 0;
  const readStats =
    step.name === "read_file" ? extractReadFileStats(step.result) : null;
  const webSearchResult =
    step.name === "web_search"
      ? (step.result as { results?: { title: string; url: string; snippet?: string }[]; engine?: string } | undefined)
      : undefined;
  const webFetchResult =
    step.name === "web_fetch"
      ? (step.result as { url?: string; title?: string; text?: string; truncated?: boolean } | undefined)
      : undefined;
  // vision returns compact preview descriptors (path or url) of the
  // pictures they looked at. History also carries a base64 fallback so the
  // thumbnails survive temp files being deleted after the render.
  const visionPreviews = visionPreviewsForStep(step);
  const askResult =
    step.name === "ask_user" && step.type === "tool_end" && step.ok && step.result && typeof step.result === "object"
      ? (step.result as AskUserResult)
      : undefined;
  const otpResult =
    step.name === "ask_otp" && step.type === "tool_end" && step.ok && step.result && typeof step.result === "object"
      ? (step.result as AskOtpResult)
      : undefined;
  const isSubTool =
    step.name === "spawn_subagent" ||
    step.name === "spawn_subagent_batch" ||
    step.name === "wait_subagents";
  const subResult =
    isSubTool && step.result && typeof step.result === "object"
      ? (step.result as SubagentResult)
      : undefined;
  const isBackgroundSpawn =
    (step.name === "spawn_subagent" || step.name === "spawn_subagent_batch") &&
    subResult?.background === true;
  const isRunning = rawIsRunning || isBackgroundSpawn;
  const askQuestion =
    typeof input.question === "string" ? input.question : askResult?.question || "";
  const askOptions = Array.isArray(input.options)
    ? (input.options as unknown[]).map((o) => String(o || "").trim()).filter(Boolean)
    : [];
  const askMulti = input.multi_select === true;
  const askFree = input.allow_free_text !== false;
  const otpAction = typeof input.action === "string" ? input.action : "wait";
  const otpIsWait = step.name === "ask_otp" && !String(otpAction).startsWith("generate");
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
    (typeof input.message === "string" && input.message) ||
    otpResult?.question ||
    "";
  const otpDigits = Math.max(0, Math.min(12, Number(input.digits) || 0));

  const stateClass = isRunning ? "is-running" : failed ? "is-fail" : "is-done";

  // Heavy/verbose tool payloads (diffs, bash output, web previews, args) render ONLY
  // after the user expands the row — the collapsed row is a single lightweight line.
  const hasSpecificDetails =
    step.name === "edit_file" ||
    step.name === "create_file" ||
    step.name === "bash" ||
    step.name === "bash_read" ||
    step.name === "wsl" ||
    step.name === "read_file" ||
    step.name === "grep" ||
    step.name === "web_search" ||
    step.name === "web_fetch";
  const hasGenericDetails =
    !isSubTool &&
    step.name !== "ask_user" &&
    step.name !== "ask_otp" &&
    step.name !== "demo_design" &&
    (Boolean(subtitle) || Object.keys(input).length > 0 || step.result !== undefined);
  const hasDetails = hasSpecificDetails || hasGenericDetails;

  const [open, setOpen] = useState(false);
  const [imageHidden, setImageHidden] = useState(false);
  const [imageOpen, setImageOpen] = useState(false);
  const generated =
    step.name === "generate_image" && step.type === "tool_end" && step.ok && step.result && typeof step.result === "object"
      ? (step.result as { __image?: { dataUrl?: string; name?: string }; path?: string })
      : undefined;
  const generatedSrc = generated?.__image?.dataUrl || "";

  return (
    <div
      className={`tool-row ${stateClass}${open ? " is-open" : ""}${
        step.name === "ask_user" || otpIsWait ? " is-ask" : ""
      }${isSubTool ? " is-subagent" : ""}${
        step.name === "spawn_subagent_batch" ? " is-batch" : ""
      }${
        step.name === "ask_otp" ? " is-otp" : ""
      }`}
      data-tool={step.name || undefined}
    >
      <div
        className={`tool-line${hasDetails ? " is-toggle" : ""}`}
        role={hasDetails ? "button" : undefined}
        tabIndex={hasDetails ? 0 : undefined}
        aria-expanded={hasDetails ? open : undefined}
        title={hasDetails ? (open ? "Свернуть детали" : `${meta.label}${subtitle ? ` · ${subtitle}` : ""}`) : undefined}
        onClick={hasDetails ? () => setOpen((value) => !value) : undefined}
        onKeyDown={
          hasDetails
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setOpen((value) => !value);
                }
              }
            : undefined
        }
      >
        <Wrench className="tool-wrench-ico" size={13} strokeWidth={1.65} aria-hidden />
        <span className="tool-human-title">{humanTitle}</span>
        {hasDetails && (
          <ChevronDown
            className={`tool-chev-ico${open ? " is-open" : ""}`}
            size={13}
            strokeWidth={1.75}
            aria-hidden
          />
        )}
        {isRunning && <span className="tool-live-pulse" aria-hidden />}
        {failed && <span className="tool-fail-badge" aria-hidden>✕</span>}
      </div>

      {generatedSrc && (
        <div className="gen-image-card">
          {imageHidden ? (
            <button type="button" className="gen-image-toggle" onClick={() => setImageHidden(false)}>
              Show image
            </button>
          ) : (
            <>
              <button type="button" className="gen-image-frame" onClick={() => setImageOpen(true)} title="Open">
                <img src={generatedSrc} alt={generated?.__image?.name || "generated"} draggable={false} />
              </button>
              <button type="button" className="gen-image-toggle" onClick={() => setImageHidden(true)}>
                Hide
              </button>
            </>
          )}
          {imageOpen && !imageHidden && createPortal(
            <div className="gen-image-lightbox" onClick={() => setImageOpen(false)} role="presentation">
              <img src={generatedSrc} alt={generated?.__image?.name || "generated"} draggable={false} />
            </div>,
            document.body,
          )}
        </div>
      )}

      {step.name === "demo_design" && (
        <DemoDesignCard
          toolCallId={step.toolCallId}
          input={input}
          isRunning={isRunning}
          result={
            step.type === "tool_end" && step.ok && step.result && typeof step.result === "object"
              ? (step.result as DemoDesignResult)
              : undefined
          }
        />
      )}

      {step.name === "ask_user" && (
        <AskUserCard
          toolCallId={step.toolCallId}
          question={askQuestion}
          options={askOptions}
          multiSelect={askMulti}
          allowFreeText={askFree}
          isRunning={isRunning}
          result={askResult}
        />
      )}

      {step.name === "ask_otp" && otpIsWait && (
        <AskOtpCard
          toolCallId={step.toolCallId}
          kind={otpKind}
          destination={otpDestination}
          site={otpSite}
          question={otpQuestion}
          digits={otpDigits}
          isRunning={isRunning}
          result={otpResult}
        />
      )}

      {step.name === "ask_otp" && !otpIsWait && step.type === "tool_end" && step.ok && otpResult && (
        <div className="tool-body">
          <div className="tool-body-line">
            →{" "}
            {otpResult.email ||
              otpResult.phone ||
              otpResult.full_name ||
              otpResult.identity?.email ||
              otpResult.identity?.phone ||
              otpResult.action ||
              "generated"}
          </div>
        </div>
      )}

      {isSubTool && (
        <SubagentCard
          step={step}
          isRunning={isRunning}
          failed={failed}
          result={subResult}
          more={more}
          collapse={collapse}
          collapseUnits={collapseUnits}
          allUnitsCount={allUnitsCount}
        />
      )}

      {open && (
        <div className="tool-drawer">
          <div className="tool-drawer-meta">
            <span className="tool-drawer-fn">{step.name || meta.label}</span>
            {subtitle ? <span className="tool-drawer-target">{subtitle}</span> : null}
          </div>
          {step.name === "read_file" &&
            step.type === "tool_end" &&
            step.ok &&
            readStats &&
            (readStats.returnedLines > 0 || readStats.totalLines > 0) && (
              <div className="tool-body">
                <div className="tool-body-line">
                  {readStats.truncated && readStats.totalLines > 0
                    ? `… ${readStats.returnedLines} / ${readStats.totalLines} lines`
                    : `… ${readStats.returnedLines || readStats.totalLines} lines`}
                </div>
              </div>
            )}

          {step.name === "edit_file" &&
            editFileHunks(input).map((hunk, index) => (
              <DiffPreview key={index} oldText={hunk.oldText} newText={hunk.newText} />
            ))}

          {step.name === "create_file" &&
            typeof input.content === "string" &&
            input.content.length > 0 && <DiffPreview oldText="" newText={input.content as string} />}

          {(step.name === "bash" || step.name === "wsl") && step.type === "tool_end" && step.ok && bashOutput && (
            <div className="tool-body">
              <pre className="tool-detail-pre">
                {bashOutput.split("\n").slice(0, 12).join("\n")}
              </pre>
            </div>
          )}

          {bashBackgroundResult && (
            <div className="tool-body">
              <div className="tool-body-line">
                background{bashBackgroundResult.autoBackgrounded ? " (auto)" : ""}
                {typeof bashBackgroundResult.pid === "number" ? ` · pid ${bashBackgroundResult.pid}` : ""}
                {bashBackgroundResult.id ? ` · ${bashBackgroundResult.id}` : ""}
              </div>
              {bashBackgroundResult.logFile ? (
                <div className="tool-body-line">{bashBackgroundResult.logFile}</div>
              ) : null}
            </div>
          )}

          {bashReadResult && (
            <div className="tool-body">
              <div className="tool-body-line">
                {bashReadResult.status || "running"}
                {bashReadResult.pid != null ? ` · pid ${bashReadResult.pid}` : ""}
                {bashReadResult.exitCode != null ? ` · exit ${bashReadResult.exitCode}` : ""}
                {typeof bashReadResult.totalBytes === "number"
                  ? ` · ${(bashReadResult.totalBytes / 1024).toFixed(1)} KB`
                  : ""}
                {bashReadResult.newOutput === false ? " · no new output" : ""}
              </div>
              {bashReadResult.output ? (
                <pre className="tool-detail-pre">
                  {bashReadResult.output.split("\n").slice(-20).join("\n")}
                </pre>
              ) : null}
              {bashReadResult.logFile ? (
                <div className="tool-body-line">{bashReadResult.logFile}</div>
              ) : null}
            </div>
          )}

          {step.name === "grep" && step.type === "tool_end" && step.ok && (
            <div className="tool-body">
              <div className="tool-body-line">
                … {grepMatchCount} match{grepMatchCount === 1 ? "" : "es"}
              </div>
            </div>
          )}

          {step.name === "web_search" && step.type === "tool_end" && step.ok && (
            <WebSearchResults
              results={webSearchResult?.results ?? []}
              moreCount={moreCount}
              collapse={collapse}
            />
          )}

          {step.name === "web_fetch" && step.type === "tool_end" && step.ok && webFetchResult?.url && (
            <WebFetchPreview
              url={webFetchResult.url}
              title={webFetchResult.title}
              text={webFetchResult.text}
              truncated={webFetchResult.truncated}
            />
          )}

          {!hasSpecificDetails && step.result !== undefined && step.result !== null && (
            <div className="tool-body">
              <pre className="tool-detail-pre">
                {(typeof step.result === "string"
                  ? step.result
                  : JSON.stringify(step.result, null, 2)
                ).slice(0, 600)}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Thumbnails stay visible without expanding the tool row: the point of
          `vision` is to show what the model actually looked at, right in chat. */}
      {!hideVisionPreviews && visionPreviews.length > 0 && step.type === "tool_end" && (
        <VisionPreviewCard previews={visionPreviews} />
      )}

      {failed && step.result != null && !isSubTool && (
        <div className="tool-body">
          <div className="tool-body-line is-fail">{String(step.result).slice(0, 400)}</div>
        </div>
      )}
    </div>
  );
});
export { ToolActivityRow };
