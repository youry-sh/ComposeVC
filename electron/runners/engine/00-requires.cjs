

const crypto = require("crypto");

const { EventEmitter } = require("events");

const store = require("../runnerStore.cjs");

// M16: клампинг maxRetries и разбор версии схемы живут только в runnerSchema.cjs.
const { clampMaxRetries, parseSchemaVersion, SCHEMA_VERSION } = require("../runnerSchema.cjs");

module.exports = { crypto, EventEmitter, store, clampMaxRetries, parseSchemaVersion, SCHEMA_VERSION };
