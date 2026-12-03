import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowUpCircle, Download, RefreshCw, RotateCw } from "lucide-react";
import UpdatePanel from "./UpdatePanel";
import { updateView } from "./updateModel";
import { useUpdateStatus } from "./updateStore";
import "./updates.css";

const CLOSE_DELAY_MS = 220;

/**
 * Update pill next to the COMPOSEVC wordmark in the Hub. Hover (or click to pin)
 * reveals a translucent panel with the version, notes, progress and actions.
 */
const UpdateHubButton: React.FC = () => {
  const state = useUpdateStatus();
  const view = updateView(state);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const scheduleClose = () => {
    if (pinned) return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };

  useEffect(() => cancelClose, []);

  useEffect(() => {
    if (!pinned) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setPinned(false);
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinned(false);
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [pinned]);

  const Icon =
    view.tone === "busy"
      ? Download
      : view.tone === "ready"
        ? RotateCw
        : view.tone === "checking"
          ? RefreshCw
          : view.tone === "error"
            ? AlertTriangle
            : ArrowUpCircle;

  return (
    <div
      ref={rootRef}
      className={`cvu-hub${open ? " is-open" : ""}`}
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        className={`cvu-pill is-${view.tone}${view.attention ? " has-attention" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={view.headline}
        onClick={() => {
          setPinned((value) => !value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      >
        <Icon className={`cvu-pill-ico${view.tone === "checking" ? " is-spin" : ""}`} />
        {view.badge ? <span className="cvu-pill-label">{view.badge}</span> : null}
        {view.attention ? <span className="cvu-pill-dot" aria-hidden /> : null}
        {view.progress !== null && view.progress < 100 ? (
          <span className="cvu-pill-track" aria-hidden>
            <i style={{ width: `${view.progress}%` }} />
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="cvu-pop" role="dialog" aria-label="Обновления ComposeVC">
          <UpdatePanel state={state} />
        </div>
      ) : null}
    </div>
  );
};

export default UpdateHubButton;
