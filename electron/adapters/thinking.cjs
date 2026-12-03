/**
 * Extract model "thinking" / reasoning from API fields or <think> tags in text.
 * Returns { text, reasoning } — text is the user-visible answer without think blocks.
 * (test comment edit)
 */

const THINK_TAG_NAMES = "think|thinking|redacted_reasoning|reasoning";

const THINK_TAG_RE = new RegExp(
  `<\\s*(?:${THINK_TAG_NAMES})\\s*>([\\s\\S]*?)<\\s*\\/\\s*(?:${THINK_TAG_NAMES})\\s*>`,
  "gi"
);

// Fresh instance per call: a shared /g regex keeps lastIndex between callers.
function thinkTagScanRe() {
  return new RegExp(`<\\s*(\\/)?\\s*(?:${THINK_TAG_NAMES})\\s*>`, "gi");
}

function cleanThinkBlock(value) {
  return String(value ?? "")
    .replace(/\s+$/, "")
    // Strip all blank/indented leading lines, not just the first one.
    .replace(/^(?:[ \t]*\r?\n)+/, "")
    .replace(/^[ \t]+(?=\S)/, "");
}

/**
 * Split content into visible text and reasoning with a depth-aware scan, so
 * nested blocks and stray closing tags never leak into the answer:
 *   "<think>a <think>b</think> c</think>answer" → { text: "answer", reasoning: "a b c" }
 * An unclosed opening tag keeps the old behaviour: the rest is reasoning.
 * @param {string} raw
 * @returns {{ text: string, reasoning: string }}
 */
function splitThinkTags(raw) {
  const source = String(raw ?? "");
  if (!source) return { text: "", reasoning: "" };

  const scan = thinkTagScanRe();
  const reasoningParts = [];
  const textParts = [];
  let depth = 0;
  let segmentStart = 0;
  let match;
  while ((match = scan.exec(source))) {
    const segment = source.slice(segmentStart, match.index);
    if (depth > 0) reasoningParts.push(segment);
    else textParts.push(segment);
    if (match[1]) {
      // A closing tag with no open block is dropped instead of being shown.
      if (depth > 0) depth -= 1;
    } else {
      depth += 1;
    }
    segmentStart = match.index + match[0].length;
    if (match[0].length === 0) scan.lastIndex += 1;
  }
  const tail = source.slice(segmentStart);
  if (depth > 0) reasoningParts.push(tail);
  else textParts.push(tail);

  const text = textParts
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const reasoning = reasoningParts
    .map(cleanThinkBlock)
    .filter((part) => part.length > 0)
    .join("\n\n")
    .trim();

  return { text, reasoning };
}

/**
 * Merge API reasoning_content / thought fields with optional tags in body text.
 * @param {{ content?: string, reasoning?: string|null }} input
 */
function normalizeModelOutput(input = {}) {
  let content = String(input.content ?? "");
  let reasoning = String(input.reasoning ?? "").trim();

  const split = splitThinkTags(content);
  content = split.text;
  if (split.reasoning && reasoning && !reasoning.includes(split.reasoning) && split.reasoning.includes(reasoning)) {
    // API reasoning is a prefix of the tag reasoning — keep the longer form
    // instead of storing both (which duplicated the trace).
    reasoning = split.reasoning;
  } else if (
    split.reasoning &&
    // Only dedupe when the API reasoning already overlaps the tag reasoning;
    // an empty API reasoning must always adopt the tag block.
    !(reasoning && split.reasoning.includes(reasoning)) &&
    !reasoning.includes(split.reasoning)
  ) {
    reasoning = reasoning ? `${reasoning}\n\n${split.reasoning}` : split.reasoning;
  }

  return {
    text: content,
    reasoning: reasoning || "",
  };
}

module.exports = {
  splitThinkTags,
  normalizeModelOutput,
  THINK_TAG_RE,
};
