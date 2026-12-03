import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import PromptsWorkspace from "./PromptsWorkspace";
import { IcoPrompts } from "../../app/titlebar/topIcons";
import "./PromptsModal.css";

interface PromptsModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Prompts as an overlay window instead of a workspace tab: the quick bar button
 * opens the library on top of whatever panel is showing, so browsing prompts
 * never tears down the chat layout underneath.
 *
 * Once opened the window stays mounted while closed — an unsaved draft (and the
 * search/sort choice) survives closing and reopening, exactly like the old tab.
 */
const PromptsModal: React.FC<PromptsModalProps> = ({ open, onClose }) => {
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!mounted) return null;

  return (
    <div
      className="pm-scrim theme-scrim"
      hidden={!open}
      aria-hidden={!open}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="pm-shell"
        role="dialog"
        aria-modal="true"
        aria-label="Prompts — библиотека промтов"
      >
        <header className="pm-head">
          <div className="pm-head-main">
            <span className="pm-head-icon">
              <IcoPrompts className="h-4 w-4" />
            </span>
            <b className="pm-head-title">Prompts</b>
            <span className="pm-head-hint">
              библиотека промтов · Ctrl+Shift+P — быстрый копир
            </span>
          </div>
          <div className="pm-head-actions">
            <span className="pm-kbd">Esc</span>
            <button
              type="button"
              onClick={onClose}
              className="ide-quiet-btn inline-flex h-7 items-center justify-center px-2 text-[11px] leading-none theme-soft"
              title="Закрыть (Esc)"
              aria-label="Закрыть Prompts"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        <PromptsWorkspace active={open} />
      </div>
    </div>
  );
};

export default PromptsModal;
