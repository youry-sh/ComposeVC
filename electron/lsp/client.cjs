"use strict";

/**
 * Minimal LSP client over stdio: spawn, initialize, keep documents in sync and
 * return diagnostics (pull `textDocument/diagnostic` when the server offers it,
 * otherwise the next `publishDiagnostics` push). One warm process per
 * (server, root) is reused, so after the first start answers come in ms.
 */

const childProcess = require("child_process");
const path = require("path");
const { pathToFileURL } = require("url");

const SETTLE_MS = 200;

/** Same file path from a file:// URI on any OS (handles c%3A, case on Windows). */
function uriToKey(uri, platform = process.platform) {
  let p = decodeURIComponent(String(uri).replace(/^file:\/\//i, ""));
  if (platform === "win32") {
    if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
    return p.replace(/\//g, "\\").toLowerCase();
  }
  return p;
}

function fileToUri(filePath) {
  return pathToFileURL(path.resolve(filePath)).href;
}

function spawnServer(command, args, cwd, platform, spawn) {
  const opts = { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: process.env };
  if (platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    const quoted = [command, ...args].map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a)).join(" ");
    return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${quoted}"`], {
      ...opts,
      windowsVerbatimArguments: true,
    });
  }
  return spawn(command, args, opts);
}

class LspClient {
  constructor({ command, args = [], rootPath, platform = process.platform, spawn = childProcess.spawn }) {
    this.platform = platform;
    this.rootPath = rootPath;
    this.proc = spawnServer(command, args, rootPath, platform, spawn);
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.docs = new Map(); // key -> { uri, version }
    this.diagnostics = new Map(); // key -> { items, version, at }
    this.waiters = new Set();
    this.capabilities = {};
    this.dead = false;
    this.usedAt = Date.now();

    this.proc.stdout.on("data", (chunk) => this._onData(chunk));
    this.proc.stderr?.on("data", () => {});
    this.proc.on("error", () => this._die());
    this.proc.on("exit", () => this._die());
    this.proc.stdin.on("error", () => this._die());

    const rootUri = fileToUri(rootPath);
    this.ready = this.request("initialize", {
      processId: process.pid,
      clientInfo: { name: "ComposeVC" },
      rootPath,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(rootPath) || rootPath }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true, dynamicRegistration: false },
          publishDiagnostics: { relatedInformation: false, versionSupport: true },
          diagnostic: { dynamicRegistration: false, relatedDocumentSupport: false },
        },
        workspace: { configuration: true, workspaceFolders: true },
        window: { workDoneProgress: false },
      },
      initializationOptions: {},
    }).then((result) => {
      this.capabilities = result?.capabilities || {};
      this.notify("initialized", {});
      return true;
    });
    this.ready.catch(() => this._die());
  }

  _send(message) {
    if (this.dead) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
    try {
      this.proc.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
      this.proc.stdin.write(body);
    } catch {
      this._die();
    }
  }

  request(method, params, timeoutMs = 30_000) {
    if (this.dead) return Promise.reject(new Error("language server is not running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      this._send({ id, method, params });
    });
  }

  notify(method, params) {
    this._send({ method, params });
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = this.buffer.slice(0, headerEnd).toString("ascii");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.slice(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      if (this.buffer.length < headerEnd + 4 + length) return;
      const body = this.buffer.slice(headerEnd + 4, headerEnd + 4 + length).toString("utf8");
      this.buffer = this.buffer.slice(headerEnd + 4 + length);
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        continue;
      }
      this._onMessage(message);
    }
  }

  _onMessage(message) {
    if (message.id !== undefined && message.method === undefined) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message || "LSP error"));
      else entry.resolve(message.result);
      return;
    }
    if (message.id !== undefined) {
      // Server -> client request: answer so the server never waits on us.
      let result = null;
      if (message.method === "workspace/configuration") {
        result = (message.params?.items || []).map(() => null);
      } else if (message.method === "workspace/workspaceFolders") {
        result = [{ uri: fileToUri(this.rootPath), name: path.basename(this.rootPath) }];
      }
      this._send({ id: message.id, result });
      return;
    }
    if (message.method === "textDocument/publishDiagnostics" && message.params) {
      const key = uriToKey(message.params.uri, this.platform);
      this.diagnostics.set(key, { items: message.params.diagnostics || [], version: message.params.version, at: Date.now() });
      for (const waiter of this.waiters) waiter(key);
    }
  }

  _die() {
    if (this.dead) return;
    this.dead = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("language server exited"));
    }
    this.pending.clear();
  }

  /** Sync the file text and return its LSP diagnostics, or null if none arrived in time. */
  async diagnose(filePath, text, languageId, budgetMs) {
    this.usedAt = Date.now();
    const deadline = Date.now() + budgetMs;
    const ready = await Promise.race([this.ready.then(() => true, () => false), delay(budgetMs).then(() => false)]);
    if (!ready || this.dead) return null;

    const uri = fileToUri(filePath);
    const key = uriToKey(uri, this.platform);
    const doc = this.docs.get(key);
    const sentAt = Date.now();
    let version;
    if (!doc) {
      version = 1;
      this.docs.set(key, { uri, version });
      this.notify("textDocument/didOpen", { textDocument: { uri, languageId, version, text } });
    } else {
      version = doc.version + 1;
      doc.version = version;
      this.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
    }
    this.notify("textDocument/didSave", { textDocument: { uri } });

    if (this.capabilities.diagnosticProvider) {
      try {
        const result = await this.request("textDocument/diagnostic", { textDocument: { uri } }, Math.max(1, deadline - Date.now()));
        if (result && Array.isArray(result.items)) return result.items;
      } catch {
        /* fall back to push */
      }
    }
    return this._waitPush(key, version, sentAt, deadline);
  }

  _waitPush(key, version, sentAt, deadline) {
    return new Promise((resolve) => {
      let settle = null;
      const fresh = () => {
        const d = this.diagnostics.get(key);
        if (!d || d.at < sentAt) return null;
        if (typeof d.version === "number" && d.version < version) return null;
        return d;
      };
      const finish = () => {
        this.waiters.delete(onPush);
        clearTimeout(timer);
        clearTimeout(settle);
        const d = fresh();
        resolve(d ? d.items : null);
      };
      const onPush = (k) => {
        if (k !== key || !fresh()) return;
        clearTimeout(settle);
        settle = setTimeout(finish, Math.max(0, Math.min(SETTLE_MS, deadline - Date.now())));
      };
      const timer = setTimeout(finish, Math.max(0, deadline - Date.now()));
      this.waiters.add(onPush);
      if (fresh()) onPush(key);
    });
  }

  dispose() {
    if (!this.dead) {
      try {
        this.request("shutdown", null, 500).then(() => this.notify("exit", null), () => {});
      } catch {
        /* ignore */
      }
    }
    this._die();
    killProcess(this.proc, this.platform);
  }
}

function killProcess(proc, platform) {
  if (!proc || !proc.pid) return;
  if (platform === "win32") {
    try {
      childProcess.spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } catch {
      /* gone */
    }
    return;
  }
  try {
    proc.kill();
  } catch {
    /* gone */
  }
}

function delay(ms) {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    t.unref?.();
  });
}

module.exports = { LspClient, uriToKey, fileToUri };
