import React from "react";
import type { ModeEntryProps } from "./modeRegistry";
import { StudioWorkspace } from "../features/studio/StudioWorkspace";

const StudioModeEntry: React.FC<ModeEntryProps> = ({ onSelectMode }) => {
  return <StudioWorkspace onSelectMode={onSelectMode} />;
};

export default StudioModeEntry;
