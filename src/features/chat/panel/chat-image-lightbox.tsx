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
import { imageSrc } from "./message-actions";


/** Full-screen lightbox for chat images (Esc / arrows / backdrop). */
const ChatImageLightbox: React.FC<{
  images: ChatImageAttachment[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}> = ({ images, index, onClose, onIndexChange }) => {
  const safeIndex = Math.max(0, Math.min(index, images.length - 1));
  const current = images[safeIndex];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight" && images.length > 1) {
        e.preventDefault();
        onIndexChange((safeIndex + 1) % images.length);
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        e.preventDefault();
        onIndexChange((safeIndex - 1 + images.length) % images.length);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [images.length, onClose, onIndexChange, safeIndex]);

  if (!current) return null;
  const src = imageSrc(current);

  /* Portalled to <body>: a fixed overlay rendered inside a chat pane is trapped in
     that pane's stacking context, so in a split view the sibling chat painted on top
     of it — the photo was clipped against the neighbouring column, the close button
     disappeared and the rest of the app stayed undimmed. */
  return createPortal(
    <div className="chat-image-lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="chat-image-lightbox-inner" onClick={(e) => e.stopPropagation()}>
        <div className="chat-image-lightbox-bar">
          <span className="chat-image-lightbox-title">
            {current.name || "Image"}
            {images.length > 1 ? ` · ${safeIndex + 1}/${images.length}` : ""}
          </span>
          <button type="button" className="chat-image-lightbox-close" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="chat-image-lightbox-stage">
          {images.length > 1 && (
            <button
              type="button"
              className="chat-image-lightbox-nav prev"
              onClick={() => onIndexChange((safeIndex - 1 + images.length) % images.length)}
              aria-label="Previous"
            >
              ‹
            </button>
          )}
          <img src={src} alt={current.name || "image"} className="chat-image-lightbox-img" draggable={false} />
          {images.length > 1 && (
            <button
              type="button"
              className="chat-image-lightbox-nav next"
              onClick={() => onIndexChange((safeIndex + 1) % images.length)}
              aria-label="Next"
            >
              ›
            </button>
          )}
        </div>
        {images.length > 1 && (
          <div className="chat-image-lightbox-strip">
            {images.map((img, i) => (
              <button
                key={img.id || i}
                type="button"
                className={`chat-image-lightbox-strip-item ${i === safeIndex ? "is-active" : ""}`}
                onClick={() => onIndexChange(i)}
              >
                <img src={imageSrc(img)} alt="" draggable={false} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};


const MAX_CHAT_IMAGES = 12;

const MAX_CHAT_IMAGE_BYTES = 12 * 1024 * 1024;

const MAX_CHAT_IMAGE_DATA_URL_LENGTH = 6 * 1024 * 1024;

const MAX_CHAT_IMAGE_DIMENSION = 2048;


function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read image"));
    reader.readAsDataURL(file);
  });
}
export { ChatImageLightbox, MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGE_DATA_URL_LENGTH, MAX_CHAT_IMAGE_DIMENSION, readFileAsDataUrl };
