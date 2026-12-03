import type { SkillSummary } from "./skill-summary";
import type { SkillsCatalogStats } from "./skills-install-input";
import type { SkillSystemUsage, SkillRecord, SkillIssue, SkillOutcome } from "./skill-error-code";

/** Why a skill is (or is not) in one agent's catalog. */
export type SkillAgentUsage =
  | "in"
  | "over-count"
  | "over-chars"
  | "disabled-globally"
  | "invalid";


export type SkillUsageState = {
  system: SkillSystemUsage;
  /** Keyed by agent id; an agent that cannot fit the skill is listed here. */
  agents: Record<string, SkillAgentUsage>;
};


/** `skills:list` → usage (M3). Computed by main; the renderer never recounts. */
export type SkillUsage = Record<string, SkillUsageState>;


/** Drift between `skills.json` and the folders on disk (M5). */
export type SkillsReconcile = { missing: string[]; hidden: string[]; changed: string[] };


/** Everything needed to draw one state of the library (D5). */
export type SkillsSnapshot = {
  version: number;
  readOnly?: boolean;
  entries: Record<string, SkillRecord>;
  skills: SkillSummary[];
  usage: SkillUsage;
  reconcile: SkillsReconcile;
  /** Agent catalog numbers reported by main for the requested `agentId`. */
  catalog?: SkillsCatalogStats;
};


/** What the quarantined clone/copy looks like before it is committed (M7). */
export type SkillCandidate = {
  slug: string;
  name: string;
  description: string;
  valid: boolean;
  errors: SkillIssue[];
};


/** File text shown before commit; `skills:install` caps `text` at 65536 chars. */
export type SkillPreview = { text: string; totalChars: number; truncated: boolean };


/** Payload shared by `skills:install` and `skills:importFolder`. */
export type SkillInstallPreparation = {
  jobId: string;
  candidate: SkillCandidate;
  preview: SkillPreview;
};


export type InstallCommitInput = { jobId: string; enable: boolean };

export type InstallCommitResult = { slug: string; enabled: boolean };

export type InstallCancelInput = { jobId: string };

export type InstallCancelAck = { cancelled: true };

export type ImportFolderInput = { jobId?: string };

/** Answer of `skills:importFolder` — the same preparation payload as install. */
export type ImportResult = SkillOutcome<SkillInstallPreparation>;


/** `skills:previewLock`: `open` takes the lease, `close` releases it (owner only). */
export type PreviewLockInput = { action: "open" | "close"; slug: string };

/** Lease of 120 s on the preview panel (M7). */
export type PreviewLockResult = {
  slug: string;
  owner: string;
  /** Epoch milliseconds. */
  expiresAt: number;
};

export type PreviewFileInput = { jobId: string; relPath: string };

/** Full text up to 2 MB; above that the channel answers TOO_BIG. */
export type PreviewFileResult = SkillPreview;


export type AddToIndexInput = { slug: string };

export type AddToIndexResult = { slug: string; entry: SkillRecord };

export type RemoveRecordInput = { slug: string };

export type RemoveRecordResult = { slug: string };


// ── Normalised answers of the positional channels (M7) ───────────────────────
// The flat legacy reply (`{ok, slug, …}`) and the v2 envelope (`{ok, data:{…}}`)
// reach the caller in the same shape: one of these payloads or a `SkillFailure`.

/** Calling convention of `skills:file` — the channel itself is positional. */
export type SkillFileInput = { slug: string; relPath: string };

/** `skills:file`: one file of an installed skill (`content` is "" for a binary). */
export type SkillFileData = {
  slug: string;
  relPath: string;
  /** Absolute path of the file when main reports it. */
  path: string;
  content: string;
  size: number;
  /** Binary file: `content` is empty and the panel must not open a preview. */
  binary: boolean;
  /** File above the read cap: `content` holds the first chunk. */
  truncated: boolean;
};
