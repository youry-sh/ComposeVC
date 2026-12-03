import { skillsBridge, asRecord, failure } from "./skill-tree-data";
import { str, runChannel, readDetail, readRecord } from "./to-outcome";
import { readFile, readInstallPreparation, readPreviewLock, readPreview, readToggle, readRemove } from "./read-file";
import { normalizeSkillTree } from "./format-skill-bytes";
import type { SkillDetail, SkillsInstallResult, SkillsProgressEvent } from "./skill-summary";
import type { SkillsListInput, SkillsListResult, SkillsGetResult, SkillsFileResult, SkillsTreeResult, SkillsInstallInput, SkillsToggleResult, SkillsRemoveResult, SkillsOkResult, SkillsGitCheckResult } from "./skills-install-input";
import type { SkillOutcome } from "./skill-error-code";
import type { SkillFileInput, SkillFileData, SkillInstallPreparation, InstallCommitInput, InstallCommitResult, InstallCancelInput, InstallCancelAck, ImportFolderInput, ImportResult, PreviewLockInput, PreviewLockResult, PreviewFileInput, PreviewFileResult, AddToIndexInput, AddToIndexResult, RemoveRecordInput, RemoveRecordResult } from "./skill-agent-usage";
import type { SkillTreeData, SkillToggleData, SkillRemoveData, SkillOpenFolderData, SkillGitCheckData } from "./skill-tree-data";


/**
 * Typed client for the whole skills domain (M7). It is the only entry point of
 * the renderer into `window.lopster.skills*`: every channel of
 * `electron/skills/index.cjs` has a method here, every method resolves to a
 * `SkillOutcome` (it never throws and never resolves to `undefined`), and every
 * method survives a preload that knows none of them — the caller reads
 * `error.message` (MISSING_BRIDGE) instead of crashing on `undefined`.
 *
 * Both answer shapes are accepted and normalised: the M6 envelope
 * `{ok:true, data}` of the v2 channels and the flat `{ok, …fields}` reply that
 * the positional channels have always used (list/get/file/tree/toggle/remove/
 * openFolder/gitCheck). That is what keeps an older preload + backend working:
 * the envelope is unwrapped when present, the flat payload is used as-is when it
 * is not, and a broken/absent answer becomes `{ok:false, error}` instead of a
 * thrown TypeError.
 */
export const skillsClient = {
  /* ── library reads ─────────────────────────────────────────────────────── */

  /**
   * `skills:list` — library + usage + reconcile. `{agentId}` is the additive M7
   * argument: main then also answers `catalog` for that agent. A preload that
   * predates it declares no parameters and simply drops the extra argument.
   */
  list: async (input?: SkillsListInput): Promise<SkillOutcome<SkillsListResult>> => {
    const api = skillsBridge();
    const agentId = str(input?.agentId).trim();
    return runChannel<SkillsListResult>("list", () =>
      api.skillsList?.(agentId ? { agentId } : undefined)
    );
  },
  /** `skills:get` — one skill: summary, SKILL.md text, parsed frontmatter. */
  get: async (input: string | { slug: string }): Promise<SkillOutcome<SkillDetail>> => {
    const api = skillsBridge();
    const slug = (typeof input === "string" ? input : str(input?.slug)).trim();
    const outcome = await runChannel<SkillsGetResult>("get", () => api.skillsGet?.(slug));
    if (!outcome.ok) return outcome;
    return { ok: true, data: readDetail(outcome.data, slug) };
  },
  /** `skills:file` — one file of an installed skill (the channel is positional). */
  file: async (
    input: SkillFileInput | string,
    relPath?: string
  ): Promise<SkillOutcome<SkillFileData>> => {
    const api = skillsBridge();
    const slug = (typeof input === "string" ? input : str(input?.slug)).trim();
    const relative = typeof input === "string" ? str(relPath) : str(input?.relPath);
    const outcome = await runChannel<SkillsFileResult>("file", () =>
      api.skillsFile?.(slug, relative)
    );
    if (!outcome.ok) return outcome;
    return { ok: true, data: readFile(outcome.data, slug, relative) };
  },
  /** `skills:tree` — the folder tree of one skill (S1 loads children on expand). */
  tree: async (input: string | { slug: string }): Promise<SkillOutcome<SkillTreeData>> => {
    const api = skillsBridge();
    const slug = (typeof input === "string" ? input : str(input?.slug)).trim();
    const outcome = await runChannel<SkillsTreeResult>("tree", () => api.skillsTree?.(slug));
    if (!outcome.ok) return outcome;
    const raw = asRecord(outcome.data);
    return {
      ok: true,
      data: { slug: str(raw.slug).trim() || slug, tree: normalizeSkillTree(raw.tree ?? null) },
    };
  },

  /* ── install / import (M7, M8) ─────────────────────────────────────────── */

  /** `skills:install` — clone into the quarantine and validate. Writes nothing. */
  install: async (input: SkillsInstallInput): Promise<SkillOutcome<SkillInstallPreparation>> => {
    const api = skillsBridge();
    const outcome = await runChannel<SkillsInstallResult>("install", () =>
      api.skillsInstall?.(input)
    );
    if (!outcome.ok) return outcome;
    const preparation = readInstallPreparation(outcome.data);
    if (preparation) return { ok: true, data: preparation };
    // An old backend answered "installed" without the quarantine payload: there
    // is nothing to review, and the panel must not pretend otherwise (M8).
    return failure("IO_ERROR", "install: the backend returned no quarantine job to review.", {
      field: "install",
      reason: "no-preparation",
    });
  },
  /** `skills:installCommit` — quarantine → `skills/<slug>` + index. The only write. */
  installCommit: async (input: InstallCommitInput): Promise<SkillOutcome<InstallCommitResult>> => {
    const api = skillsBridge();
    const outcome = await runChannel<InstallCommitResult>("installCommit", () =>
      api.skillsInstallCommit?.(input)
    );
    if (!outcome.ok) return outcome;
    const raw = asRecord(outcome.data);
    return { ok: true, data: { slug: str(raw.slug).trim(), enabled: raw.enabled === true } };
  },
  /**
   * `skills:installCancel` — one channel, two call forms: the v2 `{jobId}` object
   * and the legacy positional install id (accepted from a caller directly).
   */
  installCancel: async (
    input: InstallCancelInput | string
  ): Promise<SkillOutcome<InstallCancelAck>> => {
    const api = skillsBridge();
    const jobId = (typeof input === "string" ? input : str(input?.jobId)).trim();
    if (!jobId) {
      return failure("NOT_FOUND", "installCancel: no job id to cancel.", {
        field: "jobId",
        value: "",
        reason: "missing-job-id",
      });
    }
    const outcome = await runChannel<InstallCancelAck>("installCancel", () =>
      api.skillsInstallCancel?.({ jobId })
    );
    return outcome.ok ? { ok: true, data: { cancelled: true } } : outcome;
  },
  /** `skills:importFolder` — same preparation payload, folder picked in main. */
  importFolder: async (input: ImportFolderInput = {}): Promise<ImportResult> => {
    const api = skillsBridge();
    const outcome = await runChannel<SkillInstallPreparation>("importFolder", () =>
      api.skillsImportFolder?.(input)
    );
    if (!outcome.ok) return outcome;
    const preparation = readInstallPreparation(outcome.data as unknown as SkillsInstallResult);
    if (preparation) return { ok: true, data: preparation };
    return failure("IO_ERROR", "importFolder: the backend returned no quarantine job to review.", {
      field: "importFolder",
      reason: "no-preparation",
    });
  },

  /* ── preview lease and quarantined files (M7) ──────────────────────────── */

  /** `skills:previewLock` — take ("open") or release ("close") the 120 s lease. */
  previewLock: async (input: PreviewLockInput): Promise<SkillOutcome<PreviewLockResult>> => {
    const api = skillsBridge();
    const slug = str(input?.slug).trim();
    const outcome = await runChannel<PreviewLockResult>("previewLock", () =>
      api.skillsPreviewLock?.({ action: input?.action, slug })
    );
    if (!outcome.ok) return outcome;
    return { ok: true, data: readPreviewLock(outcome.data, slug) };
  },
  /** `skills:previewFile` — full text of one quarantined file (TOO_BIG above 2 MB). */
  previewFile: async (input: PreviewFileInput): Promise<SkillOutcome<PreviewFileResult>> => {
    const api = skillsBridge();
    const outcome = await runChannel<PreviewFileResult>("previewFile", () =>
      api.skillsPreviewFile?.(input)
    );
    if (!outcome.ok) return outcome;
    return { ok: true, data: readPreview(outcome.data) };
  },

  /* ── index-only writes (M5) ────────────────────────────────────────────── */

  /** `skills:addToIndex` — adopt a folder already on disk: record only, no copy. */
  addToIndex: async (input: AddToIndexInput): Promise<SkillOutcome<AddToIndexResult>> => {
    const api = skillsBridge();
    const slug = str(input?.slug).trim();
    const outcome = await runChannel<AddToIndexResult>("addToIndex", () =>
      api.skillsAddToIndex?.({ slug })
    );
    if (!outcome.ok) return outcome;
    const raw = asRecord(outcome.data);
    return {
      ok: true,
      data: { slug: str(raw.slug).trim() || slug, entry: readRecord(raw.entry) },
    };
  },
  /** `skills:removeRecord` — drop an index record only; the folder stays on disk. */
  removeRecord: async (input: RemoveRecordInput): Promise<SkillOutcome<RemoveRecordResult>> => {
    const api = skillsBridge();
    const slug = str(input?.slug).trim();
    const outcome = await runChannel<RemoveRecordResult>("removeRecord", () =>
      api.skillsRemoveRecord?.({ slug })
    );
    if (!outcome.ok) return outcome;
    const raw = asRecord(outcome.data);
    return { ok: true, data: { slug: str(raw.slug).trim() || slug } };
  },

  /* ── library mutations (flat channels kept byte-compatible, A37) ───────── */

  /** `skills:toggle` — positional `(slug, enabled)`; `undefined` flips the flag. */
  toggle: async (slug: string, enabled?: boolean): Promise<SkillOutcome<SkillToggleData>> => {
    const api = skillsBridge();
    const safe = str(slug).trim();
    const outcome = await runChannel<SkillsToggleResult>("toggle", () =>
      api.skillsToggle?.(safe, enabled)
    );
    if (!outcome.ok) return outcome;
    return { ok: true, data: readToggle(outcome.data, safe, enabled) };
  },
  /** `skills:remove` — transactional delete (M11); a live lease is CONFLICT. */
  remove: async (slug: string): Promise<SkillOutcome<SkillRemoveData>> => {
    const api = skillsBridge();
    const safe = str(slug).trim();
    const outcome = await runChannel<SkillsRemoveResult>("remove", () => api.skillsRemove?.(safe));
    if (!outcome.ok) return outcome;
    return { ok: true, data: readRemove(outcome.data, safe) };
  },
  /** `skills:openFolder` — reveal the skill folder (empty slug = library root). */
  openFolder: async (slug?: string): Promise<SkillOutcome<SkillOpenFolderData>> => {
    const api = skillsBridge();
    const safe = str(slug).trim();
    const outcome = await runChannel<SkillsOkResult>("openFolder", () =>
      api.skillsOpenFolder?.(safe)
    );
    if (!outcome.ok) return outcome;
    const raw = asRecord(outcome.data);
    return { ok: true, data: { slug: safe, path: str(raw.path) } };
  },
  /** `skills:gitCheck` — is `git` installed at all (install cannot clone without it). */
  gitCheck: async (): Promise<SkillOutcome<SkillGitCheckData>> => {
    const api = skillsBridge();
    const outcome = await runChannel<SkillsGitCheckResult>("gitCheck", () => api.skillsGitCheck?.());
    if (!outcome.ok) return outcome;
    const raw = asRecord(outcome.data);
    return { ok: true, data: { installed: raw.installed === true, version: str(raw.version) } };
  },

  /* ── progress stream (M9) ──────────────────────────────────────────────── */

  /**
   * `skills:progress` subscription. It is not a request/response channel, so it
   * is the one synchronous member: a preload without the event returns a no-op
   * unsubscribe instead of throwing at the call site.
   */
  onProgress: (callback: (event: SkillsProgressEvent) => void): (() => void) => {
    const api = skillsBridge();
    if (typeof api.onSkillsProgress !== "function") return () => {};
    try {
      const off = api.onSkillsProgress(callback);
      return typeof off === "function" ? off : () => {};
    } catch {
      return () => {};
    }
  },
};
