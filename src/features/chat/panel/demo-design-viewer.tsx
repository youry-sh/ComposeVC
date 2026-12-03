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
import { DemoFrame } from "./demo-frame";
import type { DemoVariant } from "./demo-variant";


const DemoDesignViewer: React.FC<{
  title: string;
  question: string;
  variants: DemoVariant[];
  chosenIndex: number | null;
  canChoose: boolean;
  onChoose: (variant: DemoVariant, comment: string) => void;
  onReject: (reason: string) => void;
  onClose: () => void;
}> = ({ title, question, variants, chosenIndex, canChoose, onChoose, onReject, onClose }) => {
  const [focus, setFocus] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  /** «Выбрать» first opens a confirm line where extra wishes can be added. */
  const [confirming, setConfirming] = useState<DemoVariant | null>(null);
  const sendChoice = () => {
    if (confirming) onChoose(confirming, comment);
  };
  const current = focus != null ? variants[focus] : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") {
        if (event.key === "Escape") {
          event.stopPropagation();
          setConfirming(null);
          setRejecting(false);
        }
        return;
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        if (focus != null) setFocus(null);
        else onClose();
      } else if (focus != null && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        const step = event.key === "ArrowRight" ? 1 : -1;
        setFocus((value) => ((value ?? 0) + step + variants.length) % variants.length);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [focus, onClose, variants.length]);

  const chooseButton = (variant: DemoVariant) =>
    canChoose ? (
      <button
        type="button"
        className={`demo-choose${confirming?.index === variant.index ? " is-on" : ""}`}
        onClick={() => {
          setRejecting(false);
          setConfirming(variant);
        }}
      >
        <Check className="w-3.5 h-3.5" />
        Выбрать {variant.index}
      </button>
    ) : chosenIndex === variant.index ? (
      <span className="demo-chosen-mark">выбран</span>
    ) : null;

  return createPortal(
    <div className="demo-viewer-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="demo-viewer" role="dialog" aria-label={`Demo-Design: ${title}`}>
        <header className="demo-viewer-head">
          <span className="demo-viewer-kick">DEMO-DESIGN</span>
          <span className="demo-viewer-title">{title}</span>
          {question && <span className="demo-viewer-q">{question}</span>}
          <span className="flex-1" />
          {current && (
            <button type="button" className="demo-viewer-btn" onClick={() => setFocus(null)}>
              ▦ все варианты
            </button>
          )}
          {canChoose && !rejecting && (
            <button
              type="button"
              className="demo-viewer-btn demo-reject-btn"
              onClick={() => {
                setConfirming(null);
                setRejecting(true);
              }}
            >
              ✕ Ничего не подошло
            </button>
          )}
          <button type="button" className="demo-viewer-btn" onClick={onClose} aria-label="Закрыть">
            <X className="w-3.5 h-3.5" />
          </button>
        </header>
        {confirming && canChoose && (
          <form
            className="demo-confirm-bar"
            onSubmit={(event) => {
              event.preventDefault();
              sendChoice();
            }}
          >
            <span className="demo-confirm-label">
              Выбран {String(confirming.index).padStart(2, "0")} · {confirming.name}
            </span>
            <textarea
              autoFocus
              rows={1}
              className="demo-comment demo-confirm-input"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  sendChoice();
                }
              }}
              placeholder="что ещё добавить или поменять (необязательно) · Enter — отправить, Shift+Enter — новая строка"
            />
            <button type="submit" className="demo-choose">
              <Check className="w-3.5 h-3.5" />
              Отправить
            </button>
            <button type="button" className="demo-viewer-btn" onClick={() => setConfirming(null)}>
              Отмена
            </button>
          </form>
        )}
        {rejecting && canChoose && (
          <form
            className="demo-reject-bar"
            onSubmit={(event) => {
              event.preventDefault();
              onReject(reason);
            }}
          >
            <span className="demo-reject-label">Что не так? Агент сделает новый набор вариантов</span>
            <input
              autoFocus
              className="demo-comment demo-reject-input"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="например: слишком тёмно, хочу проще, без карточек…"
            />
            <button type="submit" className="demo-choose demo-reject-send">
              Отправить и переделать
            </button>
            <button type="button" className="demo-viewer-btn" onClick={() => setRejecting(false)}>
              Отмена
            </button>
          </form>
        )}
        {current ? (
          <div className="demo-single">
            <nav className="demo-single-list">
              {variants.map((variant, i) => (
                <button
                  key={variant.index}
                  type="button"
                  className={`demo-single-item${i === focus ? " is-on" : ""}${chosenIndex === variant.index ? " is-chosen" : ""}`}
                  onClick={() => setFocus(i)}
                >
                  <b>{String(variant.index).padStart(2, "0")}</b>
                  <span>{variant.name}</span>
                </button>
              ))}
            </nav>
            <div className="demo-single-main">
              <div className="demo-single-stage">
                <DemoFrame key={current.index} variant={current} title={title} />
              </div>
              <div className="demo-single-bar">
                <div className="min-w-0">
                  <div className="demo-card-name">
                    {String(current.index).padStart(2, "0")} · {current.name}
                  </div>
                  {current.description && <div className="demo-card-desc">{current.description}</div>}
                </div>
                <span className="flex-1" />
                {chooseButton(current)}
              </div>
            </div>
          </div>
        ) : (
          <div className="demo-grid">
            {variants.map((variant, i) => (
              <div key={variant.index} className={`demo-card${chosenIndex === variant.index ? " is-chosen" : ""}`}>
                <button type="button" className="demo-card-preview" onClick={() => setFocus(i)} title="Открыть крупно">
                  <DemoFrame variant={variant} scale={0.5} title={title} />
                  <span className="demo-card-open">
                    <Eye className="w-3.5 h-3.5" /> открыть
                  </span>
                </button>
                <div className="demo-card-foot">
                  <div className="min-w-0">
                    <div className="demo-card-name">
                      {String(variant.index).padStart(2, "0")} · {variant.name}
                    </div>
                    {variant.description && <div className="demo-card-desc">{variant.description}</div>}
                  </div>
                  {chooseButton(variant)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
export { DemoDesignViewer };
