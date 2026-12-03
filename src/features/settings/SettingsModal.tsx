/**
 * SettingsModal - dense, typography-first system configuration module.
 *
 * Contracts:
 *  - deterministic FSM: idle -> dirty -> saving -> saved | error
 *  - all edits pass through one dispatcher and publish optimistically
 *  - persistence is asynchronous and isolated from immediate visual response
 *  - hierarchy is text/spacing/color, not card stacks or divider noise
 *  - motion is restricted to transform/opacity compositor-friendly transitions
 */
import React, {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  Bot,
  Box,
  BrainCircuit,
  Check,
  FolderOpen,
  ChevronDown,
  Cpu,
  Download,
  Eye,
  Globe,
  Keyboard,
  Layers,
  Loader2,
  Mail,
  Mouse,
  Palette,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { AppLanguage, languageNames, Translation } from "../../app/i18n";
import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../types";
import {
  DEFAULT_MOUSE_SNIPPETS,
  loadMouseSnippets,
  MouseSnippetsConfig,
  saveMouseSnippets,
} from "../../utils/mouseSnippets";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import SetupSettings from "./SetupSettings";
import DevInspectorSettings from "../devinspector/DevInspectorSettings";
import { IcoDownload } from "../../app/titlebar/topIcons";
import { SettingsModal } from "./modal/settings-modal";
export default SettingsModal;
export type { SettingsModalProps } from "./modal/settings-modal-props";
