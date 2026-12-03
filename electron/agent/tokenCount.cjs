const { countTokens: rawCountTokens } = require("gpt-tokenizer");

function countTokens(text) {
  const value = text == null ? "" : String(text);
  if (value.length >= CJK_FAST_PATH_CHARS && CJK_CHAR.test(value)) {
    return approximateCjkTokens(value);
  }
  try {
    return rawCountTokens(value, { disallowedSpecial: new Set() });
  } catch {
    try {
      return rawCountTokens(value);
    } catch {
      return Math.ceil(value.length / 4);
    }
  }
}

const MESSAGE_OVERHEAD_TOKENS = 4;
const REPLY_PRIMING_TOKENS = 3;
const TOOL_SCHEMA_OVERHEAD_TOKENS = 8;

/**
 * gpt-tokenizer degrades superlinearly on long CJK runs (minutes for a 300k
 * character block), so long CJK text is estimated from its ideograph count.
 */
const CJK_FAST_PATH_CHARS = 20_000;
const CJK_CHAR = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

function approximateCjkTokens(value) {
  let cjk = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  return cjk + Math.ceil((value.length - cjk) / 4);
}const messageTokenCache = new WeakMap();
const toolSchemaTokenCache = new WeakMap();

function stringifyForTokens(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function contentTextForTokens(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return stringifyForTokens(content);
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (!part || typeof part !== "object") return "";
      if (part.type === "image_url" || part.type === "image" || part.type === "input_image") return "";
      if (part.type === "text" || part.type === "input_text" || part.type === "output_text") {
        return String(part.text || "");
      }
      return part.text ? String(part.text) : "";
    })
    .filter(Boolean)
    .join("\n");
}

/** Rough vision surcharge: fixed per-image estimate without tokenizing base64. */
const IMAGE_URL_RE = /^(?:data:image\/|https?:\/\/|file:\/\/)/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)(?:[?#]|$)/i;

/** A bare string is an image reference only when it actually points at one. */
function looksLikeImageRef(value) {
  const s = String(value || "").trim();
  if (!s) return false;
  if (IMAGE_URL_RE.test(s)) return true;
  return IMAGE_EXT_RE.test(s);
}

/** Extract the url/data string from every image-part shape the providers use. */
function imageRefOf(part) {
  if (part == null) return "";
  if (typeof part === "string") return looksLikeImageRef(part) ? part : "";
  if (typeof part !== "object") return "";
  const direct = part.image_url ?? part.url ?? part.dataUrl ?? part.src;
  if (typeof direct === "string") return direct;
  if (direct && typeof direct === "object" && typeof direct.url === "string") return direct.url;
  // Anthropic-style { type: "image", source: { type: "base64"|"url", data|url } }
  const source = part.source;
  if (source && typeof source === "object") {
    if (typeof source.url === "string") return source.url;
    if (typeof source.data === "string") return source.data;
  }
  return "";
}

function countImageTokens(imagesOrContent) {
  const list = Array.isArray(imagesOrContent) ? imagesOrContent : [];
  let total = 0;
  for (const img of list) {
    // Plain text parts of a content array are counted as text, never as an image.
    if (imageRefOf(img)) total += 85;
  }
  return total;
}

function countMessageTokens(message) {
  if (!message) return MESSAGE_OVERHEAD_TOKENS;
  const cached = messageTokenCache.get(message);
  if (cached !== undefined) return cached;
  let total = MESSAGE_OVERHEAD_TOKENS + countTokens(contentTextForTokens(message.content));
  if (Array.isArray(message.content)) {
    total += countImageTokens(message.content);
  }
  if (Array.isArray(message.images) && message.images.length) {
    total += countImageTokens(message.images);
  }
  if (message.role) total += countTokens(message.role);
  if (message.toolCallId) total += countTokens(message.toolCallId);
  if (message.toolName) total += countTokens(message.toolName);
  const toolCalls = Array.isArray(message.toolCalls) ? message.toolCalls : [];
  for (const call of toolCalls) {
    if (!call) continue;
    total += TOOL_SCHEMA_OVERHEAD_TOKENS;
    total += countTokens(call.id || "");
    total += countTokens(call.name || "");
    total += countTokens(stringifyForTokens(call.input || {}));
  }
  messageTokenCache.set(message, total);
  return total;
}

function countMessagesTokens(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const total = list.reduce((sum, message) => sum + countMessageTokens(message), 0);
  return total + REPLY_PRIMING_TOKENS;
}

function countToolSchemaTokens(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return 0;
  const cached = toolSchemaTokenCache.get(tools);
  if (cached !== undefined) return cached;
  const total = tools.reduce((sum, tool) => {
    if (!tool) return sum;
    return sum + TOOL_SCHEMA_OVERHEAD_TOKENS + countTokens(tool.name || "") + countTokens(tool.description || "") + countTokens(stringifyForTokens(tool.inputSchema || {}));
  }, 0);
  toolSchemaTokenCache.set(tools, total);
  return total;
}

function estimatePromptTokens(options = {}) {
  const { messages, systemPrompt = "", tools = [] } = options || {};
  return (
    countMessagesTokens(messages) +
    // A system prompt may arrive as content parts, not just a string.
    countTokens(contentTextForTokens(systemPrompt)) +
    countToolSchemaTokens(tools)
  );
}

function makeUsageEstimate(promptTokens, completionText = "") {
  // Coerce once: a string/number-like prompt count must not turn totalTokens into "125".
  const numericPrompt = Number(promptTokens);
  const prompt = Number.isFinite(numericPrompt) && numericPrompt > 0 ? numericPrompt : 0;
  const completionTokens = countTokens(contentTextForTokens(completionText));
  return {
    promptTokens: prompt,
    completionTokens,
    totalTokens: prompt + completionTokens,
    estimated: true,
  };
}

module.exports = { countTokens, countMessageTokens, countMessagesTokens, countToolSchemaTokens, estimatePromptTokens, makeUsageEstimate };
