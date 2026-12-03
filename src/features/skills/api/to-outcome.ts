import { isRecord, failure, readErrorCode, errorText, MISSING_BRIDGE } from "./skill-tree-data";
import type { SkillDetail, SkillSummary } from "./skill-summary";
import type { SkillOutcome, SkillErrorDetails, SkillRecord, SkillFrontmatter } from "./skill-error-code";


/**
 * Normalizes one answer into a `SkillOutcome`: the M6 envelope `{ok, data}` and
 * the flat `{ok, …fields}` reply of an older build both become `{ok:true,data}`.
 * The raw message is never dropped — it is the only detail some codes carry.
 */
const toOutcome = <T>(raw: unknown, label: string): SkillOutcome<T> => {
  if (!isRecord(raw)) {
    return failure("IO_ERROR", `${label}: the main process returned no payload.`, {
      field: label,
      reason: "empty-payload",
    });
  }
  if (raw.ok === false) {
    const error = raw.error;
    if (isRecord(error) && typeof error.message === "string") {
      return {
        ok: false,
        error: {
          code: readErrorCode(error.code) ?? "IO_ERROR",
          message: error.message,
          details: isRecord(error.details) ? (error.details as SkillErrorDetails) : {},
        },
      };
    }
    const message =
      typeof raw.error === "string" && raw.error.trim()
        ? raw.error.trim()
        : typeof raw.message === "string" && raw.message.trim()
          ? raw.message.trim()
          : `${label} failed.`;
    return failure(readErrorCode(raw.code) ?? "IO_ERROR", message, {
      field: label,
      reason: "legacy-error",
    });
  }
  if (raw.ok !== true) {
    return failure("IO_ERROR", `${label}: the answer carries no "ok" flag.`, {
      field: label,
      reason: "invalid-payload",
    });
  }
  return { ok: true, data: (isRecord(raw.data) ? raw.data : raw) as T };
};


/** Never rejects and never resolves to `undefined`: a missing bridge is a failure. */
const runChannel = async <T>(
  label: string,
  call: () => Promise<unknown> | undefined
): Promise<SkillOutcome<T>> => {
  let raw: unknown;
  try {
    raw = await call();
  } catch (cause) {
    return failure("IO_ERROR", errorText(cause), { field: label, reason: "bridge-threw" });
  }
  if (raw === undefined) {
    return failure("IO_ERROR", MISSING_BRIDGE, { field: label, reason: "bridge-missing" });
  }
  return toOutcome<T>(raw, label);
};


// ── payload normalisers: one stable shape per channel, on any build ──────────

/** Reads a string field WITHOUT trimming: file text must stay byte-identical. */
const str = (value: unknown): string => (typeof value === "string" ? value : "");


const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;


const strList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry) out.push(entry);
  }
  return out;
};


/** One `skills.json` entry, defaulted exactly like the D5 snapshot contract. */
const readRecord = (value: unknown): SkillRecord => {
  const raw = isRecord(value) ? value : {};
  return {
    enabled: raw.enabled !== false,
    sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl : null,
    subpath: typeof raw.subpath === "string" ? raw.subpath : null,
    installedAt: typeof raw.installedAt === "string" ? raw.installedAt : null,
    contentHash: typeof raw.contentHash === "string" ? raw.contentHash : null,
    lastCheckedAt: typeof raw.lastCheckedAt === "string" ? raw.lastCheckedAt : null,
    installKind: raw.installKind === "git" || raw.installKind === "folder" ? raw.installKind : null,
  };
};


/** `skills:get` → `SkillDetail`; `markdown` is always a string ("" when absent). */
const readDetail = (payload: unknown, slug: string): SkillDetail => {
  const raw = isRecord(payload) ? payload : {};
  const detail: SkillDetail = { markdown: str(raw.markdown) };
  const resolved = str(raw.slug).trim() || slug;
  if (resolved) detail.slug = resolved;
  if (isRecord(raw.summary)) detail.summary = raw.summary as unknown as SkillSummary;
  if (isRecord(raw.frontmatter)) detail.frontmatter = raw.frontmatter as unknown as SkillFrontmatter;
  if (typeof raw.body === "string") detail.body = raw.body;
  return detail;
};
export { toOutcome, runChannel, str, num, strList, readRecord, readDetail };
