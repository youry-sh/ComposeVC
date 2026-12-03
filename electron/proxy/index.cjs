/**
 * ComposeVC Proxy — OpenAI-compatible local gateway.
 * Public API + IPC handlers.
 */
const p01 = require("./ipc/broadcast.cjs");
const p02 = require("./ipc/register-proxy-handlers.cjs");
const p03 = require("./ipc/sleep.cjs");
const { storeApi, proxyProcess } = require("./ipc/00-requires.cjs");
module.exports = {
  registerProxyHandlers: p02.registerProxyHandlers,
  store: storeApi,
  process: proxyProcess,
};
