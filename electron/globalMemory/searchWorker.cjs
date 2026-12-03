/**
 * Global-memory search thread. grep/read/list/stats walk and parse hundreds of
 * MB of chat history; running them here keeps the Electron main process (and
 * with it every window's IPC, input and painting) responsive during a dig.
 * The parsed-chat cache lives in this thread and survives between calls.
 */
const { parentPort } = require("worker_threads");
const store = require("./store.cjs");

const OPS = {
  grep: (userDataPath, input) => store.grep(userDataPath, input),
  read: (userDataPath, input) => store.read(userDataPath, input),
  list: (userDataPath, input) => store.list(userDataPath, input),
  map: (userDataPath, input) => store.map(userDataPath, input),
  graph: (userDataPath) => store.graph(userDataPath),
  warm: (userDataPath) => store.warm(userDataPath),
  stats: (userDataPath) => store.stats(userDataPath),
};

parentPort.on("message", ({ id, op, userDataPath, input }) => {
  try {
    const handler = OPS[op];
    if (!handler) throw new Error(`unknown op ${op}`);
    parentPort.postMessage({ id, ok: true, result: handler(userDataPath, input || {}) });
  } catch (error) {
    parentPort.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
});
