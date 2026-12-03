import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import AsciiLogo from "../../hub/AsciiLogo";
import "../ui/chatTimeline.css";
import "../../../styles/demoDesign.css";
import "../ui/liveStates.css";
import SubagentBar from "../ui/SubagentBar";
import SkillScoutBar, { type SkillScoutView } from "../ui/SkillScoutBar";
import MemoryDigBar, { type MemoryDigView } from "../ui/MemoryDigBar";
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
import ContextRing from "../ui/ContextRing";
import McpConnector from "../../mcp/McpConnector";
import { ThinkingIndicator } from "../ui/ThinkingIndicator";
import ChatMonoScroll, { type ChatMonoScrollHandle } from "../ui/ChatMonoScroll";
import ModelPicker from "../ui/ModelPicker";
import ReasoningEffortSlider from "../ui/ReasoningEffortSlider";
import {
  DEFAULT_REASONING_EFFORT,
  supportsReasoningEffort,
} from "../../../utils/reasoningEffort";
import WorkTimer from "../../coding/WorkTimer";
import BackgroundTasks from "../../coding/BackgroundTasks";
import MarkdownContent from "../../../shared/markdown/MarkdownContent";
import { computeLineDiff } from "../../../utils/diff";
import { INSERT_APPLIED_EVENT, INSERT_INPUT_EVENT, InsertChatInputDetail } from "../../../utils/mouseSnippets";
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
import {
  CHAT_LABEL_MAX,
  ChatNote,
  chatNoteKey,
  chatNoteTint,
  pickChatNoteHue,
  readChatNotes,
  writeChatNotes,
} from "../../../utils/chatNotes";
import { ChatPanel } from "./chat-panel";
export default React.memo(ChatPanel);
export type { LiveTimelineItem } from "./live-timeline-item";
