"use strict";

/** worker_threads entry: runs the TypeScript checker off the Electron main thread. */

const { parentPort } = require("worker_threads");
const checker = require("./tsChecker.cjs");

parentPort.on("message", ({ id, filePath, text }) => {
  try {
    parentPort.postMessage({ id, items: checker.check(filePath, text) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
