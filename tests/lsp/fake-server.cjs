"use strict";

// Tiny stdio LSP server for tests: every open/change publishes one diagnostic
// per line that contains "BAD"; a server->client configuration request is sent
// first to make sure the client answers it.

let buffer = Buffer.alloc(0);

function send(msg) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg }), "utf8");
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

function publish(uri, version, text) {
  const diagnostics = [];
  text.split("\n").forEach((line, i) => {
    const col = line.indexOf("BAD");
    if (col >= 0) {
      diagnostics.push({
        range: { start: { line: i, character: col }, end: { line: i, character: col + 3 } },
        severity: 1,
        source: "fake",
        code: "F1",
        message: "bad token",
      });
    }
  });
  send({ method: "textDocument/publishDiagnostics", params: { uri, version, diagnostics } });
}

function handle(msg) {
  if (msg.method === "initialize") {
    send({ id: 900, method: "workspace/configuration", params: { items: [{ section: "fake" }] } });
    send({ id: msg.id, result: { capabilities: { textDocumentSync: 1 } } });
  } else if (msg.method === "textDocument/didOpen") {
    const d = msg.params.textDocument;
    publish(d.uri, d.version, d.text);
  } else if (msg.method === "textDocument/didChange") {
    publish(msg.params.textDocument.uri, msg.params.textDocument.version, msg.params.contentChanges[0].text);
  } else if (msg.method === "shutdown") {
    send({ id: msg.id, result: null });
  } else if (msg.method === "exit") {
    process.exit(0);
  }
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const len = Number(/Content-Length:\s*(\d+)/i.exec(buffer.slice(0, end).toString())[1]);
    if (buffer.length < end + 4 + len) return;
    const body = buffer.slice(end + 4, end + 4 + len).toString("utf8");
    buffer = buffer.slice(end + 4 + len);
    handle(JSON.parse(body));
  }
});
