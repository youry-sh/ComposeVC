

const fs = require("fs");

const path = require("path");

const crypto = require("crypto");

const { exec: executeWorkerTask } = require("../../workerPool.cjs");

module.exports = { fs, path, crypto, executeWorkerTask };
