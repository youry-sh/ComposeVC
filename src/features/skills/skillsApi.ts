/**
 * Typed access layer for the skills IPC surface (`window.lopster.skills*`).
 *
 * The renderer never talks to the filesystem directly: every read/write goes
 * through these endpoints. The payloads are declared locally — a narrow view of
 * the preload contract — so the panel degrades to a readable error instead of a
 * crash when a build ships without the skills API, and so the UI only relies on
 * the fields it actually renders.
 *
 * This module is the single owner of the skills types (M7): `global.d.ts`
 * re-exports them for `window.lopster` instead of declaring its own copies.
 * Every member of `SkillsBridge` is optional, and the v2 channels are reached
 * through `skillsClient`, which never throws and never resolves to `undefined`.
 */
export { SKILL_ERROR_CODES, isSkillErrorCode } from "./api/skill-error-code";
export { skillsBridge, MISSING_BRIDGE, errorText } from "./api/skill-tree-data";
export { readInstallPreparation } from "./api/read-file";
export { skillsClient } from "./api/skills-client";
export { formatSkillBytes, formatSkillDate, joinSkillPath, splitFrontmatter, isSkillMarkdownName, sortSkillTree, normalizeSkillTree } from "./api/format-skill-bytes";
export { countSkillFiles, describeInstallError, isCancelCode } from "./api/count-skill-files";
export type { SkillSummary, SkillTreeNode, SkillDetail, SkillsInstallPhase, InstallProgress, SkillsProgressEvent, SkillsInstallResult } from "./api/skill-summary";
export type { SkillsInstallInput, SkillsListInput, SkillsCatalogStats, SkillsListResult, SkillsGetResult, SkillsFileResult, SkillsTreeResult, SkillsOkResult, SkillsToggleResult, SkillsRemoveResult, SkillsInstallCancelResult, SkillsGitCheckResult } from "./api/skills-install-input";
export type { SkillErrorCode, SkillErrorDetails, SkillError, SkillIssue, SkillSuccess, SkillFailure, SkillOutcome, SkillFrontmatter, SkillInstallKind, SkillRecord, SkillSystemUsage } from "./api/skill-error-code";
export type { SkillAgentUsage, SkillUsageState, SkillUsage, SkillsReconcile, SkillsSnapshot, SkillCandidate, SkillPreview, SkillInstallPreparation, InstallCommitInput, InstallCommitResult, InstallCancelInput, InstallCancelAck, ImportFolderInput, ImportResult, PreviewLockInput, PreviewLockResult, PreviewFileInput, PreviewFileResult, AddToIndexInput, AddToIndexResult, RemoveRecordInput, RemoveRecordResult, SkillFileInput, SkillFileData } from "./api/skill-agent-usage";
export type { SkillTreeData, SkillToggleData, SkillAgentRef, SkillUsedByEntry, SkillRemoveData, SkillOpenFolderData, SkillGitCheckData, SkillsBridge } from "./api/skill-tree-data";
export type { InstallFailure } from "./api/count-skill-files";
