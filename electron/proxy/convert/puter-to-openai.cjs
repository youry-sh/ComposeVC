/**
 * Puter driver transport (the puter.js path): POST /drivers/call.
 *
 * The OpenAI-compatible surface (/puterai/openai/v1) is subscriber-only, while
 * the chat driver charges the account's monthly allowance — so this converter
 * speaks the driver envelope and maps its NDJSON chunks to OpenAI SSE.
 */

const { chatChunk, chatCompletionResponse, uid } = require("../openaiFormat.cjs");

const INTERFACE = "puter-chat-completion";
const DRIVER = "ai-chat";

function openaiToPuterRequest(body = {}, opts = {}) {
  const args = {
    messages: Array.isArray(body.messages) ? body.messages : [],
    model: opts.upstreamModel || body.model,
    stream: Boolean(body.stream),
    // Incremental tool-call deltas; the final `tool_use` line is skipped then.
    streamToolInput: true,
    // Ask for the OpenAI-shaped non-stream result (string content, tool_calls).
    normalize: true,
  };

  if (body.temperature != null) args.temperature = body.temperature;
  if (body.top_p != null) args.top_p = body.top_p;
  const maxTokens = body.max_tokens ?? body.max_completion_tokens;
  if (maxTokens != null) args.max_tokens = maxTokens;
  if (Array.isArray(body.tools) && body.tools.length) {
    args.tools = body.tools;
    if (body.tool_choice != null) args.tool_choice = body.tool_choice;
    if (body.parallel_tool_calls != null) args.parallel_tool_calls = body.parallel_tool_calls;
  }
  if (Array.isArray(body.stop)) {
    if (body.stop.length) args.stopSequences = body.stop;
  } else if (typeof body.stop === "string" && body.stop) {
    args.stopSequences = [body.stop];
  }
  if (body.reasoning_effort) args.reasoning_effort = body.reasoning_effort;

  return {
    interface: INTERFACE,
    driver: DRIVER,
    test_mode: false,
    method: "complete",
    args,
  };
}

function unwrap(data) {
  if (!data || typeof data !== "object") return {};
  if (data.success === false) {
    const error = data.error;
    const message =
      (error && typeof error === "object" ? error.message || error.code : error) ||
      "Puter request failed";
    throw new Error(String(message));
  }
  return data.result && typeof data.result === "object" ? data.result : data;
}

function contentToText(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text || part?.content || ""))
      .join("");
  }
  return String(content);
}

function puterMessageToOpenAI(data, model) {
  const result = unwrap(data);
  const message = result.message && typeof result.message === "object" ? result.message : {};
  const toolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map((call) => ({
        id: call.id,
        name: call.function?.name || call.name || "",
        arguments:
          typeof call.function?.arguments === "string"
            ? call.function.arguments
            : JSON.stringify(call.input || call.function?.arguments || {}),
      }))
    : [];

  return chatCompletionResponse({
    id: result.id || undefined,
    model: result.model || model,
    content: contentToText(message.content),
    reasoning: typeof message.reasoning === "string" ? message.reasoning : "",
    toolCalls,
    finishReason:
      result.finish_reason || (toolCalls.length ? "tool_calls" : "stop"),
    usage: result.usage || null,
  });
}

function createPuterStreamState(model) {
  return {
    messageId: null,
    model,
    roleSent: false,
    toolIndex: new Map(),
    streamedTools: new Set(),
    toolCount: 0,
    sawTool: false,
    usage: null,
  };
}

function makeChunk(state, delta, finishReason = null, usage = null) {
  if (!state.messageId) state.messageId = uid();
  const out = { ...(delta || {}) };
  if (!state.roleSent) {
    out.role = "assistant";
    state.roleSent = true;
  }
  return chatChunk({
    id: state.messageId,
    model: state.model,
    delta: out,
    finishReason,
    usage,
  });
}

function toolIndexFor(state, id) {
  const key = String(id || `call_${state.toolCount}`);
  if (!state.toolIndex.has(key)) state.toolIndex.set(key, state.toolCount++);
  return { key, index: state.toolIndex.get(key) };
}

function puterStreamToOpenAIChunks(chunk, state) {
  if (!chunk || typeof chunk !== "object") return [];
  const type = String(chunk.type || "");

  if (type === "text" || (!type && typeof chunk.text === "string")) {
    const text = typeof chunk.text === "string" ? chunk.text : "";
    return text ? [makeChunk(state, { content: text })] : [];
  }

  if (type === "reasoning") {
    const reasoning = chunk.reasoning;
    const text =
      typeof reasoning === "string"
        ? reasoning
        : reasoning?.text || reasoning?.content || "";
    return text ? [makeChunk(state, { reasoning_content: text })] : [];
  }

  if (type === "tool_use_start") {
    const { key, index } = toolIndexFor(state, chunk.id);
    state.sawTool = true;
    state.streamedTools.add(key);
    return [
      makeChunk(state, {
        tool_calls: [
          { index, id: key, type: "function", function: { name: chunk.name || "", arguments: "" } },
        ],
      }),
    ];
  }

  if (type === "tool_input_delta") {
    const partial = typeof chunk.partialJson === "string" ? chunk.partialJson : "";
    if (!partial) return [];
    const { key, index } = toolIndexFor(state, chunk.id);
    state.sawTool = true;
    state.streamedTools.add(key);
    return [
      makeChunk(state, { tool_calls: [{ index, function: { arguments: partial } }] }),
    ];
  }

  if (type === "tool_use") {
    state.sawTool = true;
    const { key, index } = toolIndexFor(state, chunk.id);
    // The start/delta chunks already carried this call.
    if (state.streamedTools.has(key)) return [];
    return [
      makeChunk(state, {
        tool_calls: [
          {
            index,
            id: key,
            type: "function",
            function: { name: chunk.name || "", arguments: JSON.stringify(chunk.input || {}) },
          },
        ],
      }),
    ];
  }

  if (type === "usage") {
    state.usage = chunk.usage || null;
    const finishReason =
      chunk.finish_reason || (state.sawTool ? "tool_calls" : "stop");
    return [makeChunk(state, {}, finishReason, state.usage)];
  }

  return [];
}

module.exports = {
  openaiToPuterRequest,
  puterMessageToOpenAI,
  createPuterStreamState,
  puterStreamToOpenAIChunks,
};
