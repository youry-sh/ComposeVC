const { readResponseEvents, fetchWithRetry } = require("./utils.cjs");
const { normalizeModelOutput } = require("./thinking.cjs");
const {
  contentToText,
  toOpenAIMessageContent,
  openAIContentToGeminiParts,
  modelSupportsImages,
  extractAssistantImages,
  collectImages,
  parseDataUrl,
} = require("./contentParts.cjs");

function normalizeArgs(args) {
  if (args == null) return {};
  if (typeof args === "string") {
    try {
      const parsed = JSON.parse(args);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof args === "object" && !Array.isArray(args) ? args : {};
}

/**
 * Append one turn to `contents`. Gemini rejects consecutive turns with the same
 * role (and empty parts[]), so same-role neighbours are merged and empty text
 * parts are dropped instead of producing an invalid request.
 */
function appendContent(contents, role, parts) {
  const cleaned = [];
  for (const part of parts || []) {
    if (!part || typeof part !== "object") continue;
    if (typeof part.text === "string" && !part.text) continue;
    cleaned.push(part);
  }
  if (!cleaned.length) return;
  const last = contents[contents.length - 1];
  if (last && last.role === role) {
    last.parts.push(...cleaned);
    return;
  }
  contents.push({ role, parts: cleaned });
}

function isSystemRole(role) {
  return role === "system" || role === "developer";
}

function buildPayload({ model, messages, tools }) {
  const modelName = String(model?.name || model?.id || "").trim();
  const supportImages = modelSupportsImages(modelName, "gemini");
  const contents = [];

  // Gemini's functionResponse.name must echo the originating functionCall name;
  // tool rows carry only toolCallId, so resolve it from the assistant history.
  // Each call id is mapped to a queue of names in order, so a reused/default id
  // is matched to the right call instead of the last one seen.
  const toolNameQueueById = new Map();
  for (const message of messages) {
    if (message?.role !== "assistant" || !Array.isArray(message.toolCalls)) continue;
    for (const call of message.toolCalls) {
      if (call?.id == null || !call.name) continue;
      const key = String(call.id);
      const queue = toolNameQueueById.get(key);
      if (queue) queue.push(call.name);
      else toolNameQueueById.set(key, [call.name]);
    }
  }
  const resolveToolName = (id) => {
    if (id == null) return undefined;
    const queue = toolNameQueueById.get(String(id));
    if (!queue || !queue.length) return undefined;
    return queue.length > 1 ? queue.shift() : queue[0];
  };

  for (const message of messages) {
    if (!message || isSystemRole(message.role)) continue;

    if (message.role === "tool") {
      const parts = [
        {
          functionResponse: {
            name:
              message.toolName ||
              resolveToolName(message.toolCallId) ||
              "unknown_function",
            response: { result: contentToText(message.content) },
          },
        },
      ];
      if (supportImages) {
        const images = collectImages(message);
        for (const img of images) {
          const parsed = parseDataUrl(img.url);
          if (parsed) {
            parts.push({
              inlineData: {
                mimeType: parsed.mimeType,
                data: parsed.data,
              },
            });
          }
        }
      }
      appendContent(contents, "user", parts);
      continue;
    }

    if (message.role === "assistant" && message.toolCalls?.length) {
      const parts = [];
      const text = contentToText(message.content);
      if (text) parts.push({ text });
      for (const call of message.toolCalls) {
        parts.push({ functionCall: { name: call.name, args: normalizeArgs(call.input) } });
      }
      appendContent(contents, "model", parts);
      continue;
    }

    const openaiContent = toOpenAIMessageContent(message, { supportImages });
    appendContent(
      contents,
      message.role === "assistant" ? "model" : "user",
      openAIContentToGeminiParts(openaiContent, { supportImages })
    );
  }

  // Gemini expects a user turn first; a history sliced at an assistant reply
  // would otherwise be rejected with INVALID_ARGUMENT.
  if (contents.length && contents[0].role !== "user") {
    contents.unshift({ role: "user", parts: [{ text: "(continue)" }] });
  }

  const systemInstruction = messages
    .filter((message) => isSystemRole(message?.role))
    .map((message) => contentToText(message.content))
    .join("\n\n");

  const payload = { contents };
  if (systemInstruction) {
    payload.systemInstruction = { parts: [{ text: systemInstruction }] };
  }
  if (tools && tools.length) {
    payload.tools = [
      {
        functionDeclarations: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        })),
      },
    ];
  }

  return payload;
}

async function execute({ provider, model, messages, tools, onRetry, signal, onDelta }) {
  const baseUrl = provider.baseUrl.replace(/\/$/, "");
  const response = await fetchWithRetry(
    `${baseUrl}/v1beta/models/${model.name}:streamGenerateContent?alt=sse&key=${provider.apiKey}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildPayload({ model, messages, tools })),
      signal,
    },
    { providerName: "Gemini", onRetry }
  );

  let content = "";
  let reasoning = "";
  let usage = null;
  const toolCalls = [];
  const imageParts = [];
  let blockReason = "";
  let finishReason = "";
  let finishMessage = "";

  const consumeChunk = (chunk) => {
    if (chunk?.promptFeedback?.blockReason) {
      blockReason = String(chunk.promptFeedback.blockReason);
    }
    if (chunk.usageMetadata) {
      const meta = chunk.usageMetadata;
      const promptTokens = Number(meta.promptTokenCount || 0) || 0;
      // Gemini reports thinking tokens separately; they are part of the
      // completion cost, so fold them in instead of under-reporting usage.
      const completionTokens =
        (Number(meta.candidatesTokenCount || 0) || 0) + (Number(meta.thoughtsTokenCount || 0) || 0);
      usage = {
        promptTokens,
        completionTokens,
        // Gemini's totalTokenCount may exclude thought tokens; never report a
        // total smaller than the components we actually bill.
        totalTokens:
          Math.max(
            Number(meta.totalTokenCount || 0) || 0,
            promptTokens + completionTokens
          ) || 0,
      };
    }

    let textDelta = "";
    let reasoningDelta = "";
    for (const candidate of chunk.candidates || []) {
      if (candidate?.finishReason && candidate.finishReason !== "FINISH_REASON_UNSPECIFIED") {
        finishReason = String(candidate.finishReason);
      }
      if (candidate?.finishMessage) finishMessage = String(candidate.finishMessage);
      for (const part of candidate.content?.parts || []) {
        if (part?.thought) {
          if (part.text) {
            reasoning += part.text;
            reasoningDelta += part.text;
          }
          continue;
        }
        if (part.text) {
          content += part.text;
          textDelta += part.text;
        }
        const inline = part.inlineData || part.inline_data;
        if (inline?.data) {
          imageParts.push({
            type: "image",
            inlineData: {
              mimeType: inline.mimeType || inline.mime_type || "image/png",
              data: inline.data,
            },
          });
        }
        if (part.functionCall?.name) {
          toolCalls.push({
            id: `${part.functionCall.name}-${toolCalls.length}`,
            name: part.functionCall.name,
            input: normalizeArgs(part.functionCall.args),
          });
        }
      }
    }
    if (textDelta || reasoningDelta) onDelta?.({ text: textDelta, reasoning: reasoningDelta });
  };

  await readResponseEvents(response, "Gemini", consumeChunk, { collectEvents: false });

  // An empty SSE body, a safety block or a malformed function call used to be
  // returned as a silent empty answer; surface the real reason instead.
  if (!content.trim() && !reasoning.trim() && !toolCalls.length && !imageParts.length) {
    const detail = blockReason
      ? `prompt blocked (${blockReason})`
      : finishReason && finishReason !== "STOP"
        ? `finish reason ${finishReason}${finishMessage ? `: ${finishMessage}` : ""}`
        : finishMessage || "empty response";
    throw new Error(`Gemini returned no content: ${detail}`);
  }

  // Answer text is clean; reasoning is ephemeral for live UI only (not saved).
  const normalized = normalizeModelOutput({ content, reasoning });
  let images = [];
  try {
    images = extractAssistantImages(imageParts);
  } catch {
    images = [];
  }
  return {
    text: normalized.text,
    reasoning: normalized.reasoning || "",
    toolCalls,
    usage,
    images: images.length ? images : undefined,
  };
}

module.exports = { buildPayload, execute };
