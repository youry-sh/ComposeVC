const { readResponseEvents, fetchWithRetry } = require("./utils.cjs");
const { normalizeModelOutput } = require("./thinking.cjs");
const {
  contentToText,
  toOpenAIMessageContent,
  openAIContentToAnthropicBlocks,
  modelSupportsImages,
  extractAssistantImages,
  collectImages,
  parseDataUrl,
} = require("./contentParts.cjs");

/**
 * max_tokens is mandatory for Anthropic and used to be pinned to 4096, which cut
 * long answers (and long tool arguments) mid-stream. The model catalog knows the
 * real ceiling; 64000 is the highest any current Claude model accepts.
 */
const MAX_OUTPUT_TOKENS = 64000;
const DEFAULT_OUTPUT_TOKENS = 8192;

function outputTokenLimit(model) {
  const configured = Number(model?.outputLimit);
  return Number.isFinite(configured) && configured > 0
    ? Math.min(Math.floor(configured), MAX_OUTPUT_TOKENS)
    : DEFAULT_OUTPUT_TOKENS;
}

/** Anthropic tool_use.input must always be a JSON object (never a string). */
function normalizeToolInput(input) {
  if (input && typeof input === "object" && !Array.isArray(input)) return input;
  if (typeof input === "string" && input.trim()) {
    try {
      const parsed = JSON.parse(input);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Internal history can carry either flat { id, name, input } tool calls or raw
 * OpenAI { id, function: { name, arguments } } entries (imported transcripts).
 */
function normalizeToolCall(call) {
  const fn = call?.function || {};
  const name = call?.name || fn.name || call?.tool_name;
  const id = call?.id || call?.tool_call_id || call?.toolUseId;
  const rawInput = call?.input ?? call?.arguments ?? fn.arguments;
  return {
    id: id == null || id === "" ? "" : String(id),
    name: name ? String(name) : "",
    input: normalizeToolInput(rawInput),
  };
}

/** data:/http(s) URL → Anthropic image block (null when the URL is unusable). */
function toAnthropicImageBlock(img) {
  const parsed = parseDataUrl(img?.url);
  if (parsed) {
    return {
      type: "image",
      source: { type: "base64", media_type: parsed.mimeType, data: parsed.data },
    };
  }
  const url = String(img?.url || "").trim();
  if (/^https?:\/\//i.test(url)) {
    return { type: "image", source: { type: "url", url } };
  }
  return null;
}

function buildPayload({ model, messages, tools }) {
  const modelName = String(model?.name || model?.id || "").trim();
  if (!modelName) {
    throw new Error("Anthropic adapter: model name is missing (expected model.name or model.id).");
  }
  if (!Array.isArray(messages) || !messages.length) {
    throw new Error("Anthropic adapter: messages must be a non-empty array.");
  }
  const supportImages = modelSupportsImages(modelName, "anthropic");
  // Anthropic rejects empty system entries; join only blocks that carry text.
  const system = messages
    .filter((message) => message?.role === "system")
    .map((message) => contentToText(message.content).trim())
    .filter(Boolean)
    .join("\n\n");

  const converted = [];
  // Anthropic requires the first message to be a user turn; leading assistant
  // messages (or a system-only transcript) would be rejected with 400.
  let firstTurn = true;
  for (const message of messages) {
    if (!message || message.role === "system") continue;

    if (message.role === "tool") {
      const toolUseId = message.toolCallId ?? message.tool_call_id;
      if (toolUseId == null || toolUseId === "") {
        // A tool_result without tool_use_id is rejected by the API; fail with a
        // readable message instead of sending `tool_use_id: undefined`.
        throw new Error(
          `Anthropic adapter: tool result${message.toolName ? ` for "${message.toolName}"` : ""} has no toolCallId.`
        );
      }
      // Anthropic only accepts images inside tool_result.content (a sibling
      // image block in the same user turn is not a valid tool result payload).
      const resultContent = [];
      const text = contentToText(message.content);
      if (text) resultContent.push({ type: "text", text });
      if (supportImages) {
        for (const img of collectImages(message)) {
          const block = toAnthropicImageBlock(img);
          if (block) resultContent.push(block);
        }
      }
      converted.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: String(toolUseId),
            content: resultContent.length ? resultContent : "",
          },
        ],
      });
      firstTurn = false;
      continue;
    }

    if (message.role === "assistant" && message.toolCalls?.length) {
      const blocks = [];
      const text = contentToText(message.content).trim();
      if (text) blocks.push({ type: "text", text });
      for (const rawCall of message.toolCalls) {
        const call = normalizeToolCall(rawCall);
        // tool_use without id/name would break the tool_result pairing and 400.
        if (!call.id || !call.name) continue;
        blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.input });
      }
      if (!blocks.length) continue;
      converted.push({ role: "assistant", content: blocks });
      firstTurn = false;
      continue;
    }

    const openaiContent = toOpenAIMessageContent(message, { supportImages });
    const role = message.role === "assistant" ? "assistant" : "user";
    let blocks;
    if (role === "assistant") {
      const text = contentToText(openaiContent).trim();
      blocks = text ? [{ type: "text", text }] : [];
    } else {
      blocks = openAIContentToAnthropicBlocks(openaiContent, { supportImages }).filter(
        (block) => block.type !== "text" || String(block.text || "").trim()
      );
    }
    // Anthropic rejects messages whose content array is empty, and the
    // conversation must open with a user turn.
    if (!blocks.length) continue;
    if (firstTurn && role === "assistant") {
      blocks = [{ type: "text", text: "(continue)" }];
    }
    converted.push({ role, content: blocks });
    firstTurn = false;
  }

  if (!converted.length) {
    throw new Error("Anthropic adapter: no user/assistant messages to send.");
  }

  const payload = {
    model: modelName,
    max_tokens: outputTokenLimit(model),
    stream: true,
    ...(system ? { system } : {}),
    messages: converted,
  };

  if (Array.isArray(tools) && tools.length) {
    const convertedTools = tools
      .map((tool) => ({
        name: String(tool?.name || "").trim(),
        description: tool?.description ? String(tool.description).trim() : undefined,
        input_schema:
          tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} },
      }))
      // tool_use without a name is rejected with 400; another parameterless
      // tool (e.g. {}) would crash the whole mapping, so schema is defaulted.
      .filter((tool) => Boolean(tool.name));
    if (convertedTools.length) {
      payload.tools = convertedTools.map(({ description, ...rest }) =>
        description ? { ...rest, description } : rest
      );
    }
  }

  return payload;
}

async function execute({ provider, model, messages, tools, onRetry, signal, onDelta }) {
  const baseUrl = typeof provider?.baseUrl === "string" ? provider.baseUrl.trim() : "";
  if (!baseUrl) {
    throw new Error("Anthropic adapter: provider.baseUrl is not configured for this model.");
  }
  const response = await fetchWithRetry(
    `${baseUrl.replace(/\/+$/, "")}/v1/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": provider.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(buildPayload({ model, messages, tools })),
      signal,
    },
    { providerName: "Anthropic", onRetry }
  );

  let content = "";
  let reasoning = "";
  let usage = null;
  const toolCalls = [];
  const toolBlocks = new Map();
  const imageBlocks = [];

  const mergeUsage = (raw) => {
    if (!raw || typeof raw !== "object") return;
    const promptTokens = Number(raw.input_tokens ?? raw.prompt_tokens ?? 0) || 0;
    const completionTokens = Number(raw.output_tokens ?? raw.completion_tokens ?? 0) || 0;
    const nextPrompt = promptTokens || usage?.promptTokens || 0;
    const nextCompletion = completionTokens || usage?.completionTokens || 0;
    usage = {
      promptTokens: nextPrompt,
      completionTokens: nextCompletion,
      totalTokens: nextPrompt + nextCompletion,
    };
  };

  const consumeChunk = (chunk) => {
    if (!chunk || typeof chunk !== "object") return;
    // In-band SSE errors (overloaded_error, invalid_request_error, …) arrive as
    // regular events; ignoring them produced an empty "successful" answer.
    if (chunk.type === "error" || (chunk.error && !chunk.delta && !chunk.content_block)) {
      const detail = chunk.error?.message || chunk.error?.type || "unknown stream error";
      throw new Error(`Anthropic stream error: ${detail}`);
    }
    // Input tokens are announced once in message_start.message.usage; output
    // tokens arrive later in message_delta.usage — both must be merged.
    if (chunk.message?.usage) mergeUsage(chunk.message.usage);
    if (chunk.usage) mergeUsage(chunk.usage);

    let textDelta = "";
    let reasoningDelta = "";
    if (chunk.type === "content_block_start" && chunk.content_block?.type === "tool_use") {
      if (chunk.content_block.id && chunk.content_block.name) {
        toolBlocks.set(chunk.index ?? toolBlocks.size, {
          id: chunk.content_block.id,
          name: chunk.content_block.name,
          json: "",
        });
      }
    } else if (chunk.type === "content_block_start" && chunk.content_block?.type === "text") {
      // Streaming-native Anthropic event: the text itself follows as deltas.
    } else if (chunk.type === "content_block_delta") {
      textDelta = chunk.delta?.text || "";
      reasoningDelta = chunk.delta?.thinking || "";
      content += textDelta;
      reasoning += reasoningDelta;
      if (chunk.delta?.type === "input_json_delta") {
        const tool = toolBlocks.get(chunk.index);
        if (tool) tool.json += chunk.delta.partial_json || "";
      }
    }

    for (const block of chunk.content || []) {
      if (block.type === "text") {
        content += block.text || "";
        textDelta += block.text || "";
      }
      if (block.type === "thinking") {
        const value = block.thinking || block.text || "";
        reasoning += value;
        reasoningDelta += value;
      }
      if (block.type === "image") imageBlocks.push(block);
      if (block.type === "tool_use") {
        const call = normalizeToolCall(block);
        if (call.id && call.name) toolCalls.push(call);
      }
    }
    if (textDelta || reasoningDelta) onDelta?.({ text: textDelta, reasoning: reasoningDelta });
  };

  await readResponseEvents(response, "Anthropic", consumeChunk, { collectEvents: false });
  for (const tool of toolBlocks.values()) {
    if (!tool.id || !tool.name) continue;
      if (toolCalls.some((call) => call.id === tool.id && call.name === tool.name)) continue;
    let input = {};
    if (tool.json) {
      try {
        input = normalizeToolInput(tool.json);
      } catch {
        input = {};
      }
    }
    toolCalls.push({ id: tool.id, name: tool.name, input });
  }

  // Answer text is clean; reasoning is ephemeral for live UI only (not saved).
  const normalized = normalizeModelOutput({ content, reasoning });
  let images = [];
  try {
    images = extractAssistantImages(imageBlocks);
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
