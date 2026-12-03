import { isSkillErrorCode } from "./skill-error-code";
import type { SkillTreeNode, SkillSummary, SkillsInstallResult, SkillsProgressEvent } from "./skill-summary";
import type { SkillsListInput, SkillsListResult, SkillsGetResult, SkillsFileResult, SkillsTreeResult, SkillsInstallInput, SkillsInstallCancelResult, SkillsRemoveResult, SkillsToggleResult, SkillsOkResult, SkillsGitCheckResult } from "./skills-install-input";
import type { SkillOutcome, SkillErrorCode, SkillErrorDetails, SkillFailure } from "./skill-error-code";
import type { InstallCancelInput, InstallCancelAck, InstallCommitInput, InstallCommitResult, ImportFolderInput, ImportResult, PreviewLockInput, PreviewLockResult, PreviewFileInput, PreviewFileResult, AddToIndexInput, AddToIndexResult, RemoveRecordInput, RemoveRecordResult } from "./skill-agent-usage";

/** `skills:tree`: root node of `<userData>/skills/<slug>` ("" = the skill root). */
export type SkillTreeData = { slug: string; tree: SkillTreeNode | null };

/** `skills:toggle`: the flag that is now on disk. */
export type SkillToggleData = { slug: string; enabled: boolean; summary?: SkillSummary };

/**
 * One slot tied to a skill, as main reports it: `[{id, name}]` (M11/A10). A
 * legacy build answers a flat `string[]` of names instead, so the parser accepts
 * both forms — and a mixed array as well.
 */
export type SkillAgentRef = { id: string; name?: string };


/** One raw `usedBy` entry of `skills:remove`: a name/id string or an agent ref. */
export type SkillUsedByEntry = string | SkillAgentRef;


/**
 * `skills:remove`: the folder is gone; `usedBy` lists agents that lost the slug.
 * `usedBy` is always names (`string[]`) no matter which wire form main answered
 * with: `readRemove` normalises `string[]`, `[{id, name}]` and a mixed array to
 * `name` (falling back to `id`), and an absent/odd field to `[]`.
 */
export type SkillRemoveData = { slug: string; removed: boolean; usedBy: string[] };

/** `skills:openFolder`: the folder the OS file manager opened. */
export type SkillOpenFolderData = { slug: string; path: string };

/** `skills:gitCheck`: whether `git` can be spawned at all. */
export type SkillGitCheckData = { installed: boolean; version: string };


/** Every member is optional: an older preload simply has no skills bridge. */
export type SkillsBridge = {
  /**
   * `skills:list`. The `{agentId}` argument is additive: a preload that predates
   * it takes no parameters and ignores the extra one (JS drops it), so the call
   * degrades to the plain library payload.
   */
  skillsList?: (input?: SkillsListInput) => Promise<SkillsListResult>;
  skillsGet?: (slug: string) => Promise<SkillsGetResult>;
  skillsFile?: (slug: string, relPath: string) => Promise<SkillsFileResult>;
  skillsTree?: (slug: string) => Promise<SkillsTreeResult>;
  skillsInstall?: (input: SkillsInstallInput) => Promise<SkillsInstallResult>;
  /**
   * `skills:installCancel` is one channel with two call forms: the legacy
   * positional install id (still used by the current modal) and the v2
   * `{jobId}` object, which answers `{cancelled:true}` in the M6 envelope.
   */
  skillsInstallCancel?: (
    input: string | InstallCancelInput
  ) => Promise<SkillsInstallCancelResult | SkillOutcome<InstallCancelAck>>;
  skillsRemove?: (slug: string) => Promise<SkillsRemoveResult>;
  /** Omitting `enabled` flips the current flag (menu-item behaviour). */
  skillsToggle?: (slug: string, enabled?: boolean) => Promise<SkillsToggleResult>;
  skillsOpenFolder?: (slug: string) => Promise<SkillsOkResult>;
  skillsGitCheck?: () => Promise<SkillsGitCheckResult>;
  onSkillsProgress?: (callback: (event: SkillsProgressEvent) => void) => () => void;

  // v2 channels (M7). Object arguments, `{ok, data}` / `{ok, error}` answers;
  // an older preload has none of them, so every call site goes through the
  // optional chaining in `skillsClient` below and degrades to MISSING_BRIDGE.
  /** Quarantine → `skills/<slug>` + index. Nothing is installed before this. */
  skillsInstallCommit?: (input: InstallCommitInput) => Promise<SkillOutcome<InstallCommitResult>>;
  /** Same preparation payload as install, from a folder picked in main. */
  skillsImportFolder?: (input: ImportFolderInput) => Promise<ImportResult>;
  skillsPreviewLock?: (input: PreviewLockInput) => Promise<SkillOutcome<PreviewLockResult>>;
  skillsPreviewFile?: (input: PreviewFileInput) => Promise<SkillOutcome<PreviewFileResult>>;
  skillsAddToIndex?: (input: AddToIndexInput) => Promise<SkillOutcome<AddToIndexResult>>;
  skillsRemoveRecord?: (input: RemoveRecordInput) => Promise<SkillOutcome<RemoveRecordResult>>;
};


export const skillsBridge = (): SkillsBridge =>
  (window.lopster ?? {}) as unknown as SkillsBridge;


export const MISSING_BRIDGE = "Skills are not available in this build (preload is missing the skills API).";


export const errorText = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === "string" && cause.trim()) return cause.trim();
  return "Unexpected error";
};


// ── v2 client (M7) ──────────────────────────────────────────────────────────

const failure = (
  code: SkillErrorCode,
  message: string,
  details?: SkillErrorDetails
): SkillFailure => ({ ok: false, error: { code, message, details: details ?? {} } });


const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;


/** Object view of any payload; an absent/odd payload reads as an empty record. */
const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});


const readErrorCode = (value: unknown): SkillErrorCode | null => {
  if (isSkillErrorCode(value)) return value;
  if (typeof value !== "string") return null;
  // Older builds answered with lowercase codes ("cancelled", "exists").
  const upper = value.trim().toUpperCase();
  return isSkillErrorCode(upper) ? upper : null;
};
export { failure, isRecord, asRecord, readErrorCode };
