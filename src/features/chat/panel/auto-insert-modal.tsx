import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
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


const AutoInsertModal: React.FC<{
  enabled: boolean;
  messages: string[];
  messageEnabled: boolean[];
  onToggle: () => void;
  onToggleMessage: (index: number) => void;
  onAdd: (text: string) => void;
  onRemove: (index: number) => void;
  onClose: () => void;
  labels: {
    autoInsert: string;
    autoInsertHint: string;
    autoInsertOn: string;
    autoInsertOff: string;
    autoInsertEmpty: string;
    autoInsertPlaceholder: string;
    autoInsertAdd: string;
    autoInsertSearch: string;
    copy: string;
    noResults: string;
  };
}> = ({
  enabled,
  messages,
  messageEnabled,
  onToggle,
  onToggleMessage,
  onAdd,
  onRemove,
  onClose,
  labels,
}) => {
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const query = search.trim().toLowerCase();
  // Keep the ORIGINAL index so search never removes/toggles the wrong row.
  const indexed = messages.map((message, index) => ({ message, index }));
  const filtered = query
    ? indexed.filter(({ message }) => message.toLowerCase().includes(query))
    : indexed;
  const activeCount = messages.filter((_, index) => messageEnabled[index] !== false).length;

  const handleAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setDraft("");
  };

  const handleCopy = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedIndex(null), 1200);
    } catch {
      /* clipboard unavailable — ignore */
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center theme-scrim animate-fade-in" onClick={onClose}>
      <div
        className="vc-modal w-[480px] h-[560px] max-h-[80vh] overflow-hidden flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="vc-modal-head flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-ink-950">{labels.autoInsert}</div>
            <div className="mt-0.5 text-[11px] text-ink-500 truncate">{labels.autoInsertHint}</div>
          </div>
          <div className="flex items-center gap-2.5 flex-shrink-0">
            {messages.length > 0 && (
              <span className="text-[10px] font-medium tabular-nums text-ink-500">
                {activeCount}/{messages.length}
              </span>
            )}
            <span className="text-[10px] font-medium uppercase tracking-wider text-ink-500">
              {enabled ? labels.autoInsertOn : labels.autoInsertOff}
            </span>
            <button
              onClick={onToggle}
              title={enabled ? labels.autoInsertOn : labels.autoInsertOff}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full border outline-none transition-colors ${
                enabled ? "theme-toggle-on" : "bg-ink-300 border-ink-300"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-ink-950 shadow-sm transition-transform ${
                  enabled ? "translate-x-4" : "translate-x-0.5"
                }`}
              />
            </button>
            <button
              onClick={onClose}
              className="h-7 w-7 flex items-center justify-center rounded-md text-ink-500 outline-none hover:bg-ink-100 hover:text-ink-950 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {messages.length > 0 && (
          <div className="px-4 pt-2 pb-1">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-500" />
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={labels.autoInsertSearch}
                className="h-7 w-full min-w-0 rounded-md theme-input pl-8 pr-2.5 text-[12px] placeholder:text-ink-500 outline-none transition-colors hover:bg-ink-100  "
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto scrollbar-thin p-4 space-y-2">
          {messages.length === 0 ? (
            <div className="text-[12px] text-ink-500">{labels.autoInsertEmpty}</div>
          ) : filtered.length === 0 ? (
            <div className="text-[12px] text-ink-500">{labels.noResults}</div>
          ) : (
            filtered.map(({ message, index }) => {
              const active = messageEnabled[index] !== false;
              return (
                <div
                  key={index}
                  className={`group flex items-start gap-2 rounded-lg border border-ink-200 px-3 py-2 transition-colors ${
                    active ? "bg-ink-100" : "bg-transparent"
                  }`}
                >
                  {/* Tick = this message goes out; unticked stays saved but is skipped. */}
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={active}
                    aria-label={active ? labels.autoInsertOn : labels.autoInsertOff}
                    title={active ? labels.autoInsertOn : labels.autoInsertOff}
                    onClick={() => onToggleMessage(index)}
                    className={`mt-0.5 h-4 w-4 flex-shrink-0 flex items-center justify-center rounded-[4px] border outline-none transition-colors ${
                      active
                        ? "border-ink-400 bg-ink-200 text-ink-950"
                        : "border-ink-300 bg-transparent text-transparent hover:border-ink-400"
                    }`}
                  >
                    <Check className="w-3 h-3" />
                  </button>
                  <div
                    className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-[12px] ${
                      active ? "text-ink-800" : "text-ink-500"
                    }`}
                  >
                    {message}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(message, index)}
                    title={labels.copy}
                    aria-label={labels.copy}
                    className="h-6 w-6 flex-shrink-0 flex items-center justify-center rounded-md text-ink-500 outline-none transition-colors hover:bg-ink-150 hover:text-ink-950"
                  >
                    {copiedIndex === index ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(index)}
                    title="Remove"
                    aria-label="Remove"
                    className="h-6 w-6 flex-shrink-0 flex items-center justify-center rounded-md text-ink-500 outline-none opacity-0 transition-colors hover:bg-status-err-bg hover:text-status-err group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="vc-modal-foot flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleAdd();
              }
            }}
            placeholder={labels.autoInsertPlaceholder}
            className="flex-1 h-8 min-w-0 rounded-md theme-input px-2.5 text-[12px] placeholder:text-ink-500 outline-none transition-colors hover:bg-ink-100  "
          />
          <button
            onClick={handleAdd}
            disabled={!draft.trim()}
            className="h-8 px-3 flex-shrink-0 flex items-center gap-1.5 rounded-md theme-primary text-[11px] font-medium outline-none transition-colors  disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" />
            {labels.autoInsertAdd}
          </button>
        </div>
      </div>
    </div>
  );
};
export { AutoInsertModal };
