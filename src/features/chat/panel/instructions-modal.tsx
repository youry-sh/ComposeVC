import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArchiveRestore,
  Bookmark,
  Bot,
  BrainCircuit,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Globe,
  History,
  ImagePlus,
  Layers,
  ListPlus,
  BookOpen,
  Loader2,
  LockKeyhole,
  Paperclip,
  PenLine,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Square,
  Sparkles,
  Trash2,
  X,
  Clock,
  Dices,
  Settings as SettingsIcon,
  Zap,
  CornerDownRight,
} from "lucide-react";


const InstructionsModal: React.FC<{
  rootPath: string | null;
  /** Chat panel that opened the modal — identifies its isolated instruction slot. */
  panelId?: string | null;
  /** Short panel caption (T1, T2, …) shown next to the isolation switch. */
  panelLabel?: string;
  onClose: () => void;
  labels: {
    instructions: string;
    instructionsHint: string;
    instructionsGlobal: string;
    instructionsProject: string;
    instructionsGlobalHint: string;
    instructionsProjectHint: string;
    instructionsProjectNoFolder: string;
    instructionsPlaceholder: string;
    instructionsSave: string;
    instructionsSaved: string;
    instructionsPanel: string;
    instructionsPanelIsolation: string;
    instructionsPanelIsolationHint: string;
    instructionsPanelIsolationOn: string;
    instructionsPanelIsolated: string;
  };
}> = ({ rootPath, panelId, panelLabel, onClose, labels }) => {
  const [tab, setTab] = useState<"global" | "project">("global");
  const [globalText, setGlobalText] = useState("");
  /** Shared `.lopster/instructions.md` — used by every non-isolated panel. */
  const [sharedProjectText, setSharedProjectText] = useState("");
  /** This panel's own copy, active only while isolation is on. */
  const [panelText, setPanelText] = useState("");
  const [isolated, setIsolated] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  const canIsolate = Boolean(rootPath && panelId);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    window.lopster?.readInstructions(rootPath, panelId || null).then((data) => {
      if (cancelled) return;
      setGlobalText(data?.global || "");
      setSharedProjectText(data?.sharedProject ?? data?.project ?? "");
      setPanelText(data?.panelProject ?? "");
      setIsolated(data?.isolated === true);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [rootPath, panelId]);

  const flashSaved = () => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1500);
  };

  const handleSave = async () => {
    if (tab === "global") {
      setSaving(true);
      try {
        await window.lopster?.saveGlobalInstructions(globalText);
        flashSaved();
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!rootPath) return;
    setSaving(true);
    try {
      if (isolated && canIsolate) {
        await window.lopster?.savePanelInstructions(rootPath, panelId || null, panelText, true);
      } else {
        await window.lopster?.saveProjectInstructions(rootPath, sharedProjectText);
      }
      flashSaved();
    } finally {
      setSaving(false);
    }
  };

  /**
   * The lever is applied immediately: turning it on seeds this panel with the
   * shared text (nothing disappears), turning it off restores the shared file.
   */
  const handleIsolationToggle = async () => {
    if (!canIsolate) return;
    const next = !isolated;
    setSaving(true);
    try {
      if (next) {
        const seed = panelText.trim() ? panelText : sharedProjectText;
        await window.lopster?.savePanelInstructions(rootPath, panelId || null, seed, true);
        setPanelText(seed);
      } else {
        await window.lopster?.savePanelInstructions(rootPath, panelId || null, panelText, false);
      }
      setIsolated(next);
    } finally {
      setSaving(false);
    }
  };

  const currentText = tab === "global" ? globalText : isolated ? panelText : sharedProjectText;
  const setCurrentText = (value: string) => {
    if (tab === "global") setGlobalText(value);
    else if (isolated) setPanelText(value);
    else setSharedProjectText(value);
  };
  const canEdit = tab === "global" || Boolean(rootPath);

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 theme-scrim animate-fade-in"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="vc-modal w-[min(1040px,94vw)] h-[min(760px,86vh)] max-h-[86vh] overflow-hidden flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label={labels.instructions}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="vc-modal-head flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-ink-950">{labels.instructions}</div>
            <div className="mt-0.5 text-[11px] text-ink-500 truncate">{labels.instructionsHint}</div>
          </div>
          <button
            onClick={onClose}
            className="h-7 w-7 flex-shrink-0 flex items-center justify-center rounded-md text-ink-500 outline-none hover:bg-ink-100 hover:text-ink-950 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 px-4 pt-3">
          <button
            onClick={() => setTab("global")}
            className={`px-3 py-1.5 text-[12px] font-medium rounded-md outline-none transition-colors ${
              tab === "global"
                ? "bg-ink-150 text-ink-950"
                : "text-ink-500 hover:bg-ink-100 hover:text-ink-800"
            }`}
          >
            <FileText className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5" />
            {labels.instructionsGlobal}
          </button>
          <button
            onClick={() => setTab("project")}
            disabled={!rootPath}
            className={`px-3 py-1.5 text-[12px] font-medium rounded-md outline-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              tab === "project"
                ? "bg-ink-150 text-ink-950"
                : "text-ink-500 hover:bg-ink-100 hover:text-ink-800"
            }`}
          >
            <FolderTree className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5" />
            {labels.instructionsProject}
          </button>
        </div>

        <div className="px-4 pt-2 pb-1">
          <div className="text-[11px] text-ink-500">
            {tab === "global" ? labels.instructionsGlobalHint : rootPath ? labels.instructionsProjectHint : labels.instructionsProjectNoFolder}
          </div>
        </div>

        {tab === "project" && rootPath && (
          <div
            className={`mx-4 mb-2 flex items-center gap-3 rounded-md border px-3 py-2 transition-colors ${
              isolated ? "border-ink-300 bg-ink-100" : "border-ink-200 bg-ink-50"
            }`}
          >
            <LockKeyhole
              className={`w-3.5 h-3.5 flex-shrink-0 ${isolated ? "text-ink-950" : "text-ink-500"}`}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-medium text-ink-950 truncate">
                  {labels.instructionsPanelIsolation}
                </span>
                <span className="flex-shrink-0 rounded-sm border border-ink-200 bg-ink-0 px-1.5 py-px font-mono text-[10px] text-ink-600">
                  {panelLabel || labels.instructionsPanel}
                </span>
                {isolated && (
                  <span className="flex-shrink-0 rounded-sm bg-accent-muted px-1.5 py-px text-[9px] font-medium uppercase tracking-wide text-accent">
                    {labels.instructionsPanelIsolated}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[10px] leading-4 text-ink-500">
                {isolated
                  ? labels.instructionsPanelIsolationOn
                  : labels.instructionsPanelIsolationHint}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isolated}
              aria-label={labels.instructionsPanelIsolation}
              title={labels.instructionsPanelIsolation}
              disabled={!canIsolate || saving}
              onClick={() => void handleIsolationToggle()}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full border outline-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                isolated ? "theme-toggle-on" : "bg-ink-300 border-ink-300"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-ink-950 shadow-sm transition-transform ${
                  isolated ? "translate-x-4" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
        )}

        <div className="flex-1 px-4 pb-2">
          {canEdit && loaded ? (
            <textarea
              value={currentText}
              onChange={(event) => setCurrentText(event.target.value)}
              placeholder={labels.instructionsPlaceholder}
              className="w-full h-full resize-none rounded-md theme-input px-3 py-2.5 text-[12px] placeholder:text-ink-500 outline-none transition-colors hover:bg-ink-100   scrollbar-thin font-mono"
            />
          ) : (
            <div className="flex items-center justify-center h-full text-[12px] text-ink-500">
              {labels.instructionsProjectNoFolder}
            </div>
          )}
        </div>

        <div className="vc-modal-foot flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={saving || !canEdit}
            className="h-8 px-3 flex items-center gap-1.5 rounded-md theme-primary text-[11px] font-medium outline-none transition-colors  disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <PenLine className="w-3.5 h-3.5" />
            {savedFlash ? labels.instructionsSaved : labels.instructionsSave}
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
};
export { InstructionsModal };
