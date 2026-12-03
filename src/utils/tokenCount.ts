import { countTokens as rawCountTokens } from "gpt-tokenizer";
import { ChatRequestMessage } from "../types";

function safeCountTokens(text: unknown): number {
  const value = typeof text === "string" ? text : text == null ? "" : String(text);
  if (!value) return 0;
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

/**
 * CJK runs make gpt-tokenizer superlinear — a 300k-character block takes minutes
 * — so long CJK text is estimated from its ideograph count instead. BPE keeps
 * those near one token per character, which is accurate enough for the ring.
 */
const CJK_FAST_PATH_CHARS = 20_000;
const CJK_CHAR = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

function approximateCjkTokens(value: string): number {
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
}const TOOL_CALL_OVERHEAD_TOKENS = 3;
/** Fixed rough vision surcharge — never derived from the (base64) payload length. */
const IMAGE_OVERHEAD_TOKENS = 85;

export const SYSTEM_PROMPT_OVERHEAD_ESTIMATE = 400;

function stringifyForTokens(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Tokenizable text of a content field. Multimodal parts are reduced to their
 * text: image parts (data URLs / base64 blobs) are booked once as an image
 * surcharge in countImageTokens instead of being tokenized as characters —
 * tokenizing the serialized parts used to inflate a single screenshot by tens
 * of thousands of tokens.
 */
function contentTextForTokens(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return stringifyForTokens(content);
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      if (part) parts.push(part);
      continue;
    }
    if (!part || typeof part !== "object") continue;
    const { type, text } = part as { type?: unknown; text?: unknown };
    if (type === "image_url" || type === "image" || type === "input_image") continue;
    if (typeof text === "string" && text) parts.push(text);
  }
  return parts.join("\n");
}

const IMAGE_URL_RE = /^(?:data:image\/|https?:\/\/|file:\/\/)/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)(?:[?#]|$)/i;

/** A bare string is an image reference only when it actually points at one. */
function looksLikeImageRef(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const s = value.trim();
  if (!s) return false;
  return IMAGE_URL_RE.test(s) || IMAGE_EXT_RE.test(s);
}

/** URL/data string of every image shape providers and persisted chats use. */
function imageRefOf(part: unknown): string {
  if (part == null) return "";
  if (typeof part === "string") return looksLikeImageRef(part) ? part : "";
  if (typeof part !== "object") return "";
  const record = part as {
    image_url?: unknown;
    url?: unknown;
    dataUrl?: unknown;
    src?: unknown;
    source?: unknown;
  };
  const direct = record.image_url ?? record.url ?? record.dataUrl ?? record.src;
  if (typeof direct === "string") return direct;
  if (direct && typeof direct === "object") {
    const nestedUrl = (direct as { url?: unknown }).url;
    if (typeof nestedUrl === "string") return nestedUrl;
  }
  // Anthropic-style { type: "image", source: { type: "base64"|"url", data|url } }
  const source = record.source;
  if (source && typeof source === "object") {
    const { url, data } = source as { url?: unknown; data?: unknown };
    if (typeof url === "string") return url;
    if (typeof data === "string") return data;
  }
  return "";
}

/** Rough vision surcharge so image attachments inflate the context ring. */
function countImageTokens(list: unknown): number {
  if (!Array.isArray(list)) return 0;
  let total = 0;
  for (const item of list) {
    // Plain text parts are counted as text, never as an image.
    if (imageRefOf(item)) total += IMAGE_OVERHEAD_TOKENS;
  }
  return total;
}

export function countMessageTokens(message: ChatRequestMessage): number {
  if (!message || typeof message !== "object") return MESSAGE_OVERHEAD_TOKENS;
  let total =
    MESSAGE_OVERHEAD_TOKENS +
    safeCountTokens(contentTextForTokens(message.content)) +
    safeCountTokens(message.role || "");
  total += countImageTokens(message.content) + countImageTokens(message.images);
  if (message.toolName) total += safeCountTokens(message.toolName);
  if (message.toolCallId) total += safeCountTokens(message.toolCallId);
  // Tool calls travel with the prompt, so their name/args belong to the estimate.
  const toolCalls = Array.isArray(message.toolCalls) ? message.toolCalls : [];
  for (const call of toolCalls) {
    if (!call) continue;
    total +=
      TOOL_CALL_OVERHEAD_TOKENS +
      safeCountTokens(call.id || "") +
      safeCountTokens(call.name || "") +
      safeCountTokens(stringifyForTokens(call.input ?? {}));
  }
  return total;
}

export function countMessagesTokens(messages: ChatRequestMessage[]): number {
  const list = Array.isArray(messages) ? messages : [];
  let total = 0;
  // Priming tokens are only paid when there is at least one message to continue.
  if (!list.length) return 0;
  for (const message of list) total += countMessageTokens(message);
  return total + REPLY_PRIMING_TOKENS;
}

export { safeCountTokens as countTokens };
