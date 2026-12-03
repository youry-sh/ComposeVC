const { fs, spawnSync } = require("./00-requires.cjs");
const { candidatePorts, probePort } = require("./default-ports.cjs");
const p04 = require("./tor-request.cjs");


function torBinary() {
  const override = String(process.env.TOR_BINARY || "").trim();
  if (override && fs.existsSync(override)) return override;
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["tor"], {
    encoding: "utf8",
    timeout: 4000,
  });
  const out = String(probe.stdout || "").trim().split(/\r?\n/)[0];
  return out && fs.existsSync(out) ? out : null;
}


/**
 * Is a Tor SOCKS port reachable? With `probeExit` we also ask the Tor Project
 * who we are, which proves the circuit works (not just that something listens).
 */
async function detectTor(options = {}) {
  const ports = options.ports || candidatePorts();
  let openPort = null;
  for (const port of ports) {
    // eslint-disable-next-line no-await-in-loop
    if (await probePort(port, options.timeoutMs || 1200)) {
      openPort = port;
      break;
    }
  }
  const binary = torBinary();
  if (!openPort) {
    return {
      available: false,
      port: null,
      host: "127.0.0.1",
      binary,
      ports,
      error: "tor-not-running",
      hint: binary
        ? "Tor is installed but not running — press Start in the Omniscout controls."
        : "Tor is not installed. Install it (apt install tor / brew install tor) or run Tor Browser (port 9150).",
    };
  }
  const result = {
    available: true,
    port: openPort,
    host: "127.0.0.1",
    binary,
    ports,
    error: null,
  };
  if (options.probeExit) {
    try {
      const response = await p04.torRequest(
        "https://check.torproject.org/api/ip",
        { host: result.host, port: openPort },
        { timeoutMs: options.exitTimeoutMs || 12_000, maxBytes: 64 * 1024 }
      );
      const payload = JSON.parse(response.body || "{}");
      result.exitIp = typeof payload.IP === "string" ? payload.IP : null;
      result.isTor = payload.IsTor === true;
    } catch (error) {
      result.exitIp = null;
      result.isTor = null;
      result.exitError = error instanceof Error ? error.message : String(error);
    }
  }
  return result;
}
exports.torBinary = torBinary;
exports.detectTor = detectTor;
