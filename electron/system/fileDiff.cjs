const DEFAULT_CONTEXT = 3;
const MAX_LINES_FOR_FULL = 8000;
const MAX_HUNKS = 40;
const MAX_DIFF_CHARS = 48000;

/** True when the last line of the text is terminated (LF, CRLF or lone CR). */
function endsWithNewline(text) {
  if (text == null) return false;
  const raw = String(text);
  if (raw.length === 0) return false;
  const last = raw.charCodeAt(raw.length - 1);
  return last === 10 || last === 13;
}

function splitLines(text) {
  if (text == null) return [];
  const raw = String(text);
  if (raw.length === 0) return [];
  // Splitting on "\n" alone leaves "\r" glued to every line of a CRLF file, so a
  // file compared with its own LF copy reported a full-file rewrite (and hunk
  // bodies carried stray CR). Normalise the terminator here, once.
  const parts = raw.split(/\r\n|\n|\r/);
  if (parts.length > 0 && parts[parts.length - 1] === "") {
    parts.pop();
  }
  return parts;
}

function lcsTable(a, b) {
  const n = a.length;
  const m = b.length;
  const prev = new Uint16Array(m + 1);
  const curr = new Uint16Array(m + 1);
  const rows = new Array(n + 1);
  rows[0] = prev.slice();
  for (let i = 1; i <= n; i += 1) {
    curr[0] = 0;
    const ai = a[i - 1];
    for (let j = 1; j <= m; j += 1) {
      if (ai === b[j - 1]) curr[j] = prev[j - 1] + 1;
      else curr[j] = prev[j] > curr[j - 1] ? prev[j] : curr[j - 1];
    }
    rows[i] = curr.slice();
    prev.set(curr);
  }
  return rows;
}

/** FNV-1a over a line that also hashes the length, so "" and "\0" differ. */
function hashLine(line) {
  let h = 2166136261;
  for (let i = 0; i < line.length; i += 1) {
    h ^= line.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.imul(h ^ line.length, 16777619) >>> 0;
}

/**
 * Trim the identical head/tail first: a one-line edit in a big file then costs a
 * tiny table instead of a full n×m one (8000×8000 Uint16 rows ≈ 128 MB besides
 * blocking the main process). The resulting op list is unchanged.
 */
function buildOps(a, b) {
  const maxHead = Math.min(a.length, b.length);
  let head = 0;
  while (head < maxHead && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < Math.min(a.length, b.length) - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail += 1;
  }
  const emptyOld = a.length === 0;
  const emptyNew = b.length === 0;
  const midA = !emptyOld && (head > 0 || tail > 0) ? a.slice(head, a.length - tail) : a;
  const midB = !emptyNew && (head > 0 || tail > 0) ? b.slice(head, b.length - tail) : b;
  const middle = buildOpsCore(midA, midB);
  const ops = [];
  for (let i = 0; i < head; i += 1) {
    ops.push({ op: "eq", line: a[i], oldLine: i + 1, newLine: i + 1 });
  }
  for (const op of middle) {
    if (op.oldLine) op.oldLine += head;
    if (op.newLine) op.newLine += head;
    ops.push(op);
  }
  for (let k = 0; k < tail; k += 1) {
    const oldIndex = a.length - tail + k;
    const newIndex = b.length - tail + k;
    ops.push({ op: "eq", line: a[oldIndex], oldLine: oldIndex + 1, newLine: newIndex + 1 });
  }
  return ops;
}

function buildOpsCore(a, b) {
  if (a.length === 0 && b.length === 0) return [];
  if (a.length === 0) {
    return b.map((line, i) => ({ op: "add", line, newLine: i + 1 }));
  }
  if (b.length === 0) {
    return a.map((line, i) => ({ op: "del", line, oldLine: i + 1 }));
  }

  if (a.length * b.length > MAX_LINES_FOR_FULL * MAX_LINES_FOR_FULL) {
    return buildOpsGreedy(a, b);
  }

  const table = lcsTable(a, b);
  const ops = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      ops.push({ op: "eq", line: a[i - 1], oldLine: i, newLine: j });
      i -= 1;
      j -= 1;
    } else if (j > 0 && (i === 0 || table[i][j - 1] >= table[i - 1][j])) {
      ops.push({ op: "add", line: b[j - 1], newLine: j });
      j -= 1;
    } else {
      ops.push({ op: "del", line: a[i - 1], oldLine: i });
      i -= 1;
    }
  }
  ops.reverse();
  return ops;
}

function buildOpsGreedy(a, b) {
  const bMap = new Map();
  for (let j = 0; j < b.length; j += 1) {
    const h = hashLine(b[j]);
    if (!bMap.has(h)) bMap.set(h, []);
    bMap.get(h).push(j);
  }
  const used = new Set();
  const ops = [];
  let jCursor = 0;
  for (let i = 0; i < a.length; i += 1) {
    const h = hashLine(a[i]);
    const candidates = bMap.get(h) || [];
    let match = -1;
    for (const j of candidates) {
      if (j >= jCursor && !used.has(j) && b[j] === a[i]) {
        match = j;
        break;
      }
    }
    if (match >= 0) {
      while (jCursor < match) {
        ops.push({ op: "add", line: b[jCursor], newLine: jCursor + 1 });
        jCursor += 1;
      }
      ops.push({ op: "eq", line: a[i], oldLine: i + 1, newLine: match + 1 });
      used.add(match);
      jCursor = match + 1;
    } else {
      ops.push({ op: "del", line: a[i], oldLine: i + 1 });
    }
  }
  while (jCursor < b.length) {
    ops.push({ op: "add", line: b[jCursor], newLine: jCursor + 1 });
    jCursor += 1;
  }
  return ops;
}

function summarizeOps(ops) {
  let added = 0;
  let removed = 0;
  let equal = 0;
  for (const op of ops) {
    if (op.op === "add") added += 1;
    else if (op.op === "del") removed += 1;
    else equal += 1;
  }
  return {
    added,
    removed,
    equal,
    changed: added + removed > 0,
  };
}

function groupHunks(ops, context = DEFAULT_CONTEXT) {
  const changeIdx = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i].op !== "eq") changeIdx.push(i);
  }
  if (changeIdx.length === 0) return [];

  const ranges = [];
  let start = Math.max(0, changeIdx[0] - context);
  let end = Math.min(ops.length - 1, changeIdx[0] + context);
  for (let k = 1; k < changeIdx.length; k += 1) {
    const c = changeIdx[k];
    const nextStart = Math.max(0, c - context);
    if (nextStart <= end + 1) {
      end = Math.min(ops.length - 1, c + context);
    } else {
      ranges.push([start, end]);
      start = nextStart;
      end = Math.min(ops.length - 1, c + context);
    }
  }
  ranges.push([start, end]);
  return ranges;
}

function formatUnifiedDiff(oldPath, newPath, ops, opts = {}) {
  const context = Number.isFinite(opts.context) ? opts.context : DEFAULT_CONTEXT;
  const maxHunks = Number.isFinite(opts.maxHunks) ? opts.maxHunks : MAX_HUNKS;
  const maxChars = Number.isFinite(opts.maxChars) ? opts.maxChars : MAX_DIFF_CHARS;
  const eol = typeof opts.eol === "string" && opts.eol ? opts.eol : "\n";
  const hunks = groupHunks(ops, context);
  const stats = summarizeOps(ops);

  if (hunks.length === 0) {
    return {
      unified: `--- a/${oldPath}${eol}+++ b/${newPath}${eol}(no changes)`,
      stats,
      hunkCount: 0,
      truncated: false,
    };
  }

  const lines = [`--- a/${oldPath}`, `+++ b/${newPath}`];
  let truncated = false;
  let shown = 0;
  const oldNoEol = Boolean(opts.oldNoEol);
  const newNoEol = Boolean(opts.newNoEol);
  const oldLineCount = Number.isFinite(opts.oldLineCount)
    ? opts.oldLineCount
    : stats.equal + stats.removed;
  const newLineCount = Number.isFinite(opts.newLineCount)
    ? opts.newLineCount
    : stats.equal + stats.added;

  for (const [hs, he] of hunks) {
    if (shown >= maxHunks) {
      truncated = true;
      break;
    }
    let c = 0;
    let d2 = 0;
    let oldCount = 0;
    let newCount = 0;
    for (let i = hs; i <= he; i += 1) {
      const op = ops[i];
      if (op.op === "eq") {
        if (!c) c = op.oldLine;
        if (!d2) d2 = op.newLine;
        oldCount += 1;
        newCount += 1;
      } else if (op.op === "del") {
        if (!c) c = op.oldLine;
        oldCount += 1;
      } else {
        if (!d2) d2 = op.newLine;
        newCount += 1;
      }
    }
    let oldStart = c;
    let newStart = d2;
    // A side without lines is numbered from the line BEFORE the hunk (0 when the
    // hunk sits at the top). `@@ -0,0 +1,3 @@` is the canonical new-file form.
    if (oldCount === 0) oldStart = Math.max(0, oldStart - 1);
    if (newCount === 0) newStart = Math.max(0, newStart - 1);
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    let oldMarkerShown = false;
    let newMarkerShown = false;
    for (let i = hs; i <= he; i += 1) {
      const op = ops[i];
      if (op.op === "eq") {
        lines.push(` ${op.line}`);
      } else if (op.op === "del") {
        lines.push(`-${op.line}`);
        // The unterminated last line of the old side needs the standard marker,
        // otherwise the diff claims a newline that does not exist.
        if (oldNoEol && !oldMarkerShown && op.oldLine === oldLineCount) {
          lines.push("\\ No newline at end of file");
          oldMarkerShown = true;
        }
      } else {
        lines.push(`+${op.line}`);
        if (newNoEol && !newMarkerShown && op.newLine === newLineCount) {
          lines.push("\\ No newline at end of file");
          newMarkerShown = true;
        }
      }
      // A file that only GAINED a trailing newline has no del/add ops for its
      // last line, so the marker must also be emitted after an equal last line.
      if (
        oldNoEol &&
        !oldMarkerShown &&
        (op.op === "eq" || op.op === "del") &&
        op.oldLine === oldLineCount
      ) {
        lines.push("\\ No newline at end of file");
        oldMarkerShown = true;
      }
      if (
        newNoEol &&
        !newMarkerShown &&
        (op.op === "eq" || op.op === "add") &&
        op.newLine === newLineCount
      ) {
        lines.push("\\ No newline at end of file");
        newMarkerShown = true;
      }
    }
    shown += 1;
    if (lines.join(eol).length > maxChars) {
      truncated = true;
      break;
    }
  }

  if (truncated) {
    // Never report a negative remainder when maxHunks truncated the list but the
    // char budget cut inside the same hunk.
    lines.push(
      `... truncated (${Math.max(0, hunks.length - shown)} more hunks, +${stats.added}/-${stats.removed})`,
    );
  }

  let unified = lines.join(eol);
  if (unified.length > maxChars) {
    // Keep the result within the advertised budget: cut the body, then append the
    // marker — the old code sliced to maxChars and then added the marker on top.
    const marker = `${eol}... truncated by size`;
    const keep = Math.max(0, maxChars - marker.length);
    unified = unified.slice(0, keep) + marker;
    truncated = true;
  }

  return {
    unified,
    stats,
    hunkCount: hunks.length,
    shownHunks: shown,
    truncated,
  };
}

/**
 * When only the final line terminator changed, both line arrays are identical and
 * buildOps produced an all-equal list — the diff then printed "(no changes)" and
 * the edit stayed invisible. Re-emit the last line as del+add so it shows up.
 */
function forceFinalLineChange(ops, oldCount, newCount) {
  const last = ops[ops.length - 1];
  if (!last || last.op !== "eq" || last.oldLine !== oldCount || last.newLine !== newCount) {
    return ops;
  }
  const out = ops.slice(0, -1);
  out.push({ op: "del", line: last.line, oldLine: last.oldLine });
  out.push({ op: "add", line: last.line, newLine: last.newLine });
  return out;
}

function diffTexts(oldText, newText, opts = {}) {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const oldNoEol = oldLines.length > 0 && !endsWithNewline(oldText);
  const newNoEol = newLines.length > 0 && !endsWithNewline(newText);
  let ops = buildOps(oldLines, newLines);
  if (oldNoEol !== newNoEol) {
    ops = forceFinalLineChange(ops, oldLines.length, newLines.length);
  }
  const oldPath = opts.oldPath || "old";
  const newPath = opts.newPath || "new";
  // Preserve the source line endings in the rendered diff (CRLF repositories
  // otherwise lose their terminators and copy-pasted hunks no longer apply).
  let eol = opts.eol;
  // The anchors must wrap the whole alternation: `/^\r\n|\n|\r$/` accepted any
  // string containing a bare LF ("x\n\n"), and an empty string skipped the guard.
  if (typeof eol !== "string" || !/^(?:\r\n|\n|\r)$/.test(eol)) {
    const oldCrlf = /\r\n/.test(String(oldText == null ? "" : oldText));
    const newCrlf = /\r\n/.test(String(newText == null ? "" : newText));
    eol = newCrlf && (!oldText || oldCrlf) ? "\r\n" : oldCrlf ? "\r\n" : "\n";
  }
  const formatted = formatUnifiedDiff(oldPath, newPath, ops, {
    ...opts,
    eol,
    oldNoEol,
    newNoEol,
    oldLineCount: oldLines.length,
    newLineCount: newLines.length,
  });
  return {
    oldLines: oldLines.length,
    newLines: newLines.length,
    ...formatted,
  };
}

function sameLines(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function quickChanged(oldText, newText) {
  const oldMissing = oldText == null;
  const newMissing = newText == null;
  if (!oldMissing && !newMissing && oldText === newText) {
    return { changed: false, added: 0, removed: 0, equal: splitLines(oldText).length };
  }
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  if (oldMissing || newMissing) {
    // A missing side is "no lines", not "generation failed": never report a
    // phantom +1/-1 removal for an empty file. Text CRLF vs LF of the same
    // content is NOT a change (splitLines normalises it), only a gained/lost
    // terminator is.
    const eolChanged =
      (oldLines.length > 0 || newLines.length > 0) &&
      endsWithNewline(oldText) !== endsWithNewline(newText);
    return {
      changed: !sameLines(oldLines, newLines) || eolChanged,
      added: newLines.length,
      removed: oldLines.length,
      equal: 0,
    };
  }
  if (oldLines.length === 0 && newLines.length === 0) {
    // "" and "\n" both split to zero lines; they are still different files.
    const changedEolOnly = endsWithNewline(oldText) !== endsWithNewline(newText);
    return {
      changed: changedEolOnly,
      added: changedEolOnly ? 1 : 0,
      removed: changedEolOnly ? 1 : 0,
      equal: 0,
    };
  }
  if (oldLines.length * newLines.length > 2500 * 2500) {
    let equal = 0;
    const n = Math.min(oldLines.length, newLines.length);
    for (let i = 0; i < n; i += 1) {
      if (oldLines[i] === newLines[i]) equal += 1;
      else break;
    }
    let equalEnd = 0;
    for (let i = 0; i < n - equal; i += 1) {
      if (oldLines[oldLines.length - 1 - i] === newLines[newLines.length - 1 - i]) equalEnd += 1;
      else break;
    }
    const removed = oldLines.length - equal - equalEnd;
    const added = newLines.length - equal - equalEnd;
    return {
      changed: added + removed > 0,
      added: Math.max(0, added),
      removed: Math.max(0, removed),
      equal: equal + equalEnd,
      approx: true,
    };
  }
  return summarizeWithEol(oldText, newText, oldLines, newLines);
}

/**
 * summarizeOps() ignores the final line terminator, so a file whose only change
 * is a gained/lost trailing newline looked "identical" to `listBackups` and to
 * the pre-restore stats. Account for it explicitly.
 */
function summarizeWithEol(oldText, newText, oldLines, newLines) {
  const stats = summarizeOps(buildOps(oldLines, newLines));
  const eolDiffers = endsWithNewline(oldText) !== endsWithNewline(newText);
  if (!stats.changed && eolDiffers && (oldLines.length > 0 || newLines.length > 0)) {
    return {
      changed: true,
      added: oldLines.length > 0 ? 1 : 0,
      removed: newLines.length > 0 ? 1 : 0,
      equal: Math.max(0, stats.equal - (oldLines.length > 0 ? 1 : 0)),
    };
  }
  return stats;
}

module.exports = {
  splitLines,
  diffTexts,
  quickChanged,
  summarizeOps,
  DEFAULT_CONTEXT,
  MAX_DIFF_CHARS,
};
