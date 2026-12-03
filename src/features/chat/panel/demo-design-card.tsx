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
import { demoVariants, DEMO_REJECT_ALL } from "./demo-variant";
import { DemoDesignViewer } from "./demo-design-viewer";
import type { DemoDesignResult, DemoVariant } from "./demo-variant";


/** demo_design card: «Просмотреть демо» opens the viewer; «Выбрать» copies the pick and answers the tool. */
const DemoDesignCard: React.FC<{
  toolCallId?: string;
  input: Record<string, unknown>;
  isRunning: boolean;
  result?: DemoDesignResult;
}> = ({ toolCallId, input, isRunning, result }) => {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [rejectedLocal, setRejectedLocal] = useState(false);
  const title = String(input.title || result?.title || "Дизайн");
  const question = typeof input.question === "string" ? input.question : "";
  const variants = useMemo(() => demoVariants(input, result), [input, result]);
  const chosenIndex = result?.chosen?.index ?? picked;
  const chosen = chosenIndex != null ? variants.find((v) => v.index === chosenIndex) : undefined;
  const rejected = Boolean(result?.rejected) || rejectedLocal;
  const canChoose = isRunning && picked == null && !rejectedLocal && Boolean(toolCallId);

  const reject = async (reason: string) => {
    if (!toolCallId) return;
    const note = reason.trim();
    setRejectedLocal(true);
    setOpen(false);
    await window.lopster?.answerUser({
      toolCallId,
      selected: [DEMO_REJECT_ALL],
      answer: note,
    });
  };

  const choose = async (variant: DemoVariant, comment: string) => {
    if (!toolCallId) return;
    const note = comment.trim();
    const text = `Demo-Design «${title}»: выбран вариант ${variant.index} — ${variant.name}${note ? `. ${note}` : ""}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* clipboard can be unavailable; the choice still goes to the agent */
    }
    setPicked(variant.index);
    setOpen(false);
    await window.lopster?.answerUser({
      toolCallId,
      selected: [String(variant.index)],
      answer: `${variant.index}. ${variant.name}${note ? `\n${note}` : ""}`,
    });
  };

  if (variants.length === 0) return null;
  return (
    <div className={`demo-design-card${canChoose ? " is-waiting" : ""}${rejected ? " is-rejected" : ""}`}>
      <div className="demo-design-row">
        <span className="demo-design-state">
          {canChoose
            ? `ждёт выбора · ${variants.length} вариантов`
            : rejected
              ? `ничего не подошло${result?.comment ? ` · ${result.comment}` : ""} · переделывает`
              : chosen
              ? `выбран ${String(chosen.index).padStart(2, "0")} · ${chosen.name}`
              : `${variants.length} вариантов`}
        </span>
        <span className="flex-1" />
        <button type="button" className="demo-design-open" onClick={() => setOpen(true)}>
          <Eye className="w-3.5 h-3.5" />
          Просмотреть демо
        </button>
      </div>
      {open && (
        <DemoDesignViewer
          title={title}
          question={question}
          variants={variants}
          chosenIndex={chosenIndex}
          canChoose={canChoose}
          onChoose={(variant, comment) => void choose(variant, comment)}
          onReject={(reason) => void reject(reason)}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
};
export { DemoDesignCard };
