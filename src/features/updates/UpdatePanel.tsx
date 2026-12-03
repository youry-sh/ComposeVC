import React from "react";
import { ExternalLink } from "lucide-react";
import { formatSpeed, updateView } from "./updateModel";
import { runUpdateAction, updateActions } from "./updateStore";

/** Body shared by the Hub popover and the toast: headline, notes, progress, actions. */
const UpdatePanel: React.FC<{
  state: ComposeVCUpdateStatus | null;
  compact?: boolean;
  onLater?: () => void;
}> = ({ state, compact = false, onLater }) => {
  const view = updateView(state);
  const current = state?.currentVersion;
  const next = state?.version;
  const speed = state?.status === "downloading" ? formatSpeed(state?.bytesPerSecond) : "";

  return (
    <div className={`cvu-panel is-${view.tone}${compact ? " is-compact" : ""}`}>
      <div className="cvu-head">
        <span className="cvu-headline">{view.headline}</span>
        {current && next && state?.status !== "up-to-date" ? (
          <span className="cvu-versions">
            v{current} <span aria-hidden>→</span> <b>v{next}</b>
          </span>
        ) : current ? (
          <span className="cvu-versions">v{current}</span>
        ) : null}
      </div>
      <p className={`cvu-detail${view.tone === "error" ? " is-error" : ""}`}>{view.detail}</p>

      {view.progress !== null && view.progress < 100 ? (
        <div className="cvu-progress" role="progressbar" aria-valuenow={view.progress} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${view.progress}%` }} />
          {speed ? <span>{speed}</span> : null}
        </div>
      ) : null}

      {!compact && state?.releaseNotes && view.attention ? <div className="cvu-notes">{state.releaseNotes}</div> : null}

      <div className="cvu-actions">
        {view.primary.action !== "none" || view.primary.disabled ? (
          <button
            type="button"
            className="cvu-btn is-primary"
            disabled={view.primary.disabled}
            onClick={() => runUpdateAction(view.primary.action)}
          >
            {view.primary.label}
          </button>
        ) : null}
        {onLater && state?.status === "available" ? (
          <button type="button" className="cvu-btn" onClick={onLater}>
            Позже
          </button>
        ) : null}
        {next ? (
          <button type="button" className="cvu-link" onClick={updateActions.openRelease} title="Открыть релиз на GitHub">
            Что нового <ExternalLink className="w-3 h-3" />
          </button>
        ) : null}
      </div>
    </div>
  );
};

export default UpdatePanel;
