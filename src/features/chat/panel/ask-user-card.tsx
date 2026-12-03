import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import type { AskUserResult } from "./ask-user-result";


const AskUserCard: React.FC<{
  toolCallId?: string;
  question: string;
  options: string[];
  multiSelect: boolean;
  allowFreeText: boolean;
  isRunning: boolean;
  result?: AskUserResult;
}> = ({ toolCallId, question, options, multiSelect, allowFreeText, isRunning, result }) => {
  const [selected, setSelected] = useState<string[]>([]);
  const [freeText, setFreeText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const answered = !isRunning && (result?.answer || (result?.selected && result.selected.length > 0));

  const toggle = (opt: string) => {
    if (!isRunning || submitting) return;
    if (multiSelect) {
      setSelected((cur) => (cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt]));
    } else {
      setSelected([opt]);
    }
  };

  const submit = async (override?: { selected?: string[]; answer?: string }) => {
    if (!toolCallId || submitting || !isRunning) return;
    const sel = override?.selected ?? selected;
    const text = (override?.answer ?? freeText).trim();
    if (!sel.length && !text) return;
    setSubmitting(true);
    try {
      await window.lopster?.answerUser({
        toolCallId,
        selected: sel,
        answer: text || sel.join(", "),
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Single-select: pick immediately
  const pickOne = (opt: string) => {
    if (multiSelect) {
      toggle(opt);
      return;
    }
    void submit({ selected: [opt], answer: opt });
  };

  if (answered) {
    const shown =
      (result?.selected && result.selected.length ? result.selected.join(" · ") : "") ||
      result?.answer ||
      "";
    return (
      <div className="tool-ask is-done">
        {question && <div className="tool-ask-q">{question}</div>}
        <div className="tool-ask-a">→ {shown}</div>
      </div>
    );
  }

  if (!isRunning) return null;

  return (
    <div className="tool-ask is-live">
      {question && <div className="tool-ask-q">{question}</div>}
      {options.length > 0 && (
        <div className="tool-ask-opts">
          {options.map((opt) => {
            const on = selected.includes(opt);
            return (
              <button
                key={opt}
                type="button"
                disabled={submitting}
                onClick={() => pickOne(opt)}
                className={`tool-ask-opt ${on ? "is-on" : ""}`}
              >
                <span className="tool-ask-mark" aria-hidden>
                  {multiSelect ? (on ? "☑" : "☐") : on ? "●" : "○"}
                </span>
                <span className="tool-ask-opt-label">{opt}</span>
              </button>
            );
          })}
        </div>
      )}
      {(allowFreeText || multiSelect) && (
        <div className="tool-ask-footer">
          {allowFreeText && (
            <input
              type="text"
              value={freeText}
              disabled={submitting}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
              placeholder={options.length ? "Or type your own…" : "Type your answer…"}
              className="tool-ask-input"
            />
          )}
          {(multiSelect || allowFreeText) && (
            <button
              type="button"
              disabled={submitting || (!selected.length && !freeText.trim())}
              onClick={() => void submit()}
              className="tool-ask-send"
            >
              {submitting ? "…" : "Send"}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
export { AskUserCard };
