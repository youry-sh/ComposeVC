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
  CHAT_FILE_ACCEPT,
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_MAX_FILES,
  CHAT_FILE_MAX_TEXT_CHARS,
  CHAT_FILE_MAX_TOTAL_CHARS,
  ChatFileAttachment,
  buildAttachedFilesBlock,
  chatFileKind,
  decodeTextBuffer,
  formatFileSize,
  isImageFile,
  isSupportedChatFile,
  splitAttachedFiles,
} from "../../../utils/chatAttachments";


/** File chips — composer tray (removable) and sent bubbles (read-only). */
const ChatFileChips: React.FC<{
  files: Array<{
    id?: string;
    name: string;
    size?: number;
    truncated?: boolean;
    mimeType?: string;
  }>;
  onRemove?: (id: string) => void;
  variant?: "composer" | "message";
}> = ({ files, onRemove, variant = "composer" }) => {
  if (!files?.length) return null;
  return (
    <div className={`chat-attach-files${variant === "message" ? " is-message" : ""}`}>
      {files.map((file, index) => {
        const name = file.name || "file";
        const kind = chatFileKind(name);
        const Glyph =
          kind === "code" ? FileCode2 : kind === "data" ? FileJson : kind === "sheet" ? FileSpreadsheet : FileText;
        const sizeLabel = file.size ? formatFileSize(file.size) : "";
        return (
          <span
            key={file.id || `${name}-${index}`}
            className={`chat-attach-chip${file.truncated ? " is-truncated" : ""}`}
            title={`${name}${sizeLabel ? ` · ${sizeLabel}` : ""}${file.truncated ? " · обрезан по лимиту" : ""}`}
          >
            <Glyph className="chat-attach-chip-icon" aria-hidden />
            <span className="chat-attach-chip-name">{name}</span>
            {sizeLabel ? <span className="chat-attach-chip-size">{sizeLabel}</span> : null}
            {onRemove && file.id ? (
              <button
                type="button"
                className="chat-attach-chip-remove"
                onClick={(event) => {
                  event.stopPropagation();
                  onRemove(file.id as string);
                }}
                title="Убрать файл"
                aria-label={`Убрать ${name}`}
              >
                <X className="w-3 h-3" />
              </button>
            ) : null}
          </span>
        );
      })}
    </div>
  );
};
export { ChatFileChips };
