import React, { useEffect } from "react";
import App from "../app/App";
import { bootKernel } from "../core";
import type { ModeEntryProps } from "./modeRegistry";

const CodingModeEntry: React.FC<ModeEntryProps> = () => {
  // Boot kernel modules strictly on entering Coding mode — never while on Hub or another mode.
  useEffect(() => {
    void bootKernel();
  }, []);

  return <App />;
};

export default CodingModeEntry;
