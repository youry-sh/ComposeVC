const { ensureLayout, rootOf } = require("./root-folder.cjs");
const { chunkIndex } = require("./entry-head-re.cjs");
const { memoryFiles, chatFiles } = require("./walk-files.cjs");
const { chatIndex } = require("./read-json-safe.cjs");


/** Build every missing/stale index once (startup warm-up, runs in the worker). */
function warm(userDataPath) {
  ensureLayout(userDataPath);
  const root = rootOf(userDataPath);
  let chunks = 0;
  let chats = 0;
  for (const item of memoryFiles(userDataPath)) {
    chunkIndex(root, item);
    chunks += 1;
  }
  for (const item of chatFiles(userDataPath)) {
    chatIndex(userDataPath, item);
    chats += 1;
  }
  return { chunks, chats };
}
module.exports = { warm };
