import React, { useEffect, useState } from "react";
import {
  DockChats,
  DockGraph,
  DockKernel,
  DockLogo,
  DockMcp,
  DockPrompts,
  DockProviders,
  DockRunner,
  DockSettings,
  DockWeb,
} from "./dockIcons";
import MemoryGraph from "../memory-graph/MemoryGraph";
import type { TabId } from "../../app/titlebar/tabs";
import "./sideDock.css";

type Panel = TabId | "settings";

interface SideDockProps {
  active: Panel;
  onSelect: (panel: Panel) => void;
  onOpenProviders?: () => void;
  onOpenMcp?: () => void;
  onTogglePrompts?: () => void;
  mcpOpen?: boolean;
  promptsOpen?: boolean;
  labels?: { multiIde?: string; settings?: string; providers?: string };
}

type BtnProps = {
  tip: string;
  active?: boolean;
  onClick?: () => void;
  pressed?: boolean;
  children: React.ReactNode;
};

const DockBtn: React.FC<BtnProps> = ({ tip, active = false, onClick, pressed, children }) => (
  <button
    type="button"
    className={`side-dock-btn${active ? " is-active" : ""}`}
    onClick={onClick}
    data-tip={tip}
    aria-label={tip}
    aria-pressed={pressed}
  >
    {children}
  </button>
);

/**
 * Left activity dock: the workspace tabs and tools that used to sit in the
 * title bar, as a vertical icon column. Settings & providers pinned to the bottom.
 */
const SideDock: React.FC<SideDockProps> = ({
  active,
  onSelect,
  onOpenProviders,
  onOpenMcp,
  onTogglePrompts,
  mcpOpen = false,
  promptsOpen = false,
  labels,
}) => {
  const [graphOpen, setGraphOpen] = useState(false);
  useEffect(() => setGraphOpen(false), [active]);
  const ico = "side-dock-ico";

  return (
    <>
      <nav className="side-dock" aria-label="Workspace panels">
        <button
          type="button"
          className="side-dock-logo"
          data-tip="ComposeVC Hub"
          aria-label="Open Multitool Hub"
          onClick={() => window.dispatchEvent(new CustomEvent("composevc-open-hub"))}
        >
          <DockLogo className="side-dock-logo-ico" />
        </button>

        <div className="side-dock-group">
          <DockBtn
            tip={`${labels?.multiIde || "MultiIDE"} · Ctrl+1`}
            active={active === "multiide"}
            onClick={() => onSelect("multiide")}
          >
            <DockChats className={ico} />
          </DockBtn>
          <DockBtn tip="Web Engine · Ctrl+2" active={active === "webengine"} onClick={() => onSelect("webengine")}>
            <DockWeb className={ico} />
          </DockBtn>
          <DockBtn tip="Runner — фоновые задачи · Ctrl+4" active={active === "runner"} onClick={() => onSelect("runner")}>
            <DockRunner className={ico} />
          </DockBtn>
        </div>

        <span className="side-dock-sep" aria-hidden />

        <div className="side-dock-group">
          <DockBtn tip="Prompts — библиотека промтов" active={promptsOpen} pressed={promptsOpen} onClick={() => onTogglePrompts?.()}>
            <DockPrompts className={ico} />
          </DockBtn>
          <DockBtn tip="MCP connectors" active={mcpOpen} pressed={mcpOpen} onClick={() => onOpenMcp?.()}>
            <DockMcp className={ico} />
          </DockBtn>
          <DockBtn tip="Граф памяти" active={graphOpen} pressed={graphOpen} onClick={() => setGraphOpen((o) => !o)}>
            <DockGraph className={ico} />
          </DockBtn>
        </div>

        <div className="side-dock-spacer" />

        <div className="side-dock-group">
          <DockBtn tip={labels?.providers || "Providers"} onClick={onOpenProviders}>
            <DockProviders className={ico} />
          </DockBtn>
          <DockBtn tip={labels?.settings || "Settings"} active={active === "settings"} onClick={() => onSelect("settings")}>
            <DockSettings className={ico} />
          </DockBtn>
        </div>
      </nav>
      {graphOpen && <MemoryGraph onClose={() => setGraphOpen(false)} />}
    </>
  );
};

export default SideDock;
