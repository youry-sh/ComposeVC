/**
 * OpenAI-compatible SSE helpers.
 *
 * Every writer here is a no-op on a dead connection: when a client closes the tab
 * mid-stream, res.write throws ERR_STREAM_DESTROYED (or emits an 'error' on the
 * response with no listener) and an unhandled error would take down the whole
 * proxy process. Writers therefore check the socket first and never throw.
 */

/** A response can only be written while its socket is alive and the body is open. */
function isWritable(res) {
  if (!res || typeof res.write !== "function") return false;
  if (res.writableEnded || res.writableFinished) return false;
  if (res.destroyed) return false;
  const socket = res.socket;
  if (socket && socket.destroyed) return false;
  return true;
}

/** JSON.stringify that never throws — a circular/BigInt payload must not kill a stream. */
function toJsonText(payload) {
  if (typeof payload === "string") return payload;
  try {
    return JSON.stringify(payload);
  } catch {
    return JSON.stringify({
      error: { message: "Failed to serialize response", type: "server_error", param: null, code: null },
    });
  }
}

function writeSseHeaders(res) {
  if (res.headersSent || !isWritable(res)) return false;
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  return true;
}

function sendSse(res, payload) {
  if (!isWritable(res)) return false;
  const data = toJsonText(payload);
  try {
    res.write(`data: ${data}\n\n`);
    return true;
  } catch {
    return false; // connection dropped between the guard and the write
  }
}

function sendSseDone(res) {
  if (!isWritable(res)) return false;
  try {
    res.write("data: [DONE]\n\n");
    res.end();
    return true;
  } catch {
    return false;
  }
}

function sendJson(res, status, body, extraHeaders) {
  const text = toJsonText(body);
  if (res.headersSent) {
    // Headers are already on the wire (an SSE stream failed mid-flight): writeHead
    // would throw ERR_HTTP_HEADERS_SENT. Deliver the payload as a final SSE frame
    // instead — the same fallback the pipeline uses for exhausted streams.
    sendSse(res, body);
    sendSseDone(res);
    return false;
  }
  if (!isWritable(res)) return false;
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  };
  if (extraHeaders) Object.assign(headers, extraHeaders);
  try {
    res.writeHead(status, headers);
    res.end(text);
    return true;
  } catch {
    return false;
  }
}

function sendOpenAIError(res, status, message, type = "invalid_request_error") {
  return sendJson(res, status, {
    error: {
      message: String(message || "error"),
      type,
      param: null,
      code: null,
    },
  });
}

module.exports = {
  writeSseHeaders,
  sendSse,
  sendSseDone,
  sendJson,
  sendOpenAIError,
};
