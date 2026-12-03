/**
 * Code Impact Engine (production) — structural index for agent multi-file discipline.
 *
 * Wired by: codeImpactHost.cjs (lifecycle/session) + agentLoop.cjs
 * (after-write cards + beforeFinal blocker nudges). NOT a full LSP — regex outline only.
 * Never eval user project code. Query tokens are structural (paths/tools/ipc), never chat prose.
 *
 * A) Protocol: short ranked impact cards for the model (context budget).
 * C) Loop: after write → impact → inject; open blockers → nudge before "done".
 *
 * Designed for 10k+ file codebases:
 *  - cheap file walk + per-file parse
 *  - mtime/size digest incremental updates
 *  - inverted indexes (exports, symbols, strings, ipc, registers)
 *  - hard caps on obligations / card size (context must not float)
 *  - structural + convention edges beat noisy user-word matches
 */
const p01 = require("./engine/default-ignore.cjs");
const p02 = require("./engine/to-budget-int.cjs");
const p03 = require("./engine/parse-file-content.cjs");
const p04 = require("./engine/is-indexable-string.cjs");
const p05 = require("./engine/code-impact-engine.cjs");
const p06 = require("./engine/tokenize-query.cjs");
module.exports = {
  CodeImpactEngine: p05.CodeImpactEngine,
  parseFileContent: p03.parseFileContent,
  isIndexableString: p04.isIndexableString,
  tokenizeQuery: p06.tokenizeQuery,
  resolveImport: p04.resolveImport,
  resolveTouchedPaths: p04.resolveTouchedPaths,
  DEFAULT_BUDGET: p01.DEFAULT_BUDGET,
  DEFAULT_IGNORE: p01.DEFAULT_IGNORE,
  SYMBOL_NOISE: p01.SYMBOL_NOISE,
  normPath: p02.normPath,
};
