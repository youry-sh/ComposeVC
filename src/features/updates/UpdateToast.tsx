import React from "react";
import { Sparkles, X } from "lucide-react";
import UpdatePanel from "./UpdatePanel";
import { shouldShowToast } from "./updateModel";
import { updateActions, useDismissedVersion, useUpdateStatus } from "./updateStore";
import "./updates.css";

/**
 * In-app notification when a new release lands on GitHub — shown in every mode.
 * "Позже" hides it for that version; a newer release shows it again. While an
 * update downloads or installs it stays up with the progress.
 */
const UpdateToast: React.FC = () => {
  const state = useUpdateStatus();
  const dismissed = useDismissedVersion();
  if (!shouldShowToast(state, dismissed)) return null;
  const later = () => updateActions.dismiss(state?.version);
  const canClose = state?.status === "available";

  return (
    <div className="cvu-toast" role="status" aria-live="polite">
      <div className="cvu-toast-glow" aria-hidden />
      <div className="cvu-toast-top">
        <span className="cvu-toast-badge">
          <Sparkles className="w-3 h-3" />
          Есть обновление
        </span>
        {canClose ? (
          <button type="button" className="cvu-toast-x" aria-label="Скрыть" onClick={later}>
            <X className="w-3 h-3" />
          </button>
        ) : null}
      </div>
      <UpdatePanel state={state} compact onLater={later} />
    </div>
  );
};

export default UpdateToast;
