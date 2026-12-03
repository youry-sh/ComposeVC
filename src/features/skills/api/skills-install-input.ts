import type { SkillSummary } from "./skill-summary";
import type { SkillRecord, SkillFrontmatter } from "./skill-error-code";
import type { SkillUsage, SkillsReconcile } from "./skill-agent-usage";


/** `installId` is accepted by the backend, so Cancel works before the first log line. */
export type SkillsInstallInput = {
  url: string;
  subpath?: string;
  installId?: string;
  overwrite?: boolean;
};


/**
 * Additive argument of `skills:list`. With `agentId` main also answers the
 * `catalog` block of that agent (M3/M13); without it the payload is exactly the
 * pre-v1 one, so a preload that does not know the argument keeps working.
 */
export type SkillsListInput = { agentId?: string };


/**
 * Additive `catalog` block of `skills:list` (agent scope): what main actually
 * put into the agent catalog. The renderer renders these numbers as-is — it
 * never adds line lengths up (A4). `chars` is `null` only while an older backend
 * omits the whole block; a backend that reports `catalog` always sends a number.
 */
export type SkillsCatalogStats = {
  /** Slugs that made it into the catalog, in catalog order. */
  included: string[];
  /** `catalog.text.length` as counted by main, `null` when not reported. */
  chars: number | null;
  limitCount: number;
  limitChars: number;
};


export type SkillsListResult = {
  ok: boolean;
  root?: string;
  skills?: SkillSummary[];
  /** Index schema version that answered (2 on the current backend). */
  version?: number;
  /** Index version is unknown: mutations are refused with READ_ONLY (M5). */
  readOnly?: boolean;
  /** Raw `skills.json` entries — the only source of truth for `enabled`. */
  entries?: Record<string, SkillRecord>;
  /** Prompt placement per skill, computed by main (M3); never re-derived here. */
  usage?: SkillUsage;
  /** Drift between the index and the folders on disk (M5); empty in read-only. */
  reconcile?: SkillsReconcile;
  /**
   * Agent catalog numbers of the `agentId` argument (M3/M13); additive. `null`
   * when main could not build the counter — the library payload is still valid,
   * so the panel falls back to the usage-derived list.
   */
  catalog?: SkillsCatalogStats | null;
  error?: string;
  code?: string;
};

export type SkillsGetResult = {
  ok: boolean;
  slug?: string;
  summary?: SkillSummary;
  markdown?: string;
  frontmatter?: SkillFrontmatter;
  body?: string;
  /** Frontmatter/name problems reported while reading the skill. */
  errors?: string[];
  error?: string;
  code?: string;
};

export type SkillsFileResult = {
  ok: boolean;
  slug?: string;
  relPath?: string;
  path?: string;
  content?: string;
  size?: number;
  /** Binary file: `content` is empty. */
  binary?: boolean;
  /** File larger than the read cap: `content` holds the first chunk. */
  truncated?: boolean;
  error?: string;
  code?: string;
};

export type SkillsTreeResult = { ok: boolean; tree?: unknown; error?: string; code?: string };

export type SkillsOkResult = { ok: boolean; error?: string; code?: string; path?: string };

export type SkillsToggleResult = SkillsOkResult & { summary?: SkillSummary };

export type SkillsRemoveResult = SkillsOkResult & {
  slug?: string;
  removed?: boolean;
  /** Names that lost the slug (M11 «Used by» list); empty when nothing held it. */
  usedBy?: string[];
};

export type SkillsInstallCancelResult = {
  ok: boolean;
  cancelled?: boolean;
  installId?: string;
  error?: string;
  code?: string;
};

export type SkillsGitCheckResult = {
  ok: boolean;
  installed?: boolean;
  version?: string;
  code?: string;
  error?: string;
};
