/**
 * Bridges agent ask_user tool calls to the renderer.
 * Main process waits here until the UI answers via agent:answerUser.
 */

const pending = new Map(); // toolCallId -> { resolve, reject, sessionId, at }

function waitForUserAnswer({ toolCallId, signal, timeoutMs = 0, sessionId = null }) {
  const id = toolCallId || `ask-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Stopped by user"));
      return;
    }

    let timer = null;
    const cleanup = () => {
      pending.delete(id);
      if (timer) clearTimeout(timer);
      try {
        signal?.removeEventListener?.("abort", onAbort);
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      cleanup();
      reject(new Error("Stopped by user"));
    };

    signal?.addEventListener?.("abort", onAbort);

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        cleanup();
        reject(new Error("ask_user timed out waiting for an answer"));
      }, timeoutMs);
    }

    // Один id — один ожидающий. Перезапись оставляла предыдущий промис висящим
    // навсегда (агентский прогон ждал ответ, которого уже никто не мог дать),
    // поэтому старый ожидающий сначала отклоняется, и только потом ставится новый.
    const previous = pending.get(id);
    if (previous && typeof previous.reject === "function") {
      try {
        previous.reject(new Error("ask_user question was superseded by a new question with the same id"));
      } catch {
        // ignore
      }
    }

    pending.set(id, {
      sessionId: sessionId ? String(sessionId) : null,
      at: Date.now(),
      resolve: (value) => {
        cleanup();
        resolve(value);
      },
      reject: (error) => {
        cleanup();
        reject(error);
      },
    });
  });
}

function resolveUserAnswer(toolCallId, payload) {
  const entry = pending.get(toolCallId);
  if (!entry) return { ok: false, error: "No pending question for this id" };
  entry.resolve({
    answer: payload?.answer != null ? String(payload.answer) : "",
    selected: Array.isArray(payload?.selected) ? payload.selected.map(String) : [],
  });
  return { ok: true };
}

/**
 * A message typed into the composer while the run waits on a question (ask_user,
 * demo_design) is the human's answer to it — not a new turn, which the busy run
 * slot would refuse with "already running". Answers the newest open question.
 */
function answerPendingForSession(sessionId, text) {
  if (!sessionId) return { ok: false };
  let latestId = null;
  let latestAt = -1;
  for (const [id, entry] of pending) {
    if (entry.sessionId === String(sessionId) && entry.at > latestAt) {
      latestId = id;
      latestAt = entry.at;
    }
  }
  if (!latestId) return { ok: false };
  return { ...resolveUserAnswer(latestId, { answer: text, selected: [] }), toolCallId: latestId };
}

function rejectAllPending(reason = "Stopped by user") {
  for (const [, entry] of pending) {
    try {
      entry.reject(new Error(reason));
    } catch {
      // ignore
    }
  }
  pending.clear();
}

function createAskUserHandler({ signal, sessionId = null }) {
  return async function askUser({ toolCallId, question, options, multiSelect, allowFreeText }) {
    // UI already saw tool_start with input; we only wait for the human.
    void question;
    void options;
    void multiSelect;
    void allowFreeText;
    // id НЕ генерируется здесь: прежний `ask-${Date.now()}` совпадал у двух вопросов
    // в одну миллисекунду и перетирал ожидание. Уникальный id делает waitForUserAnswer.
    return waitForUserAnswer({ toolCallId, signal, sessionId });
  };
}

module.exports = {
  waitForUserAnswer,
  resolveUserAnswer,
  answerPendingForSession,
  rejectAllPending,
  createAskUserHandler,
};
