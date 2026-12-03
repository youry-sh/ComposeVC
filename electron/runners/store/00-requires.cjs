

/**
 * Runner store — the only module that touches the runner tree on disk:
 *
 *   <userData>/runners/<id>.json                          task record, version: 2
 *   <userData>/runners/reports/<runnerId>/<reportId>.json report, version: 2
 *   <userData>/runners/reports/<runnerId>/_index.json     report index (M11), derived data
 *   <userData>/runners/.trash/<id>-<ts>/                  soft-deleted runner + report copy
 *
 * Every write is tmp + rename (never a half-written JSON), old version: 1 files
 * get exactly one `<file>.bak` before the first rewrite, and files written by a
 * newer app (version > 2) are refused with code "READ_ONLY".
 * `_index.json` is written only by this module, always after the report body.
 */

const fs = require("fs");

const path = require("path");

const crypto = require("crypto");

const { SCHEMA_VERSION, parseSchemaVersion } = require("../runnerSchema.cjs");

module.exports = { fs, path, crypto, SCHEMA_VERSION, parseSchemaVersion };
