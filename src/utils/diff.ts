export interface DiffLine {
  type: "add" | "remove" | "same";
  text: string;
}

const MAX_DIFF_LINES = 4000;

/**
 * Splits any input into lines; null/undefined/non-strings degrade to "" instead of
 * throwing. CRLF / lone-CR line endings are normalized away: files read from disk
 * ("\r\n", typical on Windows) diffed against generated "\n" text used to differ on
 * every single line and be reported as a full remove-all + add-all rewrite.
 */
const LINE_BREAK_RE = /\r\n|\r|\n/;

function toLines(value: unknown): string[] {
  return String(value ?? "").split(LINE_BREAK_RE);
}

function replaceAllLines(oldLines: string[], newLines: string[]): DiffLine[] {
  const lines: DiffLine[] = [];
  for (const text of oldLines) lines.push({ type: "remove", text });
  for (const text of newLines) lines.push({ type: "add", text });
  return lines;
}

export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldSource = String(oldText ?? "");
  const newSource = String(newText ?? "");
  const oldLines = toLines(oldSource);
  const newLines = toLines(newSource);

  // Identical texts are always fully "same"; without this a large identical pair
  // would fall into the size guard below and be reported as remove-all + add-all.
  if (oldSource === newSource) {
    return oldLines.map((text): DiffLine => ({ type: "same", text }));
  }

  if (oldLines.length > MAX_DIFF_LINES || newLines.length > MAX_DIFF_LINES) {
    return replaceAllLines(oldLines, newLines);
  }

  // Leading lines that already match are emitted as "same" by the walk below
  // anyway, so strip them first: the LCS table only has to cover the differing
  // part, which is what makes a small edit inside a long block cheap.
  let prefix = 0;
  const maxPrefix = Math.min(oldLines.length, newLines.length);
  while (prefix < maxPrefix && oldLines[prefix] === newLines[prefix]) prefix += 1;

  const oldMid = prefix > 0 ? oldLines.slice(prefix) : oldLines;
  const newMid = prefix > 0 ? newLines.slice(prefix) : newLines;
  const n = oldMid.length;
  const m = newMid.length;

  const result: DiffLine[] = [];
  for (let k = 0; k < prefix; k += 1) {
    result.push({ type: "same", text: oldLines[k] });
  }

  if (n === 0 || m === 0) {
    // One side is fully consumed — no alignment to compute.
    for (const text of oldMid) result.push({ type: "remove", text });
    for (const text of newMid) result.push({ type: "add", text });
    return result;
  }

  // One flat Uint32 buffer instead of an array of n+1 typed arrays: the table is
  // O(n * m), and allocating thousands of small buffers — plus a heap object per
  // row — churned GC on every re-diff. Uint32 keeps it ~4x smaller than numbers.
  const stride = m + 1;
  const dp = new Uint32Array((n + 1) * stride);

  for (let i = n - 1; i >= 0; i -= 1) {
    const rowBase = i * stride;
    const nextBase = rowBase + stride;
    const oldLine = oldMid[i];
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[rowBase + j] =
        oldLine === newMid[j]
          ? dp[nextBase + j + 1] + 1
          : Math.max(dp[nextBase + j], dp[rowBase + j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldMid[i] === newMid[j]) {
      result.push({ type: "same", text: oldMid[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      result.push({ type: "remove", text: oldMid[i] });
      i += 1;
    } else {
      result.push({ type: "add", text: newMid[j] });
      j += 1;
    }
  }
  while (i < n) {
    result.push({ type: "remove", text: oldMid[i] });
    i += 1;
  }
  while (j < m) {
    result.push({ type: "add", text: newMid[j] });
    j += 1;
  }

  return result;
}
