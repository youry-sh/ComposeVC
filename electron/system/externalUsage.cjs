const usageStats = require("../proxy/usageStats.cjs");

/**
 * Loopback hostnames in every form Node can put into a URL. WHATWG keeps the
 * brackets on IPv6 hostnames ("[::1]"), so the old `hostname === "::1"` compare
 * never matched and a proxy bound to IPv6 loopback was counted as an external
 * provider — inflating its usage stats.
 */
const LOOPBACK_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0:0:0:0:0:0:0:1",
  "[0:0:0:0:0:0:0:1]",
]);

/** The local proxy port, plus the scheme-less default (no explicit port). */
const PROXY_PORTS = new Set(["8787", ""]);

function isLocalProxy(baseUrl) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return false;
  try {
    // Providers are normally stored with a scheme, but a bare "127.0.0.1:8787" is
    // accepted elsewhere in the app — it must not slip through as "external".
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
    const url = new URL(withScheme);
    const host = url.hostname.toLowerCase();
    const localHost = LOOPBACK_HOSTS.has(host) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
    return localHost && PROXY_PORTS.has(url.port);
  } catch {
    return false;
  }
}

function cleanLabel(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isGeneratedId(value) {
  return /^\d{10,}-[a-z0-9]+$/i.test(cleanLabel(value));
}

function getProviderLabel(provider) {
  const name = cleanLabel(provider?.name);
  if (name && !/^provider\s+\d+$/i.test(name)) return name;
  const baseUrl = cleanLabel(provider?.baseUrl);
  try {
    const host = new URL(baseUrl).hostname.replace(/^www\./i, "");
    if (host) return host;
  } catch {
    /* */
  }
  const id = cleanLabel(provider?.id);
  return id && !isGeneratedId(id) ? id : "External provider";
}

function getModelLabel(model) {
  const name = cleanLabel(model?.name);
  if (name && !isGeneratedId(name)) return name;
  const id = cleanLabel(model?.id || model);
  return id && !isGeneratedId(id) ? id : "Unknown model";
}

async function recordExternalUsage({ userDataPath, provider, model, usage, stream = false } = {}) {
  if (!provider || isLocalProxy(provider.baseUrl)) return null;
  if (userDataPath) await usageStats.init(userDataPath);
  const providerId = `external:${getProviderLabel(provider)}`;
  const modelId = getModelLabel(model);
  return usageStats.record({ model: modelId, providerId, usage: usage || null, stream });
}

function trackExternalUsage(entry) {
  void recordExternalUsage(entry).catch(() => {});
}

module.exports = { recordExternalUsage, trackExternalUsage };
