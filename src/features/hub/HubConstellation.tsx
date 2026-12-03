import React from "react";
import { MonitorUp } from "lucide-react";
import { APP_MODES, type AppModeId, type ShellViewId } from "../../modes/modeRegistry";
import ThinkingGlyph from "../chat/ui/ThinkingGlyph";
import { ModeIcon, openModeInNewWindow, type RunningModes } from "./modeStatus";
import type { StarSlot } from "./starNetwork";

interface HubConstellationProps {
  slots: StarSlot[];
  running: RunningModes;
  openWindows: string[];
  onSelectMode: (mode: ShellViewId) => void;
  onHover: (mode: AppModeId | null) => void;
}

/** The Hub tabs on one rail above the hands, each hanging from a fingertip; the canvas draws the strings and the rail. */
const HubConstellation: React.FC<HubConstellationProps> = ({ slots, running, openWindows, onSelectMode, onHover }) => (
  <div className="cvc-constellation">
    {slots.map((s, i) => {
      const style = { left: s.x, top: s.y, "--i": i } as React.CSSProperties;
      const item = s.modeId ? APP_MODES.find((m) => m.id === s.modeId) : undefined;
      if (!item) {
        return (
          <span
            key={s.key}
            className="cvc-star cvc-star-free"
            style={style}
            title="Место под новую вкладку"
            aria-hidden="true"
          >
            <span className="cvc-star-node">
              <ThinkingGlyph size={14} grid={9} digits={false} />
            </span>
          </span>
        );
      }
      const isDetachedOpen = openWindows.includes(item.id);
      const isRunning = running[item.id];
      return (
        <div
          key={s.key}
          className={`cvc-star${isRunning ? " is-running" : ""}`}
          style={style}
          onMouseEnter={() => onHover(item.id)}
          onMouseLeave={() => onHover(null)}
        >
          <button
            type="button"
            className="cvc-star-node"
            aria-label={item.label}
            tabIndex={-1}
            onClick={() => onSelectMode(item.id)}
          >
            <ThinkingGlyph size={26} grid={13} digits={false} />
          </button>
          <div className="cvc-star-tag">
            <button
              type="button"
              className="cvc-star-label"
              title={isDetachedOpen ? `${item.label} открыт в отдельном окне — нажмите, чтобы переключиться` : item.label}
              onClick={() => onSelectMode(item.id)}
              onFocus={() => onHover(item.id)}
              onBlur={() => onHover(null)}
            >
              <ModeIcon id={item.id} />
              <span className={isRunning ? "cvc-hub-tab-rainbow" : undefined}>{item.label}</span>
              {item.badge ? <span className="cvc-star-badge">{item.badge}</span> : null}
              <kbd className="cvc-star-key">{item.shortcut}</kbd>
            </button>
            <button
              type="button"
              className={`cvc-star-detach${isDetachedOpen ? " is-open" : ""}`}
              title={isDetachedOpen ? `${item.label} открыт в отдельном окне (нажмите, чтобы переключиться)` : `Открыть ${item.label} в отдельном окне`}
              aria-label={`Открыть ${item.label} в отдельном окне`}
              onClick={(e) => {
                e.stopPropagation();
                openModeInNewWindow(item.id, item.label);
              }}
            >
              <MonitorUp className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    })}
  </div>
);

export default HubConstellation;
