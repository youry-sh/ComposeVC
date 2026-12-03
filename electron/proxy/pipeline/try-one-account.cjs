const { openaiToResponsesRequest, cacheAffinity, responsesMessageToOpenAI, createResponsesStreamState, responsesEventToOpenAIChunks, getConverter, storeApi, wireJsonStringify } = require("./00-requires.cjs");
const { FAILOVER_CONNECT_TIMEOUT_MS, addAnthropicCacheBreakpoints } = require("./context-overflow-margin-tokens.cjs");
const { withConnectTimeout } = require("./with-connect-timeout.cjs");


async function tryOneAccount({
  openaiBody,
  route,
  provider,
  account,
  connection,
  mode,
  signal,
  onLog,
  userDataPath,
  connectTimeoutMs = FAILOVER_CONNECT_TIMEOUT_MS,
  convKey = null,
}) {
  let upstreamBody;
  let stream = Boolean(openaiBody.stream);
  let converter;
  let toolNameMap = null;

  if (mode === "codex") {
    // OpenAI Codex /chatgpt.com backend-api
    upstreamBody = openaiToResponsesRequest(openaiBody, {
      upstreamModel: route.upstreamModel,
    });
    // Codex CLI sends a stable prompt_cache_key per conversation; without it every
    // turn re-prefills the whole context (the 500k-token slowdown).
    if (convKey && upstreamBody && typeof upstreamBody === "object" && !upstreamBody.prompt_cache_key) {
      upstreamBody.prompt_cache_key = cacheAffinity.uuidFromKey(convKey, "codex");
    }
    stream = true;
    converter = {
      responseMessage: (data, model) => responsesMessageToOpenAI(data, model),
      createStreamState: (model) => createResponsesStreamState(model),
      streamEvent: (ev, state) => responsesEventToOpenAIChunks(ev, state),
    };
  } else if (mode === "grok-cli") {
    const grokBackend = connection.apiBackend || "responses";
    if (grokBackend === "responses") {
      upstreamBody = openaiToResponsesRequest(openaiBody, {
        upstreamModel: route.upstreamModel || "grok-4.5",
      });
      stream = true;
      converter = {
        responseMessage: (data, model) => responsesMessageToOpenAI(data, model),
        createStreamState: (model) => createResponsesStreamState(model),
        streamEvent: (ev, state) => responsesEventToOpenAIChunks(ev, state),
      };
    } else {
      // Grok Build CLI chat backend is OpenAI-compatible.
      converter = getConverter("openai", "grok") || getConverter("openai", "openai");
      const converted = converter.request(openaiBody, {
        upstreamModel: route.upstreamModel || "grok-4.5",
      });
      upstreamBody = { ...converted };
      stream = Boolean(openaiBody.stream ?? true);
      upstreamBody.stream = stream;
      for (const k of [
        "presence_penalty",
        "frequency_penalty",
        "logprobs",
        "top_logprobs",
        "presencePenalty",
        "frequencyPenalty",
        "logprobs",
        "topLogprobs",
      ]) {
        delete upstreamBody[k];
      }
    }
  } else if (mode === "antigravity" || mode === "gemini-cli") {
    const wire = mode === "gemini-cli" ? "gemini-cli" : "antigravity";
    converter = getConverter("openai", wire);
    if (!converter?.request) {
      return { ok: false, status: 500, message: `No converter openai→${wire}` };
    }
    let projectId =
      connection.projectId ||
      connection.workspaceId ||
      account?.providerMeta?.projectId ||
      null;

    // Auto-discover projectId via loadCodeAssist (+ onboardUser for Gemini CLI)
    if (!projectId && account?.accessToken) {
      try {
        if (mode === "gemini-cli") {
          const geminiCliAuth = require("../oauth/geminiCliAuth.cjs");
          let siblingAccounts = [];
          if (userDataPath) {
            try {
              const store = await storeApi.load(userDataPath);
              siblingAccounts = store.accounts || [];
            } catch {
              /* */
            }
          }
          const disc = await geminiCliAuth.ensureProjectAssigned(account.accessToken, {
            preferredProjectId: account.providerMeta?.projectId || account.workspaceId,
            email: account.email,
            accounts: siblingAccounts,
          });
          if (disc.projectId) {
            projectId = disc.projectId;
            onLog?.({
              level: "info",
              msg: `gemini-cli: bound projectId=${projectId}${disc.note ? ` (${String(disc.note).slice(0, 80)})` : ""}`,
            });
            if (account) {
              account.providerMeta = {
                ...(account.providerMeta || {}),
                projectId,
                tier: disc.tier || account.providerMeta?.tier,
              };
              account.workspaceId = projectId;
              if (disc.tier) account.planType = disc.tier;
            }
            connection.projectId = projectId;
            connection.workspaceId = projectId;
            if (userDataPath && account?.id) {
              try {
                const store = await storeApi.load(userDataPath);
                const idx = store.accounts.findIndex((a) => a.id === account.id);
                if (idx >= 0) {
                  store.accounts[idx] = {
                    ...store.accounts[idx],
                    workspaceId: projectId,
                    planType: disc.tier || store.accounts[idx].planType,
                    providerMeta: {
                      ...(store.accounts[idx].providerMeta || {}),
                      projectId,
                      tier: disc.tier || store.accounts[idx].providerMeta?.tier,
                    },
                  };
                  await storeApi.save(userDataPath, store);
                }
              } catch {
                /* */
              }
            }
          } else if (disc.error) {
            onLog?.({ level: "warn", msg: `gemini-cli project: ${disc.error}` });
          }
        } else {
          // Antigravity — try enrich if empty
          const antigravityAuth = require("../oauth/antigravityAuth.cjs");
          const enr = await antigravityAuth.enrichWithBackend(account.accessToken);
          if (enr.projectId) {
            projectId = enr.projectId;
            connection.projectId = projectId;
            connection.workspaceId = projectId;
            if (account) {
              account.providerMeta = {
                ...(account.providerMeta || {}),
                projectId,
                tier: enr.tier || account.providerMeta?.tier,
              };
              account.workspaceId = projectId;
            }
          }
        }
      } catch (e) {
        onLog?.({
          level: "warn",
          msg: `projectId discovery failed: ${e.message || e}`,
        });
      }
    }

    if (!projectId) {
      // OmniRoute: gemini-cli deprecated in favor of Antigravity (auto project via loadCodeAssist).
      // Soft structured error — account itself stays valid.
      return {
        ok: false,
        status: 422,
        message:
          mode === "gemini-cli"
            ? "No Cloud Code project bound yet. OmniRoute uses Antigravity for this (auto project). Fix: (1) Proxy → Antigravity → Sign in with Google, then re-open Gemini CLI, or (2) set Project ID on the Gemini CLI account, or (3) use provider Antigravity instead of Gemini CLI."
            : "Missing Google projectId for Antigravity. Reconnect OAuth so loadCodeAssist can assign a Cloud Code project.",
        code: "missing_project_id",
      };
    }
    const converted = converter.request(openaiBody, {
      upstreamModel: route.upstreamModel,
      projectId,
      // Stable per-conversation session → Cloud Code keeps the cached prefix warm.
      // (Old default hashed the WHOLE history, so the id changed every turn.)
      sessionId: convKey ? `lopster-${convKey.slice(0, 32)}` : undefined,
    });
    upstreamBody = converted.body || converted;
    toolNameMap = converted._toolNameMap || null;
    stream = true; // Cloud Code always SSE
    if (mode === "gemini-cli" && converted._mappedFrom && converted._upstreamModel) {
      onLog?.({
        level: "info",
        msg: `gemini-cli: model ${converted._mappedFrom} → ${converted._upstreamModel}`,
      });
    }
  } else if (mode === "claude-code" || route.wireFormat === "anthropic") {
    converter = getConverter("openai", "anthropic");
    if (!converter?.request) {
      return { ok: false, status: 500, message: "No converter openai→anthropic" };
    }
    const converted = converter.request(openaiBody, {
      upstreamModel: route.upstreamModel,
    });
    upstreamBody = converted;
    stream = Boolean(openaiBody.stream ?? true);
    if (upstreamBody && typeof upstreamBody === "object") {
      upstreamBody.stream = stream;
      // Prompt caching: without cache_control Anthropic re-reads the full context
      // every turn (slow + expensive at 300k+). Opt-out: LOPSTER_NO_PROMPT_CACHE=1.
      if (process.env.LOPSTER_NO_PROMPT_CACHE !== "1") {
        try {
          addAnthropicCacheBreakpoints(upstreamBody);
        } catch {
          /* */
        }
      }
    }
  } else if (mode === "kiro") {
    converter = getConverter("openai", "kiro");
    if (!converter?.request) {
      return { ok: false, status: 500, message: "No converter openai→kiro" };
    }
    const converted = converter.request(openaiBody, {
      upstreamModel: route.upstreamModel,
      profileArn: account?.providerMeta?.profileArn || account?.workspaceId,
      providerMeta: account?.providerMeta || {},
      account,
    });
    upstreamBody = converted;
    stream = true; // Kiro EventStream always streamed as SSE to client
  } else {
    converter = getConverter("openai", route.wireFormat) || getConverter("openai", "openai");
    if (!converter?.request) {
      return { ok: false, status: 500, message: `No converter openai→${route.wireFormat}` };
    }
    const converted = converter.request(openaiBody, {
      upstreamModel: route.upstreamModel,
      providerType: route.providerId,
    });
    upstreamBody = converted;
    if (
      (route.wireFormat === "gemini" || route.wireFormat === "antigravity") &&
      converted?.body
    ) {
      upstreamBody = converted.body;
      toolNameMap = converted._toolNameMap;
      stream = Boolean(converted.stream);
    } else if (converted && typeof converted === "object" && converted.stream != null) {
      stream = Boolean(openaiBody.stream ?? converted.stream);
    }
  }

  const baseUrl =
    mode === "codex"
      ? provider.codexBaseUrl || "https://chatgpt.com/backend-api/codex"
      : mode === "grok-cli"
        ? provider.cliProxyBaseUrl || "https://cli-chat-proxy.grok.com/v1"
        : mode === "antigravity" || mode === "gemini-cli"
          ? connection.baseUrl || provider.defaultBaseUrl
          : mode === "kiro"
            ? connection.baseUrl ||
              account?.baseUrl ||
              provider.defaultBaseUrl
            : // Custom / api-key providers: prefer per-account baseUrl, then connection, then provider default
              account?.baseUrl ||
              connection.baseUrl ||
              provider.defaultBaseUrl;

  const url = provider.buildUrl(baseUrl, {
    model: route.upstreamModel,
    stream,
    apiKey: connection.apiKey,
    authType: connection.authType,
    mode,
    apiBackend: mode === "grok-cli" ? connection.apiBackend : undefined,
    region: account?.providerMeta?.region,
    providerMeta: account?.providerMeta || {},
  });
  let headers = provider.buildHeaders(connection.apiKey, {
    authType: connection.authType,
    workspaceId: connection.workspaceId,
    mode,
    stream,
    accessToken: account?.accessToken || connection.apiKey,
  });

  // Claude Code OAuth: full CLI identity cloak (billing, metadata, stainless headers)
  if (mode === "claude-code" && typeof provider.prepareRequest === "function") {
    try {
      const prepared = provider.prepareRequest(upstreamBody, {
        id: account?.id || connection.id,
        email: account?.email,
        accessToken: account?.accessToken || connection.apiKey,
        providerMeta: account?.providerMeta || {},
      });
      if (prepared?.body) upstreamBody = prepared.body;
      if (prepared?.headers) headers = { ...headers, ...prepared.headers };
    } catch (e) {
      onLog?.({
        level: "warn",
        msg: `claude-code cloak: ${e.message || e}`,
      });
    }
  }

  // Kiro: strip unknown fields + inject profileArn
  if (mode === "kiro" && typeof provider.prepareRequest === "function") {
    try {
      const prepared = provider.prepareRequest(upstreamBody, {
        id: account?.id || connection.id,
        email: account?.email,
        accessToken: account?.accessToken || connection.apiKey,
        providerMeta: account?.providerMeta || {},
        workspaceId: account?.workspaceId,
      });
      if (prepared?.body) upstreamBody = prepared.body;
      if (prepared?.headers) headers = { ...headers, ...prepared.headers };
    } catch (e) {
      onLog?.({
        level: "warn",
        msg: `kiro prepare: ${e.message || e}`,
      });
    }
  }

  // Codex/serde_json 400s on lone surrogates / control junk in tool outputs
  // (error: input[N].output unexpected end of hex escape). Single-pass wire
  // serialization: sanitize + strip internal keys + stringify in ONE traversal
  // (old chain did three full deep clones of the whole body per attempt).
  const preserveReasoning =
    Boolean(provider.requiresReasoningContentReplay) ||
    ((route.providerId === "opencode" || route.providerId === "opencode-go") &&
      route.wireFormat === "openai");
  // DeepSeek rejects a thinking-mode tool loop when any replayed assistant turn
  // has no `reasoning_content` field at all. Older turns can be tool-call-only
  // (created before thinking was enabled, by a non-thinking model, or after a
  // compaction step). Inject a placeholder instead of losing the whole request.
  const deepseekReplay =
    Boolean(provider.requiresReasoningContentReplay) ||
    route.providerId === "deepseek" ||
    route.wireFormat === "deepseek";
  if (deepseekReplay && Array.isArray(upstreamBody?.messages)) {
    for (const message of upstreamBody.messages) {
      if (!message || message.role !== "assistant") continue;
      const calls = message.tool_calls || message.toolCalls;
      if (!Array.isArray(calls) || !calls.length) continue;
      const reasoning = message.reasoning_content;
      if (typeof reasoning !== "string" || !reasoning.trim()) {
        message.reasoning_content = " ";
      }
    }
  }
  // DeepSeek's `thinking` object is a real wire control (thinking mode toggle),
  // not an internal reasoning artifact: it must survive the sanitizer or the
  // composer's "off" stop would silently keep thinking enabled upstream.
  const preserveDeepSeekThinking =
    route.wireFormat === "deepseek" ||
    route.providerId === "deepseek" ||
    // Custom providers added as plain OpenAI-compatible can still point at
    // api.deepseek.com; keep the toggle for them too.
    /deepseek\.com/i.test(
      String(
        account?.baseUrl ||
          connection?.baseUrl ||
          provider?.defaultBaseUrl ||
          baseUrl ||
          ""
      )
    );
  const wirePreserveKeys = new Set();
  if (preserveReasoning) wirePreserveKeys.add("reasoning_content");
  if (preserveDeepSeekThinking) wirePreserveKeys.add("thinking");
  let requestBodyText;
  try {
    requestBodyText = wireJsonStringify(upstreamBody, {
      preserveKeys: wirePreserveKeys.size ? wirePreserveKeys : undefined,
    });
  } catch (e) {
    return {
      ok: false,
      status: 400,
      message: `Failed to serialize upstream body: ${e.message || e}`,
    };
  }

  let upstream;
  const connect = withConnectTimeout(signal, connectTimeoutMs);
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers,
      body: requestBodyText,
      signal: connect.signal,
    });
  } catch (e) {
    const timedOut = connect.didTimeout();
    connect.dispose();
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      timedOut,
      message: timedOut
        ? `Connect timeout after ${connectTimeoutMs}ms — rotating account`
        : `Upstream fetch failed: ${e.message}`,
    };
  }
  connect.dispose();

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => "");
    let message = errText.slice(0, 800) || `Upstream HTTP ${upstream.status}`;
    let code = null;
    try {
      const j = JSON.parse(errText);
      message = j.error?.message || j.message || message;
      code = j.error?.code || null;
    } catch {
      /* */
    }

    if (mode === "kiro") {
      return {
        ok: false,
        status: upstream.status,
        message: message || `Kiro upstream HTTP ${upstream.status}`,
        code,
        body: errText,
      };
    }

    // Gemini CLI: 404 model not found → one retry with safe fallback model
    if (
      mode === "gemini-cli" &&
      upstream.status === 404 &&
      /not found|requested entity/i.test(message)
    ) {
      try {
        const {
          DEFAULT_FALLBACK_MODEL,
          resolveUpstreamModelId,
        } = require("../oauth/geminiCliUsage.cjs");
        const used =
          (upstreamBody && typeof upstreamBody === "object" && upstreamBody.model) ||
          route.upstreamModel;
        const fb = resolveUpstreamModelId(used).model;
        const alt =
          fb !== used
            ? fb
            : used === DEFAULT_FALLBACK_MODEL
              ? "gemini-2.5-pro"
              : DEFAULT_FALLBACK_MODEL;
        if (alt && alt !== used && upstreamBody && typeof upstreamBody === "object") {
          onLog?.({
            level: "warn",
            msg: `gemini-cli: ${used} not found → retry ${alt}`,
          });
          const retryBody = { ...upstreamBody, model: alt };
          const retryConnect = withConnectTimeout(signal, connectTimeoutMs);
          let retry;
          try {
            retry = await fetch(url, {
              method: "POST",
              headers,
              body: wireJsonStringify(retryBody),
              signal: retryConnect.signal,
            });
          } catch (e) {
            const timedOut = retryConnect.didTimeout();
            retryConnect.dispose();
            return {
              ok: false,
              status: timedOut ? 504 : 502,
              timedOut,
              message: timedOut
                ? `Connect timeout after ${connectTimeoutMs}ms (gemini-cli retry)`
                : `Upstream fetch failed: ${e.message}`,
            };
          }
          retryConnect.dispose();
          if (retry.ok) {
            upstream = retry;
            upstreamBody = retryBody;
            // fall through to success path below
          } else {
            const t2 = await retry.text().catch(() => "");
            let m2 = t2.slice(0, 400);
            try {
              m2 = JSON.parse(t2).error?.message || m2;
            } catch {
              /* */
            }
            return {
              ok: false,
              status: retry.status,
              message: `Model "${used}" not available on Gemini CLI (only gemini-2.5-pro/flash/flash-lite, gemini-3.1-flash-lite). Retry ${alt} also failed: ${m2}. Tip: use Antigravity for Gemini 3.x / Claude, or select gemini-cli/gemini-2.5-flash.`,
              code: retry.status,
              body: t2,
            };
          }
        }
      } catch {
        /* use original error */
      }
    }

    if (!upstream.ok) {
      // Enrich 404 for gemini-cli
      if (
        mode === "gemini-cli" &&
        upstream.status === 404 &&
        /not found|requested entity/i.test(message)
      ) {
        message = `Model not available on Gemini CLI: "${route.upstreamModel}". Use gemini-cli/gemini-2.5-pro (or flash / flash-lite / 3.1-flash-lite). Gemini 3.x Pro / Claude → switch to Antigravity. Google AI Pro ≠ Code Assist model list.`;
      }
      return {
        ok: false,
        status: upstream.status,
        message,
        code,
        body: errText,
      };
    }
  }

  // Kiro returns AWS EventStream binary — convert to OpenAI SSE before piping
  if (mode === "kiro") {
    try {
      const { transformEventStreamToSseResponse } = require("../oauth/kiroEventstream.cjs");
      const sseUpstream = await transformEventStreamToSseResponse(
        upstream,
        openaiBody.model || route.upstreamModel
      );
      return {
        ok: true,
        kind: "stream",
        upstream: sseUpstream,
        converter,
        toolNameMap,
      };
    } catch (e) {
      return {
        ok: false,
        status: 502,
        message: `Kiro EventStream transform failed: ${e.message || e}`,
      };
    }
  }

  const contentType = upstream.headers.get("content-type") || "";
  if (
    stream ||
    contentType.includes("text/event-stream") ||
    mode === "codex" ||
    mode === "antigravity" ||
    mode === "gemini-cli" ||
    mode === "kiro"
  ) {
    return {
      ok: true,
      kind: "stream",
      upstream,
      converter,
      toolNameMap,
    };
  }

  const text = await upstream.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, status: 502, message: "Upstream returned non-JSON", body: text };
  }

  const openaiOut = converter.responseMessage
    ? converter.responseMessage(data, openaiBody.model, { toolNameMap })
    : data;
  if (openaiOut && typeof openaiOut === "object") {
    openaiOut.model = openaiBody.model;
  }
  return { ok: true, kind: "json", payload: openaiOut };
}
module.exports = { tryOneAccount };
