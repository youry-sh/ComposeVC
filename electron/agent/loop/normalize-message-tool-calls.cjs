const { executeWorkerTask } = require("./00-requires.cjs");
const { toolsByNameLength, hardNormalizeToolName } = require("./context-overflow-re.cjs");
const p03 = require("./to-display-content.cjs");


function normalizeMessageToolCalls(messages, tools) {
  const sorted = toolsByNameLength(tools);
  return (messages || []).map((message) => {
    if (!message?.toolCalls?.length) return message;
    return {
      ...message,
      toolCalls: message.toolCalls.map((call) => ({
        ...call,
        name: hardNormalizeToolName(call.name, sorted),
      })),
    };
  });
}


/** Hard cap for tool results in the model transcript — keeps context from ballooning. */
const TOOL_RESULT_CHAR_LIMIT = 6000;

/**
 * read_file is hard-capped to ~400 lines in the tool itself.
 * ~400 lines × ~120 chars + header ≈ 50k worst case; 48k is enough headroom
 * without inviting full multi-k dumps (those no longer come back from the tool).
 */
const READ_FILE_RESULT_CHAR_LIMIT = 48000;

/**
 * The skill tool enforces its own caps (SKILL.md body 250k chars, reference
 * files up to 400 KB). This only exists to stop a runaway serialization, so it
 * sits above every cap the tool can produce — a skill always arrives whole.
 */
const SKILL_RESULT_CHAR_LIMIT = 500_000;


function toolResultCharLimit(toolName = "") {
  if (toolName === "read_file") return READ_FILE_RESULT_CHAR_LIMIT;
  if (toolName === "skill") return SKILL_RESULT_CHAR_LIMIT;
  // Write tools carry an auto-appended ## code_impact card — need headroom.
  if (toolName === "edit_file" || toolName === "create_file") return 12_000;
  // Vision results end with compact preview descriptors; truncating the JSON
  // would drop them and the chat could no longer show what the model looked at.
  // The inspector protocol produces long zone-by-zone reviews (10–15k chars in Russian).
  if (toolName === "vision" || toolName === "vision_godot") return 40_000;
  // Global memory: grep pages and dig briefings are the whole point of the call.
  if (toolName === "memory_search") return 40_000;
  return TOOL_RESULT_CHAR_LIMIT;
}


function extractToolImages(data) {
  if (!data || typeof data !== "object") return undefined;
  const out = [];
  const seen = new Set();
  const push = (img) => {
    if (!img) return;
    if (typeof img === "string") {
      const u = img.trim();
      if (!u || seen.has(u)) return;
      seen.add(u);
      out.push({ url: u });
      return;
    }
    if (typeof img !== "object") return;
    const url = String(img.url || img.dataUrl || img.src || "").trim();
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({
      url,
      mimeType: img.mimeType || img.mediaType || undefined,
      name: img.name || img.filename || undefined,
    });
  };
  // Only the reserved tool-output fields opt into multimodal history. Generic
  // response properties such as `image_url` / `dataUrl` are often page metadata
  // returned by web tools, not user attachments. Promoting them made the next model
  // request try to download a transient site asset (often 404) or sent image_url to
  // text-only endpoints even though the user never attached an image.
  if (Array.isArray(data.__images)) {
    for (const img of data.__images) push(img);
  }
  if (data.__image) push(data.__image);
  return out.length ? out : undefined;
}


async function toDisplayContentAsync(data, toolName = "") {
  if (toolName === "read_file" || toolName === "edit_file" || toolName === "create_file") {
    return p03.toDisplayContent(data, toolName);
  }
  try {
    const text = await executeWorkerTask("formatToolResult", {
      value: data,
      limit: toolResultCharLimit(toolName),
    });
    return String(text || "");
  } catch {
    return p03.toDisplayContent(data, toolName);
  }
}
exports.normalizeMessageToolCalls = normalizeMessageToolCalls;
exports.TOOL_RESULT_CHAR_LIMIT = TOOL_RESULT_CHAR_LIMIT;
exports.READ_FILE_RESULT_CHAR_LIMIT = READ_FILE_RESULT_CHAR_LIMIT;
exports.SKILL_RESULT_CHAR_LIMIT = SKILL_RESULT_CHAR_LIMIT;
exports.toolResultCharLimit = toolResultCharLimit;
exports.extractToolImages = extractToolImages;
exports.toDisplayContentAsync = toDisplayContentAsync;
