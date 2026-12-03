import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Satellite,
  Play,
  Send,
  Square,
  Pencil,
  Trash2,
  RefreshCw,
  Plus,
  Power,
  PowerOff,
  FileText,
  X,
  Loader2,
  Clock,
  AlertTriangle,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  CheckCircle2,
  Timer,
  MoreHorizontal,
  RotateCcw,
} from "lucide-react";
import type {
  ProviderConfig,
  RunnerJob,
  RunnerProgressPayload,
  RunnerReport,
  RunnerReportSummary,
} from "../../types";
import {
  countErrors,
  countQueued,
  countRunsToday,
  countRunning,
  formatAgo,
  formatDuration,
  formatWhen,
  shortPath,
  statusClass,
  statusLabel,
  triggerLabel,
} from "./lib/runnerFormat";
import {
  isStale,
  isTerminal,
  normalizeReportStatus,
  staleReasonLabel,
  type StatusNormalizeContext,
} from "./lib/runnerStatus";
import { runnerActions } from "./lib/runnerActions";
import { RunnerEditorModal } from "./RunnerEditorModal";
import { RunnerDeleteDialog } from "./RunnerDeleteDialog";
import { ReportView } from "./ReportView";
import { RunnerInlineError, RunnerLoadError } from "./RunnerErrors";
import type { ActionOutcome, ConfirmState, CreateInput, EditForm, EditorState, TrashRow } from "./runnerTypes";
import { clampRetries, nameFromPrompt, numberOrNull, plural, statusChipClass } from "./runnerViewHelpers";
import { buildReportFile, downloadTextFile, reportFileName, reportTextTotal, sanitizeReportText } from "./reportHelpers";
import { RunnerWorkspace } from "./workspace/runner-workspace";
export { formatDuration };
export { formatWhen };
export { shortPath };
export { statusClass };
export { statusLabel };
export { triggerLabel };
export default RunnerWorkspace;
