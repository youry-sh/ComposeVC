const { sendJson } = require("./00-requires.cjs");
const { isQuotaErrorMessage } = require("./ensure-boot.cjs");


function sendError(res, attempt, mode) {
  let message = attempt.message || "Upstream error";
  if (mode === "platform" && isQuotaErrorMessage(message)) {
    message +=
      "\n\nHint: Platform API key has no billing credits. Use ChatGPT OAuth or top up billing.";
  }
  sendJson(res, attempt.status || 502, {
    error: {
      message,
      type: isQuotaErrorMessage(message) ? "insufficient_quota" : "api_error",
      param: null,
      code: attempt.code || null,
    },
  });
}
module.exports = { sendError };
