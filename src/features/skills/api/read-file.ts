import { isRecord } from "./skill-tree-data";
import { str, num, strList } from "./to-outcome";
import type { SkillSummary, SkillsInstallResult } from "./skill-summary";
import type { SkillFileData, PreviewLockResult, SkillPreview, ImportResult, SkillInstallPreparation, SkillCandidate } from "./skill-agent-usage";
import type { SkillToggleData, SkillUsedByEntry, SkillRemoveData } from "./skill-tree-data";


/** `skills:file` → one file payload with every flag present. */
const readFile = (payload: unknown, slug: string, relPath: string): SkillFileData => {
  const raw = isRecord(payload) ? payload : {};
  return {
    slug: str(raw.slug).trim() || slug,
    relPath: str(raw.relPath) || relPath,
    path: str(raw.path),
    content: str(raw.content),
    size: num(raw.size) ?? 0,
    binary: raw.binary === true,
    truncated: raw.truncated === true,
  };
};


/** `skills:toggle` → the flag main wrote; a flat `{ok, summary}` reply is enough. */
const readToggle = (payload: unknown, slug: string, requested?: boolean): SkillToggleData => {
  const raw = isRecord(payload) ? payload : {};
  const summary = isRecord(raw.summary) ? (raw.summary as unknown as SkillSummary) : null;
  let enabled: boolean;
  if (typeof raw.enabled === "boolean") enabled = raw.enabled;
  else if (summary && typeof summary.enabled === "boolean") enabled = summary.enabled;
  else enabled = requested === true;
  const data: SkillToggleData = {
    slug: str(raw.slug).trim() || summary?.slug || slug,
    enabled,
  };
  if (summary) data.summary = summary;
  return data;
};


/**
 * `usedBy` of `skills:remove` in either wire form: the current backend answers
 * `[{id, name}]`, an older one a flat `string[]` of names, and a mixed array is
 * accepted too. The result is always names in the order received — `name` when
 * it carries one, `id` otherwise; entries with neither are dropped, and an
 * absent/non-array field reads as `[]`.
 */
const usedByNames = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const entries = value as SkillUsedByEntry[];
  const names: string[] = [];
  for (const entry of entries) {
    if (typeof entry === "string") {
      names.push(entry);
      continue;
    }
    // Not a string: an `{id, name}` agent ref — name wins, id is the fallback.
    if (!isRecord(entry)) continue;
    const name = str(entry.name).trim();
    names.push(name || str(entry.id).trim());
  }
  // Same hygiene as every other list of this file: empty items are dropped.
  return strList(names);
};


const readRemove = (payload: unknown, slug: string): SkillRemoveData => {
  const raw = isRecord(payload) ? payload : {};
  return {
    slug: str(raw.slug).trim() || slug,
    // A success without the flag means the folder went away (legacy flat reply).
    removed: raw.removed !== false,
    usedBy: usedByNames(raw.usedBy),
  };
};


const readPreviewLock = (payload: unknown, slug: string): PreviewLockResult => {
  const raw = isRecord(payload) ? payload : {};
  return {
    slug: str(raw.slug).trim() || slug,
    owner: str(raw.owner),
    /** Epoch milliseconds; 0 means "no lease held" (a successful `close`). */
    expiresAt: num(raw.expiresAt) ?? 0,
  };
};


/** `skills:previewFile` → `{text, totalChars, truncated}` in the M7 shape. */
const readPreview = (payload: unknown): SkillPreview => {
  const raw = isRecord(payload) ? payload : {};
  const content = str(raw.text);
  return {
    text: content,
    totalChars: num(raw.totalChars) ?? content.length,
    truncated: raw.truncated === true,
  };
};


/**
 * Preparation of an install/import answer, whether it arrived flat
 * (`{ok, jobId, candidate, preview}`) or in the M6 envelope (`{ok, data:{…}}`).
 * `null` means the answer carries no complete preview (old backend / failure).
 */
export const readInstallPreparation = (
  result: SkillsInstallResult | ImportResult | null | undefined
): SkillInstallPreparation | null => {
  if (!isRecord(result)) return null;
  const payload = result as Record<string, unknown>;
  const source = isRecord(payload.data) ? payload.data : payload;
  const jobId = typeof source.jobId === "string" ? source.jobId.trim() : "";
  const candidate = isRecord(source.candidate) ? (source.candidate as unknown as SkillCandidate) : null;
  const preview = isRecord(source.preview) ? (source.preview as unknown as SkillPreview) : null;
  if (!jobId || !candidate || !preview) return null;
  return { jobId, candidate, preview };
};
export { readFile, readToggle, usedByNames, readRemove, readPreviewLock, readPreview };
