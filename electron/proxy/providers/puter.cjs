const BASE = "https://api.puter.com/drivers/call";

module.exports = {
  id: "puter",
  name: "Puter",
  alias: "puter",
  modelTag: "puter",
  modelTags: ["puter", "puterai"],
  wireFormat: "puter",
  defaultBaseUrl: BASE,
  description: "Puter.js driver API — 500+ models charged to the account's monthly allowance",
  supportsOauth: true,
  supportsApiKey: true,
  consoleUrl: "https://puter.com/dashboard#account",
  /** Catalogue only comes from /puterai/chat/models/details — never a static list. */
  emptyCatalog: true,
  modelsUrl() {
    // Puter exposes its catalogue at /puterai/chat/models/details, not /models.
    return null;
  },
  buildUrl() {
    return BASE;
  },
  buildHeaders(apiKey, opts = {}) {
    const token = String(opts.accessToken || apiKey || "").replace(/^Bearer\s+/i, "").trim();
    return {
      "Content-Type": "application/json",
      Accept: opts.stream === false ? "application/json" : "application/x-ndjson, application/json",
      Authorization: `Bearer ${token}`,
    };
  },
};
