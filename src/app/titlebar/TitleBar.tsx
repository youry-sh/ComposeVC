import React, { useEffect, useState } from "react";
import { Minus, Sparkles, Square, X } from "lucide-react";
import {
  IcoDevInspect,
  IcoKernel,
  IcoMcp,
  IcoMemoryGraph,
  IcoMulti,
  IcoPrompts,
  IcoProviders,
  IcoRunner,
  IcoSettings,
  IcoWebEngine,
} from "./topIcons";
import MemoryGraph from "../../features/memory-graph/MemoryGraph";
import type { TabId } from "./tabs";
import "./TitleBarUnified.css";

type Panel = TabId | "settings";

interface TitleBarProps {
  subtitle?: string;
  active: Panel;
  onSelect: (panel: Panel) => void;
  onOpenProviders?: () => void;
  onOpenMcp?: () => void;
  onTogglePrompts?: () => void;
  mcpOpen?: boolean;
  promptsOpen?: boolean;
  labels?: {
    multiIde?: string;
    proxy?: string;
    settings?: string;
    providers?: string;
  };
}

function TitlebarCross() {
  return (
    <div className="titlebar-cross" aria-hidden="true">
      <svg
        className="tbar-cross-svg"
        viewBox="0 0 28 46"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient
            id="tbarCrossBody"
            x1="3.6"
            y1="1"
            x2="21"
            y2="34"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#f1f1f0" />
            <stop offset="46%" stopColor="#ececeb" />
            <stop offset="100%" stopColor="#cdcdcc" />
          </linearGradient>
          <linearGradient
            id="tbarCrossBlood"
            x1="0"
            y1="13"
            x2="0"
            y2="40"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#e33a41" />
            <stop offset="42%" stopColor="#b7131d" />
            <stop offset="100%" stopColor="#5c050b" />
          </linearGradient>
        </defs>

        <g
          fill="url(#tbarCrossBody)"
          stroke="rgba(255,255,255,0.6)"
          strokeWidth="0.45"
        >
          <rect x="11.2" y="1" width="5.6" height="33" rx="2" />
          <rect x="3.6" y="9.6" width="20.8" height="5.6" rx="2" />
        </g>

        <g fill="none" stroke="url(#tbarCrossBlood)" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.45 14.9c.28 1.7.34 3.1 2.4 4.5" strokeWidth="1.5" />
          <path d="M22.55 14.9c-.22 1.35-.28 2.3-1.4 3.5" strokeWidth="1.25" />
        </g>
        <g fill="url(#tbarCrossBlood)">
          <ellipse cx="5.55" cy="19.6" rx="1.15" ry="1.5" />
          <ellipse cx="22.44" cy="18.6" rx="1" ry="1.3" />
        </g>
        <g fill="url(#tbarCrossBlood)">
          <circle className="tbar-blood-drop tbar-blood-drop--1" cx="5.55" cy="21" r="1.1" />
          <circle className="tbar-blood-drop tbar-blood-drop--2" cx="22.44" cy="19.8" r="0.95" />
        </g>
      </svg>
    </div>
  );
}

const TitleBar: React.FC<TitleBarProps> = ({
  active,
  onSelect,
  onOpenProviders,
  onOpenMcp,
  onTogglePrompts,
  mcpOpen = false,
  promptsOpen = false,
  labels,
}) => {
  const [memoryGraphOpen, setMemoryGraphOpen] = useState(false);
  useEffect(() => setMemoryGraphOpen(false), [active]);

  const multiIdeLabel = labels?.multiIde || "MultiIDE";

  return (
    <div className="titlebar-root">
      {/* Workspace tabs moved to the left SideDock. */}

      <div className="tbar-spacer">
        <TitlebarCross />
      </div>

      <div className="titlebar-controls">
        <button
          type="button"
          onClick={() => window.lopster?.minimize()}
          className="titlebar-btn"
          aria-label="Minimize"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => window.lopster?.toggleMaximize()}
          className="titlebar-btn"
          aria-label="Maximize"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => window.lopster?.close()}
          className="titlebar-btn titlebar-btn-close"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default TitleBar;
