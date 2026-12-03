const { path, os, fs, spawn, zlib } = require("./00-requires.cjs");
const { DEFAULT_PORTS, probePort } = require("./default-ports.cjs");
const p02 = require("./tor-binary.cjs");


/** Spawn a local Tor daemon when the binary exists; never installs one. */
async function startTorDaemon(options = {}) {
  const running = await p02.detectTor({ ports: options.ports, timeoutMs: 800 });
  if (running.available) return { ok: true, alreadyRunning: true, ...running };

  const binary = options.binary || p02.torBinary();
  if (!binary) {
    return {
      ok: false,
      error: "tor-not-installed",
      hint:
        "No `tor` binary found. Install Tor (Debian/Kali: sudo apt install tor; macOS: brew install tor; " +
        "Windows: Tor Expert Bundle) or start Tor Browser and use its 9150 port.",
    };
  }

  const dataDir =
    options.dataDir || path.join(options.userDataPath || os.tmpdir(), "tor", "data");
  const port = Number(options.port) || DEFAULT_PORTS[0];
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  } catch {
    /* the daemon will report a clearer error */
  }

  const child = spawn(
    binary,
    ["--SocksPort", `127.0.0.1:${port}`, "--DataDirectory", dataDir, "--Log", "notice file stdout", "--quiet"],
    { detached: true, stdio: "ignore" }
  );
  // Without a listener a failed exec (EACCES, bad format, vanished binary) is an
  // unhandled 'error' event that takes the whole process down; capture it instead.
  let spawnError = null;
  child.on("error", (error) => {
    spawnError = error;
  });
  child.unref();

  const spawnFailure = () => ({
    ok: false,
    error: "tor-spawn-failed",
    pid: child.pid || null,
    hint: `Could not start ${binary}: ${spawnError?.message || "unknown error"}`,
  });

  const deadline = Date.now() + (options.waitMs || 30_000);
  while (Date.now() < deadline) {
    if (spawnError) return spawnFailure();
    // eslint-disable-next-line no-await-in-loop
    if (await probePort(port, 700)) {
      // A fresh circuit needs a moment before the first request succeeds.
      // eslint-disable-next-line no-await-in-loop
      const detected = await p02.detectTor({ ports: [port], probeExit: true, exitTimeoutMs: 20_000 });
      return { ok: true, started: true, pid: child.pid, ...detected };
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  if (spawnError) return spawnFailure();
  return {
    ok: false,
    error: "tor-start-timeout",
    pid: child.pid,
    hint: `Started ${binary} but nothing listened on 127.0.0.1:${port} within 30s. Check the data dir ${dataDir}.`,
  };
}


function decodeBody(buffer, encoding) {
  const value = String(encoding || "").toLowerCase();
  // Hostile onion services can serve a decompression bomb; cap the expansion.
  const maxOutputLength = 8 * 1024 * 1024;
  try {
    if (value.includes("gzip")) return zlib.gunzipSync(buffer, { maxOutputLength });
    if (value.includes("deflate")) return zlib.inflateSync(buffer, { maxOutputLength });
    if (value.includes("br")) return zlib.brotliDecompressSync(buffer, { maxOutputLength });
  } catch {
    /* fall through to the raw bytes */
  }
  return buffer;
}
exports.startTorDaemon = startTorDaemon;
exports.decodeBody = decodeBody;
