const p01 = require("./client/default-ports.cjs");
const p02 = require("./client/tor-binary.cjs");
const p03 = require("./client/start-tor-daemon.cjs");
const p04 = require("./client/tor-request.cjs");
const p05 = require("./client/tor-fetch.cjs");
const p06 = require("./client/onion-indexes.cjs");
const p07 = require("./client/is-junk-result-url.cjs");
const p08 = require("./client/parse-ddg-results.cjs");
const p09 = require("./client/is-index-nav-url.cjs");
const p10 = require("./client/merge-search-payloads.cjs");
const p11 = require("./client/tor-search.cjs");
module.exports = {
  DEFAULT_PORTS: p01.DEFAULT_PORTS,
  assertAllowedTarget: p01.assertAllowedTarget,
  isDisallowedResult: p06.isDisallowedResult,
  isJunkResultUrl: p07.isJunkResultUrl,
  isFarmResult: p07.isFarmResult,
  isAdResultUrl: p08.isAdResultUrl,
  isGenericResultTitle: p09.isGenericResultTitle,
  queryTokens: p09.queryTokens,
  matchesQuery: p09.matchesQuery,
  looksAbusive: p07.looksAbusive,
  isV2Onion: p07.isV2Onion,
  explainTorError: p07.explainTorError,
  candidatePorts: p01.candidatePorts,
  detectTor: p02.detectTor,
  startTorDaemon: p03.startTorDaemon,
  torRequest: p04.torRequest,
  torFetch: p05.torFetch,
  torSearch: p11.torSearch,
  torBinary: p02.torBinary,
  ONION_INDEXES: p06.ONION_INDEXES,
  parseAhmiaResults: p07.parseAhmiaResults,
  parseDdgResults: p08.parseDdgResults,
  parseTorchResults: p08.parseTorchResults,
  parseOnionLandResults: p08.parseOnionLandResults,
  parseOnionLinks: p09.parseOnionLinks,
};
