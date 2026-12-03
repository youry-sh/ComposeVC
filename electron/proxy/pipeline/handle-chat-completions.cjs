const { ensureToolCallIds, normalizeOpenAIRequest, sendOpenAIError, guard, resolveRoute, bareModelId, resolveModelForProvider, providerDefaultBare, transientPoolWaitMs, waitForRetry, sendJson, MAX_POOL_RECYCLES, cacheAffinity, accountRouter, accountToConnection, ensureFreshToken, workerPool, parseContextOverflow, isInvalidModelMessage, storeApi, poolRecycleLimit, canRecyclePool, isCapacityErrorMessage, poolRecycleDelayMs, sendSse, sendSseDone } = require("./00-requires.cjs");
const { DEFAULT_MAX_RETRY_CREDENTIALS, MAX_FAILOVER_ATTEMPTS, MIN_FAILOVER_ATTEMPTS, FAILOVER_CONNECT_TIMEOUT_MS, approxRequestChars, ACCOUNT_LEASE_TTL_MS, MAX_CLEAN_EMPTY_RETRIES, cachedTokensOf, CONTEXT_OVERFLOW_MARGIN_TOKENS, MIN_CLAMPED_OUTPUT_TOKENS, CAPACITY_RETRY_AFTER_SEC } = require("./context-overflow-margin-tokens.cjs");
const { ensureBoot, operationalErrorMessage, isCyberFlagMessage, cyberFlagError, publicFailureMessage, isQuotaErrorMessage } = require("./ensure-boot.cjs");
const { persistRouting, recordGrokFreeTokens } = require("./with-connect-timeout.cjs");
const { sendError } = require("./send-error.cjs");
const { tryOneAccount } = require("./try-one-account.cjs");
const { pipeStream } = require("./pipe-stream.cjs");


async function handleChatCompletions({ store, body, res, onLog, signal, userDataPath, apiKeyId }) {
  ensureBoot();

  let openaiBody;
  try {
    openaiBody = ensureToolCallIds(normalizeOpenAIRequest(body || {}));
  } catch (e) {
    sendOpenAIError(res, 400, e.message || "Invalid request");
    return;
  }

  // Lopster Guard — OFF by default (heavy injection scanner; only explicit
  // store.guard.enabled=true turns it on). LOPSTER_GUARD_DISABLED=1 forces off.
  const guardCfg = guard.normalizeGuardConfig(store?.guard);

  const route = resolveRoute(store, openaiBody.model);
  if (!route.ok) {
    sendOpenAIError(res, 400, route.error);
    onLog?.({ level: "error", msg: route.error, model: openaiBody.model });
    return;
  }

  // Preflight: rewrite dead/unknown model ids against provider catalog + live list
  // (Kiro rejects unknown ids with 400 "Invalid model" — never storm all accounts).
  try {
    let modelRows = [];
    // Prefer per-account cached allowlist (fast, no network) for Kiro
    if (route.providerId === "kiro" && store?.accounts?.length) {
      const acc =
        (route.pinnedAccountId &&
          store.accounts.find((a) => a.id === route.pinnedAccountId)) ||
        store.accounts.find(
          (a) =>
            a.providerId === "kiro" &&
            a.enabled !== false &&
            (a.accessToken || a.refreshToken)
        );
      const cached = acc?.providerMeta?.availableModels;
      if (Array.isArray(cached) && cached.length) {
        modelRows = cached.map((id) => ({ id, bareId: id, source: "cache" }));
      }
    }
    if (userDataPath) {
      const modelsApi = require("../models.cjs");
      // Avoid live catalog fetch on every chat request under parallel load (was serializing
      // 20 clients behind one models list). Prefer cache; live only when empty / forced.
      const needLive =
        (route.providerId === "kiro" && modelRows.length === 0) ||
        (route.providerId !== "kiro" && modelRows.length === 0);
      // Prefer ChatGPT OAuth account for openai model allowlist — platform catalog
      // includes chatgpt-4o-latest which Codex ChatGPT accounts reject with 400.
      let listAccountId = route.pinnedAccountId || undefined;
      if (!listAccountId && route.providerId === "openai" && store?.accounts?.length) {
        const oauthAcc = store.accounts.find(
          (a) =>
            a.providerId === "openai" &&
            a.enabled !== false &&
            a.authType === "oauth" &&
            (a.accessToken || a.refreshToken)
        );
        if (oauthAcc) listAccountId = oauthAcc.id;
      }
      // Model catalog cache (stale-while-revalidate). Previously every chat request
      // for a non-kiro provider did a LIVE catalog fetch before forwarding (needLive
      // was always true because modelRows starts empty) — seconds of latency before
      // the first token. Now: live fetch only once per provider/account, then serve
      // from memory and refresh in the background every 10 minutes.
      const CATALOG_TTL_MS = 10 * 60 * 1000;
      const catalogCache =
        global.__cvcChatCatalogCache || (global.__cvcChatCatalogCache = new Map());
      const cacheKey = `${route.providerId}|${listAccountId || ""}`;
      const hit = catalogCache.get(cacheKey);
      const listOpts = {
        providerId: route.providerId,
        chatOnly: true,
        accountId: listAccountId,
      };
      if (hit && hit.models.length) {
        modelRows = hit.models;
        if (Date.now() - hit.at > CATALOG_TTL_MS && !hit.refreshing) {
          hit.refreshing = true;
          modelsApi
            .listModelsFor(userDataPath, { ...listOpts, refreshLive: true })
            .then((r) => {
              if (r?.models?.length) catalogCache.set(cacheKey, { models: r.models, at: Date.now() });
            })
            .catch(() => {})
            .finally(() => {
              hit.refreshing = false;
            });
        }
      } else {
        const t0 = Date.now();
        const listed = await modelsApi.listModelsFor(userDataPath, { ...listOpts, refreshLive: needLive });
        if (listed.models?.length) {
          modelRows = listed.models;
          catalogCache.set(cacheKey, { models: listed.models, at: Date.now() });
        }
        const ms = Date.now() - t0;
        if (ms > 300) {
          onLog?.({ level: "info", msg: `model catalog warm-up for ${route.providerId}: ${ms}ms (cached for next requests)` });
        }
      }
    } else if (route.providerId === "kiro" && !modelRows.length) {
      try {
        const { catalogFor } = require("../oauth/kiroUsage.cjs");
        modelRows = catalogFor();
      } catch {
        /* */
      }
    }
    // Always apply Codex blocklist when openai oauth accounts exist (even if modelRows empty)
    if (route.providerId === "openai" && store?.accounts?.length) {
      try {
        const { OPENAI_CODEX_BLOCKED_IDS, OPENAI_CODEX_FALLBACK_MODELS, isOpenAICodexAccount } =
          require("../models.cjs");
        const hasCodexOauth = store.accounts.some(
          (a) => a.enabled !== false && isOpenAICodexAccount(a)
        );
        if (hasCodexOauth) {
          if (!modelRows.length) {
            modelRows = OPENAI_CODEX_FALLBACK_MODELS.map((m) => ({
              ...m,
              bareId: m.id,
              source: "catalog",
            }));
          }
          const bare = bareModelId(route.upstreamModel);
          if (bare && OPENAI_CODEX_BLOCKED_IDS.has(String(bare).toLowerCase())) {
            // Force allowlist path so chatgpt-4o-latest never hits Codex
            if (!modelRows.some((m) => String(m.id || m.bareId).toLowerCase() === bare.toLowerCase())) {
              /* already blocked from list */
            }
          }
        }
      } catch {
        /* */
      }
    }
    if (modelRows.length) {
      const resolved = resolveModelForProvider(
        route.providerId,
        route.upstreamModel,
        modelRows
      );
      if (resolved.substituted && resolved.bare) {
        onLog?.({
          level: "warn",
          msg: `model preflight: "${route.upstreamModel}" → "${resolved.bare}" (${resolved.reason})${
            resolved.available?.length
              ? `; available sample: ${resolved.available.slice(0, 8).join(", ")}`
              : ""
          }`,
          model: openaiBody.model,
        });
        route.upstreamModel = resolved.bare;
      } else if (resolved.ok && resolved.bare) {
        route.upstreamModel = resolved.bare;
      }
    } else if (route.providerId === "kiro") {
      // No list at all — still strip tags / 1m and use safest static default
      const def = providerDefaultBare("kiro", []);
      const bare = bareModelId(route.upstreamModel);
      if (def && bare && bare !== def) {
        // Keep bare if it looks like a known safe id; else force default
        const safe = /^(claude-haiku-4\.5|claude-sonnet-4\.5)$/i.test(bare);
        if (!safe) {
          onLog?.({
            level: "warn",
            msg: `model preflight: no allowlist; coercing "${route.upstreamModel}" → "${def}"`,
          });
          route.upstreamModel = def;
        } else {
          route.upstreamModel = bare;
        }
      } else if (bare) {
        route.upstreamModel = bare;
      }
    }
  } catch (e) {
    onLog?.({
      level: "warn",
      msg: `model preflight skipped: ${e.message || e}`,
    });
  }

  const candidates = (route.candidates || []).filter(
    (c) => c.account && (c.account.accessToken || c.account.apiKey)
  );
  if (!candidates.length) {
    sendOpenAIError(res, 400, "No usable accounts for this model");
    return;
  }

  // Prefer currently available first (list already sorted). Skip still-blocked keys
  // unless every key is blocked (then try soonest-unblock order as soft fallback).
  const available = candidates.filter((c) => c.available);
  const blocked = candidates.filter((c) => !c.available);

  // If ALL accounts are blocked, don't burn attempts trying blocked ones.
  // Find the soonest-unblock time and return 429 with Retry-After.
  if (!available.length && blocked.length) {
    const soonest = blocked.reduce(
      (min, c) => {
        const t = c.state?.blockedUntil || 0;
        return t && (!min.t || t < min.t) ? { t, cand: c } : min;
      },
      { t: 0, cand: null }
    );
    const retryAfterSec = soonest.t
      ? Math.max(1, Math.ceil((soonest.t - Date.now()) / 1000))
      : 60;
    const label = soonest.cand?.account?.email || soonest.cand?.account?.name || "?";
    const transientWaitMs = transientPoolWaitMs(blocked);
    if (transientWaitMs != null) {
      onLog?.({
        level: "warn",
        msg: `All ${blocked.length} accounts in transient cooldown. Proxy retry: ${label} in ${Math.ceil(transientWaitMs / 1000)}s`,
      });
      const retryReady = await waitForRetry(transientWaitMs, signal);
      if (!retryReady) return;
    } else {
      onLog?.({
        level: "warn",
        msg: `All ${blocked.length} accounts blocked. Soonest unblock: ${label} in ${retryAfterSec}s`,
      });
      sendJson(res, 429, {
        error: {
          message: `All accounts are rate-limited or quota-exhausted. Soonest available in ${retryAfterSec}s (${label}).`,
          type: "rate_limit_exceeded",
          param: null,
          code: "all_accounts_blocked",
        },
      }, { "Retry-After": String(retryAfterSec) });
      return;
    }
  }

  const ordered = available.length ? available : [...blocked].sort(
    (a, b) => (a.state?.blockedUntil || 0) - (b.state?.blockedUntil || 0)
  );

  const provider = route.provider;
  const maxRetryCredentials = Number(provider.maxRetryCredentials) > 0
    ? Number(provider.maxRetryCredentials)
    : Number(provider.maxFailoverAttempts) > 0
      ? Number(provider.maxFailoverAttempts)
      : DEFAULT_MAX_RETRY_CREDENTIALS;
  // Do NOT cap by ordered.length alone — with 1–2 accounts that stopped
  // multi-round recycle after the first empty-stream/502/401 pass.
  // Budget = unique-pool * recycle rounds, floored at MIN_FAILOVER_ATTEMPTS.
  const poolSize = Math.max(1, ordered.length);
  const maxAttempts = Math.max(
    1,
    Math.min(
      MAX_FAILOVER_ATTEMPTS,
      Math.max(
        MIN_FAILOVER_ATTEMPTS,
        Math.min(maxRetryCredentials, poolSize * (MAX_POOL_RECYCLES + 1))
      )
    )
  );
  const failoverAny = Boolean(provider.failoverOnAnyError);
  const baseConnectTimeoutMs = Math.max(
    2000,
    Math.min(
      60_000,
      Number(provider.failoverConnectTimeoutMs) > 0
        ? Number(provider.failoverConnectTimeoutMs)
        : FAILOVER_CONNECT_TIMEOUT_MS
    )
  );
  // Huge chats: a cold 500k-token prefill legitimately needs minutes before the
  // first byte. A fixed 60s cut killed the attempt and failed over to a COLD
  // account (full re-prefill again) — the main "slow after 300k" spiral.
  const requestChars = approxRequestChars(openaiBody);
  const connectTimeoutMs = cacheAffinity.scaledTimeoutMs(baseConnectTimeoutMs, requestChars, {
    perKTokensMs: 400,
    maxMs: 300_000,
  });
  const streamIdleTimeoutMs = cacheAffinity.scaledTimeoutMs(
    Number(provider.streamIdleTimeoutMs) > 0 ? Number(provider.streamIdleTimeoutMs) : 90_000,
    requestChars,
    { perKTokensMs: 400, maxMs: 300_000 }
  );
  // Stable conversation key → keep this chat on the account whose prompt cache is warm.
  const convKey = cacheAffinity.conversationKey(openaiBody);
  const affinityProviderId = provider?.id || route.providerId;
  const affinityAccountId = cacheAffinity.getAffinity(affinityProviderId, convKey);
  if (requestChars > 400_000) {
    onLog?.({
      level: "info",
      msg: `big context ~${Math.round(requestChars / 4000)}k tok: connect=${Math.round(connectTimeoutMs / 1000)}s idle=${Math.round(streamIdleTimeoutMs / 1000)}s${affinityAccountId ? " (warm-cache account pinned)" : ""}`,
      model: openaiBody.model,
    });
  }

  const errors = [];
  let lastFail = null;
  let lastMode = "platform";
  let cleanEmptyRetries = 0;
  const triedIds = new Set();
  let poolRecycles = 0;
  const forceRefreshIds = new Set();

  // Pick next untried available candidate.
  // BOTH API keys and OAuth: least in-flight first so 20+ parallel clients spread
  // across the pool. Sticky lastSuccess only breaks ties among equally free keys
  // (router already orders free keys before saturated ones).
  function isApiKeyCand(c) {
    const a = c?.account;
    if (!a) return false;
    const authType = a.authType || (a.accessToken && !a.apiKey ? "oauth" : "apikey");
    return authType === "apikey" && Boolean(a.apiKey) && !(a.accessToken && !a.apiKey);
  }

  const maxInFlightDefault =
    Number(provider.maxInFlightPerAccount) > 0
      ? Number(provider.maxInFlightPerAccount)
      : accountRouter.DEFAULT_MAX_IN_FLIGHT_PER_ACCOUNT || 6;

  function pickNext({ allowSaturated = false, allowBlocked = false } = {}) {
    // Warm prompt cache wins: the account that served this conversation last
    // only needs to prefill the new delta (seconds) instead of 500k tokens (minutes).
    if (affinityAccountId && !triedIds.has(affinityAccountId)) {
      const warm = ordered.find((c) => c.account?.id === affinityAccountId);
      if (warm) {
        const live = accountRouter.getStatus(affinityAccountId);
        if (allowBlocked || !live || live.available !== false) return warm;
      }
    }
    let best = null;
    let bestScore = null;
    // Prefer free keys, then free oauth, then (if allowSaturated) busy accounts.
    for (const preferKeys of [true, false]) {
      for (const c of ordered) {
        if (preferKeys !== isApiKeyCand(c)) continue;
        const id = c.account?.id;
        if (!id || triedIds.has(id)) continue;
        const live = accountRouter.getStatus(id);
        if (!allowBlocked && live && live.available === false) continue;
        const inFlight = live?.inFlightCount || 0;
        const maxInf =
          accountRouter.maxInFlightFor?.(c.account) || maxInFlightDefault;
        if (!allowSaturated && inFlight >= maxInf) continue;
        // Score: inFlight primary, then sticky lastSuccess (higher = better, so invert),
        // then lastUsed (older better for spread).
        const lastSuccess = live?.lastSuccessAt || 0;
        const lastUsed = live?.lastUsedAt || 0;
        const score = inFlight * 1e16 - lastSuccess * 1e3 + lastUsed;
        if (bestScore == null || score < bestScore) {
          best = c;
          bestScore = score;
        }
      }
      if (best) return best;
    }
    // Last resort: any remaining candidate including saturated
    if (!allowSaturated) return pickNext({ allowSaturated: true, allowBlocked });
    return best;
  }

  // Prepare a candidate: token refresh + connection build + mode detection
  async function prepareCand(cand, { forceLease = false, forceBlocked = false } = {}) {
    let account = cand.account;
    if (!account || !(account.accessToken || account.apiKey)) return null;
    let connection = accountToConnection(account, provider);
    const maxInf = accountRouter.maxInFlightFor?.(account) || maxInFlightDefault;
    // Reserve before upstream work. Soft lease allows limited parallel on same key;
    // when saturated, lease fails so pickNext can spread to another account.
    const lease = accountRouter.leaseAccount(connection.id, ACCOUNT_LEASE_TTL_MS, {
      maxInFlight: maxInf,
      force: forceLease,
      forceBlocked,
    });
    // Only mark tried when we actually took a lease — otherwise another request
    // may still use this free key. On forceLease failure, mark tried to avoid loop.
    if (!lease) {
      if (forceLease) triedIds.add(connection.id);
      return null;
    }
    triedIds.add(connection.id);
    // Round-robin cursor is OAuth load-spread only — do not advance for API keys
    // (sticky key must stay first for subsequent client requests).
    const isApiKey =
      connection.authType === "apikey" ||
      (account?.authType === "apikey" && account?.apiKey) ||
      (Boolean(account?.apiKey) && !account?.accessToken);
    if (!isApiKey) {
      accountRouter.advanceSelection(provider.id, route.upstreamModel);
    }

    const isOauth =
      connection.authType === "oauth" ||
      account?.authType === "oauth" ||
      (Boolean(account?.accessToken) && !account?.apiKey);

    if (isOauth && userDataPath && account?.id) {
      try {
        const force = forceRefreshIds.has(account.id);
        account = await ensureFreshToken(userDataPath, { ...account }, { force });
        connection = accountToConnection(account, provider);
        if (force) forceRefreshIds.delete(account.id);
      } catch (e) {
        onLog?.({ level: "error", msg: `token refresh: ${e.message}` });
      }
    }

    let mode = "platform";
    if (isOauth && provider.id === "openai") mode = "codex";
    else if (isOauth && provider.id === "grok") mode = "grok-cli";
    else if (isOauth && (provider.id === "antigravity" || provider.wireFormat === "antigravity")) {
      mode = "antigravity";
    } else if (isOauth && (provider.id === "gemini-cli" || provider.wireFormat === "gemini-cli")) {
      mode = "gemini-cli";
    } else if (
      isOauth &&
      (provider.id === "claude-code" || provider.modelTag === "claude-code" || provider.id === "claude")
    ) {
      mode = "claude-code";
    } else if (
      isOauth &&
      (provider.id === "kiro" || provider.wireFormat === "kiro" || provider.modelTag === "kiro")
    ) {
      mode = "kiro";
    } else if (isOauth) {
      mode = provider.wireFormat || "openai";
    }

    return { account, connection, mode, label: account?.email || account?.name || connection.id };
  }

  // Mark a failed attempt and record error. Always classifies so unknown errors
  // still get a kind + cooldown and the failover loop can try the next account.
  function handleFail(candId, attempt, label, mode, account) {
    let markBody = attempt.body || attempt.message;
    let markStatus = attempt.status || 0;

    // Grok free tier: 429 payload carries the only real daily numbers
    // ("tokens (actual/limit): 1021918/1000000", rolling 24h window).
    if (account?.providerId === "grok") {
      try {
        const grokFreeTracker = require("../oauth/grokFreeTracker.cjs");
        const applied = grokFreeTracker.recordExhausted(account, markBody);
        if (applied) {
          onLog?.({
            level: "warn",
            msg: `⏳ ${label}: free daily limit ${applied.parsed.used}/${applied.parsed.limit} tokens (rolling 24h)`,
            account: label,
          });
        }
      } catch {
        /* */
      }
    }
    let classifyKind;
    let classifyRetryable = true;
    if (attempt.timedOut) {
      markStatus = 504;
      markBody = attempt.message || "connect timeout";
      // Soft cooldown for new picks; also drops one lease ref
      accountRouter.markTransientError(candId, {
        message: attempt.message || "connect timeout",
        cooldownMs: 2_000,
      });
      classifyKind = "timeout";
      classifyRetryable = true;
      persistRouting(userDataPath, candId);
    } else {
      // Missing status → still classify from message (network/quota/auth text)
      if (!markStatus && markBody) markStatus = 0;
      const marked = accountRouter.markFromUpstreamError(candId, markStatus, markBody);
      classifyKind = marked?.classify?.kind || "other";
      classifyRetryable = marked?.classify?.retryable !== false;
      // markLimited already drops one lease for retryable kinds.
      // Only release when classify left the lease still held (none / non-retryable).
      if (classifyKind === "none" || classifyRetryable === false) {
        accountRouter.releaseAccount(candId);
      }
      persistRouting(userDataPath, candId);
    }

    const attemptMessage = (attempt.message || "").split("\n")[0];
    errors.push({
      account: label,
      status: attempt.timedOut ? 504 : attempt.status || markStatus,
      kind: attempt.timedOut ? "timeout" : classifyKind,
      retryable: classifyRetryable,
      message: attemptMessage,
    });
    lastFail = attempt;
    lastMode = mode;

    onLog?.({
      level: "error",
      msg: `✗ ${label}: ${attempt.timedOut ? "timeout" : classifyKind} HTTP ${
        attempt.timedOut ? 504 : attempt.status || markStatus || "?"
      } — ${operationalErrorMessage(attemptMessage).slice(0, 120)}`,
      status: attempt.timedOut ? 504 : attempt.status || markStatus,
    });
  }

  // Sequential failover per client request (one upstream account at a time for THIS
  // request). Many client requests run fully concurrent; routing spreads them via
  // least-in-flight + soft per-account lease cap.
  for (let i = 0; i < maxAttempts; i++) {
    // Prefer free accounts; after half the budget, allow saturated keys (force lease).
    const allowSaturated = i >= Math.max(1, Math.floor(maxAttempts / 2));
    const allowBlocked = poolRecycles > 0;
    const cand = pickNext({ allowSaturated, allowBlocked });
    if (!cand) break;

    let prepared;
    const isWarm = Boolean(affinityAccountId) && cand.account?.id === affinityAccountId;
    try {
      prepared = await prepareCand(cand, {
        // Warm-cache account: take the slot even if busy — a cold account costs far more.
        forceLease: allowSaturated || isWarm,
        forceBlocked: allowBlocked,
      });
    } catch (e) {
      if (isWarm) triedIds.add(affinityAccountId);
      onLog?.({ level: "error", msg: `prepare account: ${e.message || e}` });
      continue;
    }
    if (!prepared) {
      if (isWarm) triedIds.add(affinityAccountId);
      // Lease lost race (another parallel client took the slot) — try next key.
      continue;
    }

    const wasAvailable = accountRouter.getStatus(prepared.connection.id)?.available !== false;
    onLog?.({
      level: "info",
      msg: `→ ${provider.id}/${prepared.mode} ${route.upstreamModel} [${i + 1}/${maxAttempts}] ${prepared.label}${wasAvailable ? "" : " (blocked fallback)"}`,
      model: openaiBody.model,
      stream: Boolean(openaiBody.stream),
      account: prepared.label,
    });

    let attempt;
    try {
      attempt = await tryOneAccount({
        openaiBody,
        route,
        provider,
        account: prepared.account,
        connection: prepared.connection,
        mode: prepared.mode,
        signal,
        onLog,
        userDataPath,
        connectTimeoutMs,
        convKey,
      });
    } catch (e) {
      attempt = {
        ok: false,
        status: 502,
        message: `Upstream attempt failed: ${e.message || e}`,
      };
    }

    if (attempt.ok) {
      accountRouter.markSuccess(prepared.connection.id);
      persistRouting(userDataPath, prepared.connection.id);
      cacheAffinity.setAffinity(affinityProviderId, convKey, prepared.connection.id);

      if (attempt.kind === "stream") {
        const streamResult = await pipeStream({
          upstream: attempt.upstream,
          res,
          converter: attempt.converter,
          provider,
          model: route.upstreamModel,
          clientModel: openaiBody.model,
          toolNameMap: attempt.toolNameMap,
          onLog,
          openaiBody,
          guardCfg,
          guardMeta: {
            providerId: provider?.id || route.providerId,
            account: prepared.label,
          },
          idleTimeoutMs: streamIdleTimeoutMs,
        });
        const streamUsage = streamResult?.usage || null;

        // Stream died before any content reached the client — nothing was written
        // to the socket yet, so this account can be failed over like a normal error.
        if (streamResult && streamResult.delivered === false) {
          const outcome = streamResult.outcome || {};
          const isCleanEmpty = outcome.kind === "clean_empty";
          if (isCleanEmpty) cleanEmptyRetries += 1;
          // markSuccess (above) already dropped this request's lease ref; handleFail
          // drops one too. Re-take it so the in-flight counter stays balanced and we
          // do not free a slot that belongs to another concurrent request.
          accountRouter.leaseAccount(prepared.connection.id, ACCOUNT_LEASE_TTL_MS, {
            force: true,
          });
          handleFail(
            prepared.connection.id,
            {
              ok: false,
              status: outcome.kind === "idle_timeout" ? 504 : 502,
              timedOut: outcome.kind === "idle_timeout",
              message: outcome.message || "Upstream stream produced no data",
            },
            prepared.label,
            prepared.mode,
            prepared.account
          );
          // OpenAI cyber gate: content-based rejection, identical on every key.
          // Stop now and surface the flag in the chat — retrying the same
          // conversation on other accounts is guaranteed to fail the same way.
          // (Lease was re-taken above to balance handleFail's drop, so release it.)
          if (isCyberFlagMessage(outcome.message)) {
            accountRouter.releaseAccount(prepared.connection.id);
            const cy = cyberFlagError(outcome.message, 502);
            onLog?.({
              level: "error",
              msg: `🛡️ cyber-flag: ${prepared.label} — upstream protection refused the request content (${errors.length} attempt(s))`,
              model: openaiBody.model,
            });
            sendJson(res, cy.status, cy.error);
            return;
          }
          if (isCleanEmpty && cleanEmptyRetries >= MAX_CLEAN_EMPTY_RETRIES) {
            onLog?.({
              level: "warn",
              msg: `↻ empty completed stream retry limit reached (${cleanEmptyRetries}/${MAX_CLEAN_EMPTY_RETRIES})`,
              model: openaiBody.model,
            });
            break;
          }
          if (triedIds.size >= ordered.length) {
            const canRecycle = i + 1 < maxAttempts && poolRecycles < MAX_POOL_RECYCLES;
            if (!canRecycle) break;
            poolRecycles += 1;
            triedIds.clear();
            const backoffMs = Math.min(
              POOL_RECYCLE_MAX_MS,
              POOL_RECYCLE_BASE_MS * poolRecycles
            );
            onLog?.({
              level: "warn",
              msg: `↻ pool exhausted after empty stream (${errors.length} fails) → recycle #${poolRecycles}/${MAX_POOL_RECYCLES} after ${backoffMs}ms`,
              model: openaiBody.model,
            });
            await new Promise((r) => setTimeout(r, backoffMs));
          }
          if (i + 1 < maxAttempts) {
            onLog?.({
              level: "info",
              msg: isCleanEmpty
                ? `↻ empty completed stream → retry (${cleanEmptyRetries}/${MAX_CLEAN_EMPTY_RETRIES})`
                : `↻ empty stream → retry on next account (${i + 2}/${maxAttempts})`,
              model: openaiBody.model,
            });
          }
          continue;
        }
        try {
          const usageStats = require("../usageStats.cjs");
          usageStats.record({
            apiKeyId,
            model: openaiBody.model,
            providerId: provider?.id || route.providerId,
            usage: streamUsage,
            stream: true,
          });
        } catch {
          /* */
        }
        let tok = null;
        try {
          const { normalizeUsage } = require("../usageStats.cjs");
          const n = normalizeUsage(streamUsage);
          if (n.totalTokens > 0n) tok = n.totalTokens.toString();
          recordGrokFreeTokens(prepared.account, n.totalTokens);
        } catch {
          tok =
            streamUsage?.total_tokens ??
            streamUsage?.totalTokens ??
            ((streamUsage?.prompt_tokens || 0) + (streamUsage?.completion_tokens || 0) || null);
        }
        onLog?.({
          level: "info",
          msg: `← ok via ${prepared.label} (stream done)${tok != null ? ` tokens=${tok}` : ""}${
            cachedTokensOf(streamUsage) != null ? ` cached=${cachedTokensOf(streamUsage)}` : ""
          }`,
          model: openaiBody.model,
          providerId: provider?.id || route.providerId,
          usage: streamUsage || null,
          stream: true,
        });
        return;
      }

      // Non-stream: scan full JSON response before client sees it.
      // CPU-bound guard scan runs in a worker thread so the main process
      // Event Loop stays free while we wait on upstream.
      let responsePayload = attempt.payload;
      if (guardCfg.enabled) {
        const decision = await Promise.resolve(
          workerPool.exec("guardScanOpenAIResponse", {
            payload: attempt.payload,
            openaiBody,
            config: guardCfg,
          })
        ).catch(() => guard.scanOpenAIResponse(attempt.payload, openaiBody, guardCfg));
        guard.activity.record({
          ...decision,
          model: openaiBody.model,
          providerId: provider?.id || route.providerId,
          account: prepared.label,
          stream: false,
        });
        if (decision.action === "block") {
          onLog?.({
            level: "error",
            msg: `🛡 Guard BLOCKED non-stream response via ${prepared.label}: ${(decision.findings || [])
              .map((f) => f.ruleId)
              .slice(0, 6)
              .join(", ")}`,
            model: openaiBody.model,
            guard: decision,
          });
          sendJson(res, 403, guard.blockErrorPayload(decision, { model: openaiBody.model }));
          return;
        }
        if (decision.action === "scrub") {
          if (decision.payload) responsePayload = decision.payload;
          onLog?.({
            level: "warn",
            msg: `🛡 Guard SCRUBBED non-stream via ${prepared.label}: ${(decision.findings || [])
              .map((f) => f.ruleId)
              .slice(0, 6)
              .join(", ")}${decision.changed ? " (fragments cut)" : ""}`,
            model: openaiBody.model,
            guard: decision,
          });
        } else if (decision.action === "alert" && decision.findings?.length) {
          onLog?.({
            level: "warn",
            msg: `🛡 Guard ALERT non-stream: ${(decision.findings || [])
              .map((f) => f.ruleId)
              .slice(0, 6)
              .join(", ")}`,
            model: openaiBody.model,
            guard: decision,
          });
        }
      }

      sendJson(res, 200, responsePayload);
      try {
        const usageStats = require("../usageStats.cjs");
        usageStats.record({
          apiKeyId,
          model: openaiBody.model,
          providerId: provider?.id || route.providerId,
          usage: attempt.payload?.usage || null,
          stream: false,
        });
        recordGrokFreeTokens(
          prepared.account,
          usageStats.normalizeUsage(attempt.payload?.usage || null).totalTokens
        );
      } catch {
        /* */
      }
      onLog?.({
        level: "info",
        msg: `← ok via ${prepared.label}${attempt.payload?.usage ? ` tokens=${attempt.payload.usage.total_tokens || "?"}` : ""}`,
        model: openaiBody.model,
        providerId: provider?.id || route.providerId,
        usage: attempt.payload?.usage || null,
        stream: false,
      });
      return;
    }

    handleFail(prepared.connection.id, attempt, prepared.label, prepared.mode, prepared.account);

    const lastErr = errors[errors.length - 1];

    // OpenAI cyber gate: the conversation content is flagged identically on every
    // account — failover cannot repair it. Surface the flag in the chat right now
    // instead of burning the whole attempt budget on the same 502.
    if (isCyberFlagMessage(attempt.message || lastErr?.message)) {
      const cy = cyberFlagError(attempt.message || lastErr.message, attempt.status || 502);
      onLog?.({
        level: "error",
        msg: `🛡️ cyber-flag: ${prepared.label} — upstream protection refused the request content (${errors.length} attempt(s))`,
        model: openaiBody.model,
      });
      sendJson(res, cy.status, cy.error);
      return;
    }

    // Context window overflow is request-global: every key shares the window.
    // When the prompt alone fits, shrink max_tokens to the room left and retry
    // once on the same account; otherwise hand the 400 straight back (no
    // failover storm) so the agent compacts its history.
    if (lastErr?.kind === "context_overflow") {
      const overflow = parseContextOverflow(`${attempt.message || ""}\n${String(attempt.body || "")}`);
      const room = overflow ? overflow.limit - overflow.prompt - CONTEXT_OVERFLOW_MARGIN_TOKENS : 0;
      const asked = Number(openaiBody.max_completion_tokens ?? openaiBody.max_tokens) || overflow?.completion || 0;
      if (!route._contextClamped && room >= MIN_CLAMPED_OUTPUT_TOKENS && (!asked || room < asked)) {
        route._contextClamped = true;
        if (openaiBody.max_completion_tokens != null) openaiBody.max_completion_tokens = room;
        else openaiBody.max_tokens = room;
        onLog?.({
          level: "warn",
          msg: `context overflow: prompt ${overflow.prompt}/${overflow.limit} tokens → max_tokens ${asked || "?"} → ${room}, retrying same account`,
          model: openaiBody.model,
        });
        triedIds.delete(prepared.connection.id);
        continue;
      }
      onLog?.({
        level: "error",
        msg: `context overflow stop: ${(attempt.message || lastErr.message || "").slice(0, 200)} — history must be compacted`,
        model: openaiBody.model,
      });
    }

    // Invalid model id is request-global: do not walk every account with the same dead id.
    // One recovery attempt: refresh allowlist + substitute, then stop on second invalid_model.
    if (
      lastErr?.kind === "invalid_model" ||
      (lastErr?.retryable === false && isInvalidModelMessage(attempt.message || lastErr?.message))
    ) {
      if (!route._invalidModelRecovered && userDataPath) {
        route._invalidModelRecovered = true;
        try {
          // Drop stale per-account cache so live list is authoritative
          if (route.providerId === "kiro" && prepared.account?.id) {
            try {
              const st = await storeApi.load(userDataPath);
              const ix = (st.accounts || []).findIndex((a) => a.id === prepared.account.id);
              if (ix >= 0 && st.accounts[ix].providerMeta) {
                delete st.accounts[ix].providerMeta.availableModels;
                delete st.accounts[ix].providerMeta.availableModelsAt;
                st.accounts[ix].providerMeta.availableModelsSource = "invalidated";
                await storeApi.save(userDataPath, st);
              }
            } catch {
              /* */
            }
          }
          const modelsApi = require("../models.cjs");
          const listed = await modelsApi.listModelsFor(userDataPath, {
            providerId: route.providerId,
            chatOnly: true,
            refreshLive: true,
            accountId: prepared.account?.id,
          });
          const rows = listed.models || [];
          // Force a *different* model than the one Kiro just rejected
          const forced = resolveModelForProvider(
            route.providerId,
            "__never_match_invalid__",
            rows
          );
          let candidate = forced.bare || providerDefaultBare(route.providerId, rows);
          if (candidate && candidate === route.upstreamModel) {
            // Pick any other id from the list
            const others = rows
              .map((m) => bareModelId(m.bareId || m.id))
              .filter((id) => id && id !== route.upstreamModel);
            candidate = others[0] || null;
          }
          if (candidate && candidate !== route.upstreamModel) {
            onLog?.({
              level: "warn",
              msg: `invalid model recovery: "${route.upstreamModel}" → "${candidate}" (one retry, no multi-account storm)`,
              model: openaiBody.model,
            });
            route.upstreamModel = candidate;
            triedIds.delete(prepared.connection.id);
            continue;
          }
        } catch (e) {
          onLog?.({ level: "warn", msg: `invalid model recovery failed: ${e.message || e}` });
        }
      }
      const msg =
        attempt.message ||
        lastErr.message ||
        `Invalid model "${route.upstreamModel}" for provider ${route.providerId}`;
      onLog?.({
        level: "error",
        msg: `invalid_model stop: ${msg} (accounts tried this request: ${errors.length})`,
        model: openaiBody.model,
      });
      sendJson(res, 400, {
        error: {
          message: `${msg}. Model id is not available on this provider/account — pick a model from the live list (Proxy → provider → Models refresh). Do not retry the same id.`,
          type: "apierror",
          param: "model",
          code: "invalid_model",
          accounts_tried: errors,
        },
      });
      return;
    }

    // Fail over only account-scoped / transient errors (quota, 429, auth, network,
    // 5xx, generic request, policy, banned, other, timeout). Explicit non-retryable
    // request_format errors stop here: retrying the same malformed body on every key
    // cannot repair it and can make a single 400 destroy the whole chat turn.
    // provider.failoverOnAnyError still forces account-scoped errors, but never a
    // request-global error (invalid model, unsupported wire content, etc.).
    // Note: 402 / "balance exhausted" is classified as quota in limitDetect.
    const continueFailover =
      // failoverOnAnyError must not override a request-global incompatibility.
      Boolean(lastErr) &&
      lastErr.retryable !== false &&
      (failoverAny ||
        lastErr.kind === "timeout" ||
        lastErr.kind === "rate_limit" ||
        lastErr.kind === "quota" ||
        lastErr.kind === "auth" ||
        lastErr.kind === "network" ||
        lastErr.kind === "server" ||
        lastErr.kind === "request" ||
        lastErr.kind === "policy" ||
        lastErr.kind === "banned" ||
        lastErr.kind === "other" ||
        lastErr.kind === "error");
    if (lastErr && !continueFailover) {
      if (lastFail) {
        sendError(res, lastFail, lastMode);
        return;
      }
    }

    // Auth/401: next pass for this id must force OAuth refresh even if expiresAt
    // still looks valid (revoked access token is the common case).
    if (
      lastErr?.kind === "auth" ||
      lastErr?.status === 401 ||
      /revoked|unauthori[sz]ed|invalid.?token|token expired/i.test(
        String(lastErr?.message || attempt?.message || "")
      )
    ) {
      const authId = prepared?.connection?.id || prepared?.account?.id;
      if (authId) forceRefreshIds.add(authId);
    }

    if (triedIds.size >= ordered.length) {
      // A generic upstream 5xx is retryable inside this same client request. Use
      // fewer rounds than normal failover and wait through the router's short
      // cooldown, so one transient 500 does not escape and a real outage cannot
      // recreate the old unbounded retry storm.
      const recycleLimit = poolRecycleLimit(lastErr?.kind);
      const canRecycle = canRecyclePool({
        kind: lastErr?.kind,
        continueFailover,
        nextAttempt: i + 1,
        maxAttempts,
        poolRecycles,
        poolSize: ordered.length,
        capacity: isCapacityErrorMessage(lastErr?.message),
      });
      if (!canRecycle) break;
      poolRecycles += 1;
      triedIds.clear();
      const blockedUntilValues = ordered.map((candidate) =>
        accountRouter.getStatus(candidate.account?.id)?.blockedUntil
      );
      const backoffMs = poolRecycleDelayMs(
        lastErr?.kind,
        poolRecycles,
        blockedUntilValues
      );
      onLog?.({
        level: "warn",
        msg: `↻ pool exhausted (${errors.length} fails) → ${lastErr?.kind === "server" ? "server retry" : "recycle"} #${poolRecycles}/${recycleLimit} after ${backoffMs}ms`,
        model: openaiBody.model,
      });
      const retryReady = await waitForRetry(backoffMs, signal);
      if (!retryReady) break;
    }

    if (i + 1 < maxAttempts) {
      onLog?.({
        level: "info",
        msg: `↻ failover → next account (${i + 2}/${maxAttempts})`,
        model: openaiBody.model,
      });
    }
  }

  // All failed
  const summary =
    errors.map((e) => `${e.account}: ${e.kind}/${e.status || "?"}`).join("; ") ||
    "all accounts failed";
  onLog?.({
    level: "error",
    msg: `All attempts failed after ${errors.length} tries: ${summary}`,
  });

  const rawFinalMsg = lastFail?.message || summary;
  const capacityFailure =
    isCapacityErrorMessage(rawFinalMsg) ||
    errors.some((e) => isCapacityErrorMessage(e.message));
  let finalMsg = publicFailureMessage(rawFinalMsg, errors.length);
  if (errors.length > 1 && !capacityFailure) {
    finalMsg = `${finalMsg}\n\nTried ${errors.length} key attempt(s): ${summary}`;
  }
  const publicErrors = errors.map((e) => ({
    account: e.account,
    status: e.status,
    kind: e.kind,
    retryable: e.retryable,
    message: isCapacityErrorMessage(e.message)
      ? "Temporary upstream capacity failure"
      : e.message,
  }));
  const finalStatus = capacityFailure ? 503 : lastFail?.status || 502;
  const finalPayload = {
    error: {
      message: finalMsg,
      type: isQuotaErrorMessage(finalMsg) ? "insufficient_quota" : "api_error",
      param: null,
      code: capacityFailure ? "upstream_capacity_retries_exhausted" : lastFail?.code || null,
      accounts_tried: publicErrors,
    },
  };

  // A partially delivered stream already wrote SSE headers — never throw
  // ERR_HTTP_HEADERS_SENT, emit the failure as a final SSE error frame instead.
  if (res.headersSent) {
    sendSse(res, finalPayload);
    sendSseDone(res);
    return;
  }

  sendJson(
    res,
    finalStatus,
    finalPayload,
    capacityFailure ? { "Retry-After": String(CAPACITY_RETRY_AFTER_SEC) } : undefined
  );
}
module.exports = { handleChatCompletions };
