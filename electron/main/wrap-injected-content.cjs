const { ipcMain, toolLevers, app, contentPartsToText, answerPendingForSession } = require("./00-requires.cjs");
const { INJECT_PREAMBLE, chatInjectInboxes } = require("./invoke-skill-scout.cjs");


function wrapInjectedContent(content) {
  if (Array.isArray(content)) return [{ type: "text", text: INJECT_PREAMBLE }, ...content];
  return `${INJECT_PREAMBLE}\n\n${String(content || "")}`;
}


// Chat levers modal: every tool a chat could get (builtin + custom + MCP), so a
// tool added later appears as a new lever without UI changes.
ipcMain.handle("tools:catalog", async (_event, rootPath) =>
  toolLevers.buildToolCatalog(app.getPath("userData"), typeof rootPath === "string" && rootPath ? rootPath : null)
);


/**
 * chat:send for a session whose run is still alive (the renderer lost its running
 * flag: remount, reload, a run parked on demo_design / ask_user). The typed text
 * answers the open question, or joins the run's inbox — instead of the
 * "already running" error that left the chat unusable until Stop.
 */
function attachToRunningSession(event, sessionId, incomingMessages) {
  const lastUser = [...(incomingMessages || [])].reverse().find((item) => item && item.role === "user");
  if (!lastUser) return null;
  const text = contentPartsToText(lastUser.content || "").trim();
  const answered = text ? answerPendingForSession(sessionId, text) : { ok: false };
  let mode = answered.ok ? "answered" : "";
  if (!mode) {
    const inbox = chatInjectInboxes.get(String(sessionId));
    if (!inbox) return null;
    inbox.push({
      id: String(lastUser.id || `inj-${Date.now().toString(36)}`),
      text,
      content: lastUser.content || text,
      images: Array.isArray(lastUser.images) ? lastUser.images : undefined,
    });
    mode = "injected";
  }
  try {
    event.sender.send("agent:run-state", {
      sessionId,
      running: true,
      kind: chatSessions.kindOf(sessionId) || "coding",
    });
  } catch {
    // ignore
  }
  return { attached: mode, sessionId, text: "" };
}


ipcMain.handle("chat:inject", (_event, sessionId, item) => {
  const inbox = sessionId ? chatInjectInboxes.get(String(sessionId)) : null;
  if (!inbox) return { ok: false, reason: "not_running" };
  const content = item?.content;
  const hasText = typeof content === "string" ? content.trim().length > 0 : Array.isArray(content) && content.length > 0;
  if (!hasText) return { ok: false, reason: "empty" };
  inbox.push({
    id: String(item?.id || `inj-${Date.now().toString(36)}`),
    text: typeof item?.text === "string" ? item.text : typeof content === "string" ? content : "",
    content,
    images: Array.isArray(item?.images) ? item.images : undefined,
  });
  return { ok: true };
});


/** Count tool-bearing rows (assistant.toolCalls or role=tool). */
function transcriptToolCount(messages) {
  let count = 0;
  for (const message of messages || []) {
    if (!message) continue;
    if (message.role === "tool") count += 1;
    else if (Array.isArray(message.toolCalls) && message.toolCalls.length > 0) count += 1;
  }
  return count;
}


/**
 * Merge UI-projected history with the on-disk agent transcript.
 * The renderer often sends a collapsed view (no role=tool rows). Never let that
 * wipe tool calls/results that were already persisted for the session.
 */
function mergeSessionMessages(storedMessages, incomingMessages) {
  const stored = Array.isArray(storedMessages) ? storedMessages : [];
  const incoming = Array.isArray(incomingMessages) ? incomingMessages : [];
  if (stored.length === 0) return incoming;
  if (incoming.length === 0) return stored;

  const incomingLast = incoming[incoming.length - 1];
  const storedLast = stored[stored.length - 1];
  const isNewUserTurn =
    incomingLast?.role === "user" &&
    (storedLast?.role !== "user" || storedLast?.content !== incomingLast?.content);

  const storedTools = transcriptToolCount(stored);
  const incomingTools = transcriptToolCount(incoming);

  if (isNewUserTurn) {
    // Keep the authoritative tool-rich transcript, append only the new user turn.
    return [...stored, incomingLast];
  }

  // Same turn / resend / UI rehydrate: prefer whichever still carries tools.
  if (storedTools > incomingTools) return stored;
  if (incomingTools > storedTools) return incoming;
  // Equal tool richness — prefer the longer (usually the agent transcript).
  return stored.length >= incoming.length ? stored : incoming;
}
module.exports = { wrapInjectedContent, attachToRunningSession, transcriptToolCount, mergeSessionMessages };
