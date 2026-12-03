/**
 * Async front for global-memory search. One long-lived worker thread runs
 * grep/read/list/stats off the main thread; if the worker cannot start or
 * dies, calls fall back to running inline so search never breaks.
 */
const path = require("path");
const { Worker } = require("worker_threads");
const store = require("./store.cjs");

let worker = null;
let workerBroken = false;
let sequence = 0;
const pending = new Map();

function failAll(error) {
  for (const { reject } of pending.values()) reject(error);
  pending.clear();
}

function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(path.join(__dirname, "searchWorker.cjs"));
    worker.on("message", ({ id, ok, result, error }) => {
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      // Idle worker must never keep the process alive.
      if (!pending.size) worker?.unref();
      if (ok) job.resolve(result);
      else job.reject(new Error(error));
    });
    worker.on("error", (error) => {
      worker = null;
      failAll(error);
    });
    worker.on("exit", (code) => {
      worker = null;
      if (pending.size) failAll(new Error(`memory search worker exited (${code})`));
    });
    worker.unref();
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

function run(op, userDataPath, input = {}) {
  const target = getWorker();
  if (!target) return Promise.resolve().then(() => store[op](userDataPath, input));
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    target.ref();
    target.postMessage({ id, op, userDataPath, input });
  });
}

module.exports = {
  grep: (userDataPath, input) => run("grep", userDataPath, input),
  read: (userDataPath, input) => run("read", userDataPath, input),
  list: (userDataPath, input) => run("list", userDataPath, input),
  map: (userDataPath, input) => run("map", userDataPath, input),
  graph: (userDataPath) => run("graph", userDataPath),
  warm: (userDataPath) => run("warm", userDataPath),
  stats: (userDataPath) => run("stats", userDataPath),
};
