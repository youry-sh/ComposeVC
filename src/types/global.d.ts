import type {
  ProfileAsset,
  ProfileFlags,
  ProfileRecord,
  ProfileSetAssetResult,
  ProfileSnapshot,
} from "./profile";

type SizeworkoutEvent = {
  id: number;
  type: string;
  payload: unknown;
  createdAt: number;
};

type SizeworkoutWorkspace = {
  id: string;
  name: string;
  status: string;
  progress: number;
  activeTask: string | null;
  updatedAt: number;
  events: SizeworkoutEvent[];
};

type SizeworkoutUpdate = {
  workspaceId?: string;
  workspaceName?: string;
  status?: string;
  progress?: number;
  activeTask?: string | null;
  type?: string;
  payload?: unknown;
};

/** Personal work clock in the right-hand panel (`electron/system/workClock.cjs`). */
type WorkClockSnapshot = {
  running: boolean;
  paused: boolean;
  finished: boolean;
  remainingMs: number;
  durationMs: number;
  endsAt: number | null;
  now: number;
};

/**
 * Skills — SKILL.md library under `<userData>/skills/<slug>/SKILL.md`.
 *
 * M7: `src/features/skills/skillsApi.ts` is the single owner of the skills payload
 * types (SkillSummary, SkillTreeNode, SkillFrontmatter, the channel results and
 * the v2 error/envelope types). Nothing is redefined here: the names below are
 * re-exported so files that used to reach them through `global.d.ts` keep
 * resolving, and `window.lopster` is typed from the same declarations.
 */
import type {
  AddToIndexInput,
  AddToIndexResult,
  ImportFolderInput,
  ImportResult,
  InstallCancelAck,
  InstallCancelInput,
  InstallCommitInput,
  InstallCommitResult,
  PreviewFileInput,
  PreviewFileResult,
  PreviewLockInput,
  PreviewLockResult,
  RemoveRecordInput,
  RemoveRecordResult,
  SkillFrontmatter,
  SkillInstallPreparation,
  SkillOutcome,
  SkillSummary,
  SkillTreeNode,
  SkillsFileResult as SkillFileResult,
  SkillsGetResult as SkillGetResult,
  SkillsGitCheckResult as SkillGitCheckResult,
  SkillsInstallCancelResult as SkillInstallCancelResult,
  SkillsInstallInput,
  SkillsInstallResult as SkillInstallResult,
  SkillsListInput,
  SkillsListResult as SkillListResult,
  SkillsOkResult as SkillOpenFolderResult,
  SkillsProgressEvent,
  SkillsRemoveResult as SkillRemoveResult,
  SkillsToggleResult as SkillToggleResult,
  SkillsTreeResult as SkillTreeResult,
} from "../features/skills/skillsApi";

export type {
  SkillFileResult,
  SkillFrontmatter,
  SkillGetResult,
  SkillGitCheckResult,
  SkillInstallCancelResult,
  SkillInstallResult,
  SkillListResult,
  SkillOpenFolderResult,
  SkillRemoveResult,
  SkillSummary,
  SkillToggleResult,
  SkillTreeNode,
  SkillTreeResult,
  SkillsListInput,
  SkillsProgressEvent,
};

import { AgentToolProgress, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats, GlobalMemoryGraph, ChatExecutionRequest, ChatExecutionResponse, ChatMessage, ChatRequestMessage, ChatSession, ChatSessionPage, ChatSessionSummary, CompactChatRequest, CompactChatResponse, DuplicateChatSessionResult, FileNode, ProblemItem, ProjectSearchResult, ProviderConfig, RunnerJob, RunnerReport, RunnerReportSummary, RunnerProgressPayload, RunnerTrashEntry } from "./";
import type {
  DevInspectCaptureInput,
  DevInspectCaptureResult,
  DevInspectLocateInput,
  DevInspectLocateResult,
  DevInspectProgress,
  DevInspectRunInput,
  DevInspectRunResult,
  DevInspectSettingsResult,
} from "../features/devinspector/types";

/** Snapshot of a chat folder's repository — see electron/system/gitService.cjs */
export type GitStatus =
  | { isRepo: false; reason: "no-folder" | "not-a-repo" | "git-missing" | "error"; error?: string }
  | {
      isRepo: true;
      root: string;
      folderName: string;
      /** owner/repo from the origin URL, or the folder name when there is no remote */
      repoName: string;
      remoteUrl: string | null;
      branch: string | null;
      upstream: string | null;
      detached: boolean;
      ahead: number;
      behind: number;
      staged: number;
      modified: number;
      untracked: number;
      conflicted: number;
      dirty: boolean;
      lastCommit: { hash: string; subject: string; author: string; when: string } | null;
    };

export type GitAutoCommitResult = {
  ok: boolean;
  committed: boolean;
  /** Why nothing was committed — clean, conflicts, merge-in-progress, too-many, … */
  reason?: string;
  hash?: string | null;
  message?: string;
  files?: number;
  error?: string;
};

export type GitAutoPushResult = {
  ok: boolean;
  pushed: boolean;
  /** nothing-to-push, behind, detached, push-failed, not-a-repo, error */
  reason?: string;
  commits?: number;
  branch?: string;
  behind?: number;
  output?: string;
  error?: string;
};

export type GitBranch = { name: string; current: boolean };
export type GitChangedFile = { code: string; staged: boolean; path: string };
export type GitCommit = { hash: string; subject: string; author: string; when: string };
