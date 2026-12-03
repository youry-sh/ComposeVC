import React from "react";
import { Minus, Square, X } from "lucide-react";
import { DigitalMatrixSquare } from "../features/clifast/DigitalMatrixSquare";
import { ProfileHubWorkspace } from "../features/profile/ProfileHubWorkspace";
import type { ModeEntryProps } from "./modeRegistry";
import HubBackButton from "../features/hub/HubBackButton";

const ProfileModeEntry: React.FC<ModeEntryProps> = ({ onSelectMode }) => {
  return (
    <div className="flex flex-col w-full h-full overflow-hidden bg-[#141413] text-zinc-100 select-none">
      {/* Own Profile titlebar with return-to-hub button */}
      <header
        className="h-[42px] shrink-0 px-3 flex items-center justify-between gap-3 bg-[#141413] border-b border-white/[0.08]"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      >
        <div
          className="flex items-center gap-2.5"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <HubBackButton onClick={() => onSelectMode("hub")} />

          <span className="inline-flex items-baseline gap-0.5 text-[12px] font-bold tracking-[0.14em]">
            <span className="text-zinc-100">COMPOSE</span>
            <span className="text-white">VC</span>
            <span className="mx-1.5 text-white/20 font-normal">//</span>
            <span className="font-mono text-[11px] tracking-[0.1em] text-white/70 font-medium">
              PROFILE
            </span>
          </span>
        </div>

        <div
          className="inline-flex items-center gap-0.5"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <button
            type="button"
            aria-label="Minimize"
            onClick={() => void window.lopster?.minimize?.()}
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Maximize"
            onClick={() => void window.lopster?.toggleMaximize?.()}
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            aria-label="Close"
            onClick={() => void window.lopster?.close?.()}
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-white/55 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <ProfileHubWorkspace onBackToHub={() => onSelectMode("hub")} />
    </div>
  );
};

export default ProfileModeEntry;
