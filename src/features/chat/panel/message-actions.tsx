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
import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";


const MessageActions: React.FC<{
  content: string;
  /**
   * Text written to the clipboard. For turns with inlined attachments the raw
   * <attached-file> blocks stay out of the clipboard / bubble.
   */
  copyContent?: string;
  role: ChatMessage["role"];
  images?: ChatImageAttachment[];
  retryLabel: string;
  retryDisabled?: boolean;
  showCopy?: boolean;
  onRetry: (content: string, images?: ChatImageAttachment[]) => void;
  /** Rendered after the buttons on the same row (assistant turn stats). */
  extra?: React.ReactNode;
}> = ({ content, copyContent, role, images, retryLabel, retryDisabled = false, showCopy = true, onRetry, extra }) => {
  const [copied, setCopied] = useState(false);

  const copyMessage = async () => {
    await navigator.clipboard?.writeText(copyContent ?? content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 900);
  };

  return (
    <div className={`msg-actions ${role === "user" ? "is-user" : "is-ai"} mt-2 flex items-center gap-1 text-ink-500`}>
      {showCopy && (
        <button
          onClick={copyMessage}
          className="h-6 px-1.5 flex items-center gap-1 rounded-md outline-none hover:bg-ink-100 hover:text-ink-950 transition-colors"
        >
          <Copy className="w-3.5 h-3.5" />
          {copied && <span className="text-[11px]">Copied</span>}
        </button>
      )}
      {role === "user" && (
        <button
          onClick={() => onRetry(content, images)}
          disabled={retryDisabled}
          aria-label={retryLabel}
          title={retryLabel}
          className="h-6 px-1.5 flex items-center gap-1 rounded-md outline-none hover:bg-ink-100 hover:text-ink-950 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      )}
      {extra}
    </div>
  );
};


const imageSrc = (img: ChatImageAttachment) => img.url || img.dataUrl || "";


/** Small square thumbs — used above composer and inside message bubbles. */
const ChatImageThumbs: React.FC<{
  images: ChatImageAttachment[];
  onOpen?: (index: number) => void;
  onRemove?: (id: string) => void;
  size?: "sm" | "md";
}> = ({ images, onOpen, onRemove, size = "sm" }) => {
  if (!images?.length) return null;
  const dim = size === "md" ? "w-14 h-14" : "w-11 h-11";
  return (
    <div className="chat-image-thumbs">
      {images.map((img, index) => {
        const src = imageSrc(img);
        return (
          <div key={img.id || `${index}-${src.slice(0, 24)}`} className="chat-image-thumb-wrap">
            <button
              type="button"
              className={`chat-image-thumb ${dim}`}
              onClick={() => onOpen?.(index)}
              title={img.name || "Open image"}
            >
              <img src={src} alt={img.name || "attachment"} draggable={false} />
            </button>
            {onRemove && (
              <button
                type="button"
                className="chat-image-thumb-remove"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(img.id);
                }}
                title="Remove"
                aria-label="Remove image"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
export { MessageActions, imageSrc, ChatImageThumbs };
