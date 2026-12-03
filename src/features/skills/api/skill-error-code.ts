

// ── Index, usage, errors and the v2 channel payloads (M3, M5, M6, M7, D5) ────

/**
 * Canonical error codes (M6). There is deliberately no `UNKNOWN_VERSION`: an
 * index whose version this build cannot read answers `READ_ONLY` with
 * `details.reason === "unknown-version"` instead of inventing a code.
 */
export type SkillErrorCode =
  | "NOT_FOUND"
  | "EXISTS"
  | "LOCKED"
  | "CONFLICT"
  | "INVALID_PATH"
  | "TOO_BIG"
  | "TOO_DEEP"
  | "TOO_MANY_NODES"
  | "NO_SKILL_MD"
  | "INVALID_SLUG"
  | "NAME_MISMATCH"
  | "INVALID_DESCRIPTION"
  | "PARSE_ERROR"
  | "CANCELLED"
  | "OFFLINE"
  | "READ_ONLY"
  | "IO_ERROR";


/** Runtime copy of the union above — narrows codes coming from an older build. */
export const SKILL_ERROR_CODES: readonly SkillErrorCode[] = [
  "NOT_FOUND",
  "EXISTS",
  "LOCKED",
  "CONFLICT",
  "INVALID_PATH",
  "TOO_BIG",
  "TOO_DEEP",
  "TOO_MANY_NODES",
  "NO_SKILL_MD",
  "INVALID_SLUG",
  "NAME_MISMATCH",
  "INVALID_DESCRIPTION",
  "PARSE_ERROR",
  "CANCELLED",
  "OFFLINE",
  "READ_ONLY",
  "IO_ERROR",
];


export const isSkillErrorCode = (value: unknown): value is SkillErrorCode =>
  typeof value === "string" && (SKILL_ERROR_CODES as readonly string[]).includes(value);


/** Extra context of a failure; `reason` carries the stable sub-case. */
export type SkillErrorDetails = {
  field?: string;
  value?: unknown;
  /** What the field should have been: "≤1024", "a–z0–9 and dashes", 8… */
  expected?: string | number;
  /** `unknown-version` (READ_ONLY), `preview-open` (CONFLICT), … */
  reason?: string;
};


/** `{ok:false, error}` half of every typed channel (M6). */
export type SkillError = { code: SkillErrorCode; message: string; details?: SkillErrorDetails };


/** One validation problem: `SkillSummary.errors` and validator output (D5). */
export type SkillIssue = SkillErrorDetails & { code: SkillErrorCode };


/** M6 answers either `{ok:true, data}` or `{ok:false, error}`. */
export type SkillSuccess<T> = { ok: true; data: T };

export type SkillFailure = { ok: false; error: SkillError };

export type SkillOutcome<T> = SkillSuccess<T> | SkillFailure;


/**
 * Parsed SKILL.md frontmatter. A key the author omitted stays `undefined` so the
 * panel can render "Not specified" instead of "undefined" (M14).
 */
export type SkillFrontmatter = {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  /** `allowed-tools`, already split into a list. */
  allowedTools?: string[];
  metadata?: Record<string, string>;
};


/** How a skill folder got into `<userData>/skills/<slug>`; null for v1 records. */
export type SkillInstallKind = "git" | "folder";


/** One `skills.json` entry — the index is the only source of truth for `enabled`. */
export type SkillRecord = {
  enabled: boolean;
  sourceUrl?: string | null;
  /** Skill folder inside the repository ("" when SKILL.md sat at the root). */
  subpath?: string | null;
  /** ISO timestamps written by the installer and by reconcile. */
  installedAt?: string | null;
  contentHash: string | null;
  lastCheckedAt: string | null;
  installKind: SkillInstallKind | null;
};


/** Placement of a skill in the system prompt catalog. */
export type SkillSystemUsage = "in" | "off" | "invalid";
