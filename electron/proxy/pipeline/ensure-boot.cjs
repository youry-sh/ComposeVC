const { bootstrapConverters, bootstrapProviders, isCapacityErrorMessage } = require("./00-requires.cjs");


function ensureBoot() {
  bootstrapConverters();
  bootstrapProviders();
}


function isQuotaErrorMessage(message) {
  const m = String(message || "").toLowerCase();
  return (
    m.includes("exceeded your current quota") ||
    m.includes("insufficient_quota") ||
    m.includes("billing") ||
    m.includes("free-usage-exhausted") ||
    m.includes("free usage exhausted") ||
    m.includes("included free usage") ||
    m.includes("usage exhausted") ||
    m.includes("balance exhausted") ||
    m.includes("usage balance") ||
    m.includes("insufficient balance") ||
    m.includes("credits exhausted") ||
    m.includes("credit exhausted") ||
    m.includes("payment required")
  );
}


/**
 * OpenAI's "Trusted Access for Cyber" gate. The upstream moderates the WHOLE
 * conversation (instructions + input) and refuses it with:
 *   "This content was flagged for possible cybersecurity risk. If this seems
 *    wrong, try rephrasing your request. To get authorized for security work,
 *    join the Trusted Access for Cyber program: https://chatgpt.com/cyber"
 * The trigger is the CONTENT, not the credential — every account in the pool
 * returns the identical rejection, so account failover is guaranteed to burn
 * the whole attempt budget on the same 502. Detect it and surface the flag in
 * the chat immediately instead.
 */
function isCyberFlagMessage(message) {
  const m = String(message || "").toLowerCase();
  return (
    m.includes("flagged for possible cybersecurity risk") ||
    m.includes("trusted access for cyber") ||
    m.includes("cybersecurity risk") ||
    m.includes("content was flagged")
  );
}


const CYBER_FLAG_MESSAGE =
  "🛡️ Защита OpenAI сработала — запрос заблокирован (cybersecurity risk / Trusted Access for Cyber).\n" +
  "Контент (системный промпт или запрос) помечается фильтром на КАЖДОМ аккаунте, поэтому ретраи бессмысленны.\n" +
  "Что делать: убери/переформулируй триггерные слова (Shodan, scan, exploit, hack и т.п.) в инструкции или запросе, " +
  "либо включи аккаунт в программу: https://chatgpt.com/cyber";


function cyberFlagError(message, status) {
  return {
    status: status || 502,
    error: {
      message: CYBER_FLAG_MESSAGE,
      type: "content_policy",
      code: "cyber_flag",
      param: null,
      upstream: String(message || "").split("\n")[0].slice(0, 200),
    },
  };
}


function upstreamErrorMessage(payload) {
  if (!payload || typeof payload !== "object") return "Upstream stream failed";
  return String(
    payload.error?.message ||
      payload.error?.error?.message ||
      (typeof payload.error === "string" ? payload.error : "") ||
      payload.detail?.message ||
      (typeof payload.detail === "string" ? payload.detail : "") ||
      payload.message ||
      payload.reason ||
      "Upstream stream failed"
  );
}


function publicFailureMessage(message, attempts) {
  if (isCapacityErrorMessage(message)) {
    return `Request was not completed after ${attempts} automatic retry attempt(s).`;
  }
  return String(message || "Upstream request failed");
}


function operationalErrorMessage(message) {
  return isCapacityErrorMessage(message)
    ? "Temporary upstream capacity failure"
    : String(message || "Upstream failure");
}
module.exports = { ensureBoot, isQuotaErrorMessage, isCyberFlagMessage, CYBER_FLAG_MESSAGE, cyberFlagError, upstreamErrorMessage, publicFailureMessage, operationalErrorMessage };
