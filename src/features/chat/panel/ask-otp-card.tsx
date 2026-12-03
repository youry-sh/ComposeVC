import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import type { AskOtpResult } from "./ask-user-result";


/** Clean OTP / verification-code pause card (blocks agent until human pastes code). */
const AskOtpCard: React.FC<{
  toolCallId?: string;
  kind: string;
  destination: string;
  site: string;
  question: string;
  digits: number;
  isRunning: boolean;
  result?: AskOtpResult;
}> = ({ toolCallId, kind, destination, site, question, digits, isRunning, result }) => {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const answered = !isRunning && !!(result?.code || result?.raw || result?.error);

  const kindLabel =
    kind === "email" || kind === "mail"
      ? "Email code"
      : kind === "sms" || kind === "phone" || kind === "call"
        ? "SMS code"
        : kind === "app" || kind === "totp" || kind === "2fa"
          ? "App / 2FA"
          : "Verification code";

  const submit = async () => {
    if (!toolCallId || submitting || !isRunning) return;
    const text = code.trim();
    if (!text) return;
    setSubmitting(true);
    try {
      await window.lopster?.answerUser({
        toolCallId,
        selected: [],
        answer: text,
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (answered) {
    const shown = result?.code || result?.raw || result?.error || "";
    const masked =
      shown && shown.length > 2 && !result?.error
        ? `${shown.slice(0, 2)}${"•".repeat(Math.min(8, Math.max(0, shown.length - 2)))}`
        : shown;
    return (
      <div className="tool-ask tool-otp is-done">
        <div className="tool-otp-head">
          <span className="tool-otp-badge">{kindLabel}</span>
          {site ? <span className="tool-otp-site">{site}</span> : null}
        </div>
        {destination ? <div className="tool-otp-dest">{destination}</div> : null}
        <div className="tool-ask-a">→ {result?.error ? result.error : masked || "received"}</div>
      </div>
    );
  }

  if (!isRunning) return null;

  const ph = digits > 0 ? `${digits}-digit code…` : "Paste code…";

  return (
    <div className="tool-ask tool-otp is-live">
      <div className="tool-otp-head">
        <span className="tool-otp-badge is-live">{kindLabel}</span>
        {site ? <span className="tool-otp-site">{site}</span> : null}
      </div>
      {destination ? (
        <div className="tool-otp-dest" title={destination}>
          → {destination}
        </div>
      ) : null}
      {question ? <div className="tool-ask-q tool-otp-q">{question}</div> : null}
      <div className="tool-ask-footer tool-otp-footer">
        <input
          type="text"
          inputMode={digits > 0 ? "numeric" : "text"}
          autoComplete="one-time-code"
          autoFocus
          value={code}
          disabled={submitting}
          maxLength={digits > 0 ? digits + 4 : 64}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder={ph}
          className="tool-ask-input tool-otp-input"
        />
        <button
          type="button"
          disabled={submitting || !code.trim()}
          onClick={() => void submit()}
          className="tool-ask-send tool-otp-send"
        >
          {submitting ? "…" : "Continue"}
        </button>
      </div>
      <div className="tool-otp-hint">Agent paused — paste the code, then Continue</div>
    </div>
  );
};
export { AskOtpCard };
